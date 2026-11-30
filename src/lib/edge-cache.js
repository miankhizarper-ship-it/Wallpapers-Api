/**
 * Edge caching for API responses.
 *
 * Scraping is expensive (both for CPU and for the source sites), so successful
 * JSON responses are stored in Cloudflare's cache for `ttl` seconds. Add
 * `?refresh=1` to a request to bypass the cache, e.g. while debugging.
 */
export function edgeCache({ ttl, skip }) {
	return async (c, next) => {
		const bypass = c.req.query('refresh') === '1' || c.req.query('nocache') === '1';

		if (ttl <= 0 || c.req.method !== 'GET' || bypass || skip?.(c)) {
			c.header('X-Cache', 'BYPASS');
			return next();
		}

		const cache = caches.default;
		const key = new Request(c.req.url, { method: 'GET' });
		const cached = await cache.match(key);

		if (cached) {
			const headers = new Headers(cached.headers);
			headers.set('X-Cache', 'HIT');
			return new Response(cached.body, { status: cached.status, headers });
		}

		await next();

		const response = c.res;
		if (!response || response.status !== 200) return;
		if (!response.headers.get('content-type')?.includes('application/json')) return;

		const headers = new Headers(response.headers);
		headers.set('Cache-Control', `public, max-age=${ttl}`);
		headers.set('X-Cache', 'MISS');

		// Buffer once: the body is a small JSON document and it has to be
		// available twice (client + cache).
		const body = await response.arrayBuffer();
		const store = new Response(body, { status: 200, headers: new Headers(headers) });
		const outgoing = new Response(body, { status: 200, headers });

		try {
			// Keep the cache write off the response path when an ExecutionContext
			// is available (it always is on Cloudflare, but not in some tests).
			c.executionCtx.waitUntil(cache.put(key, store));
		} catch {
			await cache.put(key, store);
		}

		c.res = outgoing;
	};
}
