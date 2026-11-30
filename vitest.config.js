import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';

export default defineWorkersConfig({
	test: {
		// The tests run inside the real Workers runtime (workerd), which is what
		// makes HTMLRewriter available, and talk to the Worker through `SELF`.
		poolOptions: {
			workers: {
				wrangler: { configPath: './wrangler.jsonc' },
			},
		},
	},
});
