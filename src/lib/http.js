import { upstreamError } from './errors.js';

/**
 * The source sites reject requests that do not look like a real browser, so we
 * send a normal Chrome header set. Cloudflare adds `cf-connecting-ip` and the
 * rest of the edge headers itself.
 */
export const BROWSER_HEADERS = {
	'user-agent':
		'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
	accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
	'accept-language': 'en-US,en;q=0.9',
};

/**
 * Fetches an upstream HTML document and returns the `Response` so it can be fed
 * straight into `HTMLRewriter` (streaming - no full-page buffering, low CPU).
 *
 * Upstream 404s are surfaced as an `ApiError` with status 404; every other
 * failure becomes a 502/504 so the caller can distinguish "the wallpaper does
 * not exist" from "the source site is unhappy".
 */
export async function fetchDocument(url, { cacheTtl = 300, timeoutMs = 15000, headers } = {}) {
	let response;

	try {
		response = await fetch(url, {
			headers: { ...BROWSER_HEADERS, ...headers },
			redirect: 'follow',
			signal: AbortSignal.timeout(timeoutMs),
			// Let Cloudflare's edge cache upstream HTML (the pages change slower
			// than the API is queried, and it protects the source sites).
			cf: cacheTtl > 0 ? { cacheEverything: true, cacheTtl } : { cacheEverything: false },
		});
	} catch (error) {
		if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
			throw upstreamError(`Upstream request timed out after ${timeoutMs}ms: ${url}`, 504, error);
		}
		throw upstreamError(`Could not reach upstream: ${error?.message ?? error}`, 502, error);
	}

	if (response.status === 404) {
		throw upstreamError(`Upstream answered 404: ${url}`, 404);
	}

	if (!response.ok) {
		throw upstreamError(`Upstream answered ${response.status}: ${url}`, 502);
	}

	return response;
}
