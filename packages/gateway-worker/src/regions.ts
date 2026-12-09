// Durable Object location hints, and roughly where each places objects: [latitude, longitude]
const CENTERS: Record<string, [number, number]> = {
	wnam: [37.4, -122.1],
	enam: [38.9, -77.0],
	sam: [-23.5, -46.6],
	weur: [50.1, 8.7],
	eeur: [52.2, 21.0],
	apac: [22.3, 114.2],
	"apac-ne": [35.7, 139.7],
	"apac-se": [1.35, 103.8],
	oc: [-33.9, 151.2],
	afr: [-26.2, 28.0],
	me: [25.2, 55.3],
};

// REGIONS: comma-separated location hints; none means one object per chain
export function parseRegions(value = ""): string[] {
	const regions = [...new Set(value.split(",").map((s) => s.trim()))].filter(Boolean);
	const unknown = regions.filter((r) => !Object.hasOwn(CENTERS, r));
	if (unknown.length) throw new Error(`unknown region in REGIONS: ${unknown.join(", ")}`);
	return regions;
}

// nearest first; without a location (NaN), in configured order
export function byDistance(regions: string[], lat: number, lon: number): string[] {
	if (Number.isNaN(lat) || Number.isNaN(lon)) return regions;
	const rad = Math.PI / 180;
	const angle = (region: string) => {
		const [lat2, lon2] = CENTERS[region];
		const cos =
			Math.sin(lat * rad) * Math.sin(lat2 * rad) +
			Math.cos(lat * rad) * Math.cos(lat2 * rad) * Math.cos((lon2 - lon) * rad);
		return Math.acos(Math.min(1, Math.max(-1, cos)));
	};
	return [...regions].sort((a, b) => angle(a) - angle(b));
}
