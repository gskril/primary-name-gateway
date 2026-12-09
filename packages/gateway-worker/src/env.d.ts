// set outside wrangler.jsonc: a secret when deployed, --var in `bun run dev`
interface Env {
	// {"base": "https://indexer.example/base,https://backup.example/base", ...}: the chains served, each
	// with its indexers in priority order (the rest are backups)
	INDEXERS?: string;
	// "wnam,enam,weur,apac": run each chain's gateway in these Durable Object regions, requests going to the
	// nearest (docs/durable-objects.md#regions). Unset: one object per chain.
	REGIONS?: string;
	POLL_MS?: string; // how often each gateway polls its indexer (default 30000)
}
