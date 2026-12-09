// set outside wrangler.jsonc: a secret when deployed, --var in `bun run dev`
interface Env {
	// {"base": "https://indexer.example/base,https://backup.example/base", ...}: the chains served, each
	// with its indexers in priority order (the rest are backups)
	INDEXERS?: string;
	// "wnam,enam,weur,apac": Durable Object location hints to run each chain's gateway in, one object per chain
	// and region, requests to the nearest (src/regions.ts). Unset: one object per chain, placed by Cloudflare.
	REGIONS?: string;
	POLL_MS?: string; // how often each gateway polls its indexer (default 30000)
}
