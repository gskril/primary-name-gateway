// gateway-worker's regions: REGIONS and the nearest region to a request.

import { expect, test } from "bun:test";
import { byDistance, parseRegions } from "../packages/gateway-worker/src/regions.js";

test("parseRegions", () => {
	expect(parseRegions()).toEqual([]);
	expect(parseRegions("weur, enam,weur")).toEqual(["weur", "enam"]);
	expect(() => parseRegions("weur,mars")).toThrow("mars");
});

test("byDistance: nearest first, configured order without a location", () => {
	const regions = ["wnam", "enam", "weur", "apac"];
	expect(byDistance(regions, 51.51, -0.13)).toEqual(["weur", "enam", "wnam", "apac"]); // London
	expect(byDistance(regions, 37.77, -122.42)[0]).toBe("wnam"); // San Francisco
	expect(byDistance(regions, 35.68, 139.69)[0]).toBe("apac"); // Tokyo
	expect(byDistance(regions, Number.NaN, Number.NaN)).toEqual(regions);
});
