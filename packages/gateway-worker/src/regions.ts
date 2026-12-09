// Which copy of a chain's gateway serves a request. Without REGIONS, one object per chain, named after it and
// placed by Cloudflare. With REGIONS (Durable Object location hints,
// https://developers.cloudflare.com/durable-objects/reference/data-location/), one object per chain and
// region, named `<chain>@<region>`, and a request goes to the region nearest to where it came from.
// No Workers imports, so bun tests it (test/regions.test.ts).

// roughly where Cloudflare places each hint's objects: [latitude, longitude]
export const REGION_CENTERS = {
	wnam: [37.4, -122.1], // western North America
	enam: [38.9, -77.0], // eastern North America
	sam: [-23.5, -46.6], // South America
	weur: [50.1, 8.7], // western Europe
	eeur: [52.2, 21.0], // eastern Europe
	apac: [22.3, 114.2], // Asia-Pacific
	"apac-ne": [35.7, 139.7], // northeast Asia
	"apac-se": [1.35, 103.8], // southeast Asia
	oc: [-33.9, 151.2], // Oceania
	afr: [-26.2, 28.0], // Africa
	me: [25.2, 55.3], // Middle East
} as const satisfies Record<string, readonly [number, number]>;

export type Region = keyof typeof REGION_CENTERS;

function isRegion(s: string): s is Region {
	return Object.hasOwn(REGION_CENTERS, s);
}

// REGIONS: comma-separated location hints, tried in this order when a request has no location; unset or
// empty: none, one object per chain
export function parseRegions(value: string | undefined): Region[] {
	const list = (value ?? "")
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
	const unknown = list.filter((s) => !isRegion(s));
	if (unknown.length) throw new Error(`unknown region in REGIONS: ${unknown.join(", ")}`);
	return [...new Set(list as Region[])];
}

export function objectName(chain: string, region?: Region): string {
	return region ? `${chain}@${region}` : chain;
}

// `<chain>@<region>` or `<chain>` -> the chain, if the name fits the configured regions: a region in REGIONS,
// or no region when REGIONS is unset. Otherwise (REGIONS changed since the object was made) undefined.
export function objectChain(name: string, regions: readonly Region[]): string | undefined {
	const at = name.lastIndexOf("@");
	if (at < 0) return regions.length ? undefined : name;
	const region = name.slice(at + 1);
	return regions.some((r) => r === region) ? name.slice(0, at) : undefined;
}

// the path's first segment: `base` (nearest region) or `base@weur` (that region only)
export function parseChainSegment(segment: string): { chain: string; region?: string } {
	const at = segment.indexOf("@");
	return at < 0 ? { chain: segment } : { chain: segment.slice(0, at), region: segment.slice(at + 1) };
}

// great-circle distance in km
function distance([lat1, lon1]: readonly [number, number], [lat2, lon2]: readonly [number, number]): number {
	const rad = Math.PI / 180;
	const dLat = (lat2 - lat1) * rad;
	const dLon = (lon2 - lon1) * rad;
	const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
	return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
}

// request.cf's latitude and longitude are strings, and absent in some local runs
export function requestLocation(cf: { latitude?: unknown; longitude?: unknown } | undefined) {
	const lat = Number(cf?.latitude);
	const lon = Number(cf?.longitude);
	return cf?.latitude != null && cf?.longitude != null && Number.isFinite(lat) && Number.isFinite(lon)
		? ([lat, lon] as const)
		: undefined;
}

// the regions to try, nearest first; without a location, in configured order. No regions: the chain's one
// object (undefined).
export function regionsByDistance(
	regions: readonly Region[],
	location: readonly [number, number] | undefined,
): (Region | undefined)[] {
	if (!regions.length) return [undefined];
	if (!location) return [...regions];
	return regions
		.map((region, i) => ({ region, i, km: distance(location, REGION_CENTERS[region]) }))
		.sort((a, b) => a.km - b.km || a.i - b.i)
		.map((x) => x.region);
}

// Sends the request to each region in turn until one serves. A region can't serve when it answers 503 (no
// commit yet, while its first snapshot loads; or unhealthy) or the call fails. When none can, the first 503
// is the answer, or the last failure is thrown.
export async function firstServing<R>(
	order: readonly R[],
	send: (region: R) => Promise<Response>,
	onError: (region: R, err: unknown) => void = () => {},
): Promise<{ response: Response; region: R }> {
	let first: { response: Response; region: R } | undefined;
	let error: unknown = new Error("no regions");
	for (const region of order) {
		try {
			const response = await send(region);
			if (response.status !== 503) return { response, region };
			if (first) await response.body?.cancel();
			else first = { response, region };
		} catch (err) {
			error = err;
			onError(region, err);
		}
	}
	if (first) return first;
	throw error;
}
