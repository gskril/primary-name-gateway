// A Cloudflare Worker serving one registrar gateway per chain, or per chain and region with REGIONS, each in
// its own Durable Object (docs/durable-objects.md):
//   GET /                   the chains and regions served
//   /<chain>/...            that chain's gateway, in the nearest region (the next nearest if it can't serve):
//                           CCIP-Read, /status, /health, JSON-RPC at /rpc
//   /<chain>@<region>/...   that chain's gateway in one region, for warm-up and monitoring
import { DurableObject } from "cloudflare:workers";
import { createGatewayHandler, RegistrarGateway, SqlNodeStore } from "@primary-name-gateway/registrar-gateway";
import {
	firstServing,
	objectChain,
	objectName,
	parseChainSegment,
	parseRegions,
	type Region,
	regionsByDistance,
	requestLocation,
} from "./regions.js";

const POLL_MS = 30_000;

// INDEXERS: each chain's indexer URLs, in priority order
function indexers(env: Env): Record<string, string[]> {
	const map: Record<string, string> = JSON.parse(env.INDEXERS ?? "{}");
	return Object.fromEntries(
		Object.entries(map).map(([chain, urls]) => [
			chain,
			urls
				.split(",")
				.map((u) => u.trim())
				.filter(Boolean),
		]),
	);
}

// One chain's gateway (in one region, with REGIONS): rows in the object's SQLite, synced from its indexer on
// an alarm. The object's name is `<chain>`, or `<chain>@<region>` with REGIONS (regions.ts).
export class Gateway extends DurableObject<Env> {
	private readonly gateway?: RegistrarGateway;
	private readonly handler?: (request: Request) => Promise<Response>;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		// a chain no longer in INDEXERS, or a name that no longer fits REGIONS: 404, and no more syncs
		const chain = objectChain(ctx.id.name ?? "", parseRegions(env.REGIONS));
		const indexerURLs = chain === undefined ? undefined : indexers(env)[chain];
		if (!indexerURLs?.length) return;
		const store = new SqlNodeStore({
			exec: (query, ...params) => ctx.storage.sql.exec(query, ...params).toArray(),
			transaction: (fn) => ctx.storage.transactionSync(fn),
		});
		this.gateway = new RegistrarGateway(store, {
			indexerURLs,
			keepCommits: 2,
			serveDelaySec: 0,
			snapshotPageLimit: 10_000, // ~1.8 MB pages on Base, well inside a Worker's 128 MB
			maxSnapshotPages: 100, // per alarm: Base's first snapshot takes about 6
		});
		this.handler = createGatewayHandler(this.gateway); // the deployment comes from the indexer
		// syncing starts with the first request after a deploy, and keeps going on its own
		ctx.blockConcurrencyWhile(async () => {
			if ((await ctx.storage.getAlarm()) === null) await ctx.storage.setAlarm(Date.now());
		});
	}

	fetch(request: Request): Promise<Response> | Response {
		return this.handler ? this.handler(request) : new Response("unknown chain", { status: 404 });
	}

	async alarm() {
		if (!this.gateway) return; // not rescheduled
		try {
			await this.gateway.sync();
		} catch (err) {
			// retried at the next poll, not by the alarm's own retries; /health reports it
			console.error(`${this.ctx.id.name}: sync failed:`, err instanceof Error ? err.message : err);
		} finally {
			// a snapshot in progress continues at once; otherwise poll
			const poll = Number(this.env.POLL_MS ?? POLL_MS);
			await this.ctx.storage.setAlarm(Date.now() + (this.gateway.snapshotting ? 0 : poll));
		}
	}
}

function stub(env: Env, chain: string, region?: Region) {
	// the hint only places an object when it's created; afterwards it stays where it is
	const id = env.GATEWAY.idFromName(objectName(chain, region));
	return region ? env.GATEWAY.get(id, { locationHint: region }) : env.GATEWAY.get(id);
}

// which region served, for monitoring and debugging
function withRegion(response: Response, region?: Region): Response {
	if (!region) return response;
	const out = new Response(response.body, response);
	out.headers.set("x-gateway-region", region);
	return out;
}

export default {
	async fetch(request, env) {
		const url = new URL(request.url);
		const [, segment = "", ...rest] = url.pathname.split("/");
		const chains = indexers(env);
		const regions = parseRegions(env.REGIONS);
		if (!segment) return Response.json({ chains: Object.keys(chains), regions });
		const { chain, region } = parseChainSegment(segment);
		if (!chains[chain]) return new Response(`unknown chain: ${chain}`, { status: 404 });
		url.pathname = `/${rest.join("/")}`; // the gateway's own paths

		if (region !== undefined) {
			const pinned = regions.find((r) => r === region);
			if (!pinned) return new Response(`unknown region: ${region}`, { status: 404 });
			return withRegion(await stub(env, chain, pinned).fetch(new Request(url, request)), pinned);
		}

		// nearest first; a region that can't serve passes the request to the next
		const order = regionsByDistance(regions, requestLocation(request.cf));
		const body = request.body ? await request.arrayBuffer() : undefined; // read once, sent to each try
		const { response, region: served } = await firstServing(
			order,
			(r) => stub(env, chain, r).fetch(new Request(url, { method: request.method, headers: request.headers, body })),
			(r, err) => console.error(`${objectName(chain, r)}: request failed:`, err instanceof Error ? err.message : err),
		);
		return withRegion(response, served);
	},
} satisfies ExportedHandler<Env>;
