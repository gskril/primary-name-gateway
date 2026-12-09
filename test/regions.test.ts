// gateway-worker's regions: object names, the nearest region to a request, and falling back to the next.

import { expect, test } from "bun:test";
import {
	firstServing,
	objectChain,
	objectName,
	parseChainSegment,
	parseRegions,
	type Region,
	regionsByDistance,
	requestLocation,
} from "../packages/gateway-worker/src/regions.js";

const REGIONS: Region[] = ["wnam", "enam", "weur", "apac"];

test("parseRegions: none by default, order kept, duplicates dropped, unknown hints refused", () => {
	expect(parseRegions(undefined)).toEqual([]);
	expect(parseRegions(" ")).toEqual([]);
	expect(parseRegions("weur, enam,weur")).toEqual(["weur", "enam"]);
	expect(() => parseRegions("weur,mars")).toThrow("mars");
});

test("object names", () => {
	expect(objectName("base", "weur")).toBe("base@weur");
	expect(objectName("base")).toBe("base");
	// no REGIONS: one object per chain, named after it
	expect(objectChain("base", [])).toBe("base");
	expect(objectChain("base@weur", [])).toBeUndefined();
	// REGIONS: `<chain>@<region>` for a configured region only; the others stop syncing
	expect(objectChain("base@weur", ["enam", "weur"])).toBe("base");
	expect(objectChain("base@apac-ne", ["apac-ne"])).toBe("base");
	expect(objectChain("base@apac", ["enam", "weur"])).toBeUndefined();
	expect(objectChain("base", ["enam", "weur"])).toBeUndefined();
	expect(parseChainSegment("base")).toEqual({ chain: "base" });
	expect(parseChainSegment("base@enam")).toEqual({ chain: "base", region: "enam" });
});

test("requestLocation: cf's strings, or nothing", () => {
	expect(requestLocation({ latitude: "40.71", longitude: "-74.01" })).toEqual([40.71, -74.01]);
	expect(requestLocation(undefined)).toBeUndefined();
	expect(requestLocation({})).toBeUndefined();
	expect(requestLocation({ latitude: "x", longitude: "1" })).toBeUndefined();
});

test("regionsByDistance: nearest first", () => {
	const regions = REGIONS;
	expect(regionsByDistance(regions, [40.71, -74.01])[0]).toBe("enam"); // New York
	expect(regionsByDistance(regions, [37.77, -122.42])[0]).toBe("wnam"); // San Francisco
	expect(regionsByDistance(regions, [51.51, -0.13])).toEqual(["weur", "enam", "wnam", "apac"]); // London
	expect(regionsByDistance(regions, [19.08, 72.88])[0]).toBe("apac"); // Mumbai
	expect(regionsByDistance(regions, [35.68, 139.69])[0]).toBe("apac"); // Tokyo
	expect(regionsByDistance(regions, [-23.55, -46.63])[0]).toBe("enam"); // São Paulo, with no sam
	expect(regionsByDistance([...regions, "sam"], [-23.55, -46.63])[0]).toBe("sam");
	// no location (some local runs): configured order
	expect(regionsByDistance(["weur", "enam"], undefined)).toEqual(["weur", "enam"]);
	// no regions: the chain's one object
	expect(regionsByDistance([], [51.51, -0.13])).toEqual([undefined]);
});

function answers(byRegion: Partial<Record<Region, number | Error>>) {
	const asked: Region[] = [];
	const send = async (region: Region) => {
		asked.push(region);
		const answer = byRegion[region] ?? 200;
		if (answer instanceof Error) throw answer;
		return new Response(region, { status: answer });
	};
	return { asked, send };
}

test("firstServing: the nearest region that serves", async () => {
	const { asked, send } = answers({});
	const { region } = await firstServing(["enam", "weur"], send);
	expect(region).toBe("enam");
	expect(asked).toEqual(["enam"]);
});

test("firstServing: past a 503 (no commit yet) and a failed call", async () => {
	const { asked, send } = answers({ enam: 503, wnam: new Error("reset") });
	const failed: Region[] = [];
	const { response, region } = await firstServing(["enam", "wnam", "weur"], send, (r) => failed.push(r));
	expect(region).toBe("weur");
	expect(await response.text()).toBe("weur");
	expect(asked).toEqual(["enam", "wnam", "weur"]);
	expect(failed).toEqual(["wnam"]);
});

test("firstServing: other errors aren't passed on", async () => {
	const { asked, send } = answers({ enam: 404 });
	const { response, region } = await firstServing(["enam", "weur"], send);
	expect([region, response.status]).toEqual(["enam", 404]);
	expect(asked).toEqual(["enam"]);
});

test("firstServing: when none can serve, the nearest 503, or the last failure", async () => {
	const all503 = await firstServing(["enam", "weur"], answers({ enam: 503, weur: 503 }).send);
	expect([all503.region, all503.response.status]).toEqual(["enam", 503]);
	const mixed = await firstServing(["enam", "weur"], answers({ enam: new Error("a"), weur: 503 }).send);
	expect(mixed.region).toBe("weur");
	await expect(
		firstServing(["enam", "weur"], answers({ enam: new Error("a"), weur: new Error("b") }).send),
	).rejects.toThrow("b");
});
