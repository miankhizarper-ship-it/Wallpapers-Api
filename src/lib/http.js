import { upstreamError } from './errors.js';
import { BLOCKED_HINT, describeBlock, isBlockedStatus, proxyCandidates, readSnippet } from './upstream.js';

/**
 * Headers that make a Worker subrequest look like a normal browser navigation.
 *
 * They do not defeat Cloudflare's cross-zone bot rules (the `CF-Worker` header
 * is added by the edge and cannot be removed), but they do help against sites
 * that only look at UA / Accept / Sec-Fetch-* consistency.
 */
export const BROWSER_HEADERS = {
	'user-agent':
		'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
	accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
	'accept-language': 'en-US,en;q=0.9',
	'sec-ch-ua': '"Chromium";v="131", "Not_A Brand";v="24", "Google Chrome";v="131"',
	'sec-ch-ua-mobile': '?0',
	'sec-ch-ua-platform': '"Windows"',
	'upgrade-insecure-requests': '1',
	'sec-fetch-dest': 'document',
	'sec-fetch-mode': 'navigate',
	'sec-fetch-site': 'none',
	'sec-fetch-user': '?1',
};

const isRoot = (url) => {
	try {
		const { pathname, search } = new URL(url);
		return pathname === '/' && !search;
	} catch {
		return false;
	}
};

const refererFor = (url) => {
	if (isRoot(url)) return {};
	try {
		return { referer: new URL(url).origin + '/' };
	} catch {
		return {};
	}
};

/** One raw fetch, with the cache options and timeout applied. */
async function request(target, { timeoutMs, headers, cacheTtl }) {
	return fetch(target, {
		headers,
		redirect: 'follow',
		signal: AbortSignal.timeout(timeoutMs),
		// Let Cloudflare's edge cache upstream HTML. Proxies are not cached that
		// way - their responses are already cheap for us and often differ.
		cf: cacheTtl > 0 ? { cacheEverything: true, cacheTtl } : { cacheEverything: false },
	});
}

const isTimeout = (error) => error?.name === 'TimeoutError' || error?.name === 'AbortError';

/**
 * Fetches an upstream HTML document.
 *
 * Returns `{ response, mode }` where `mode` is `direct` or the id of the
 * transport that finally worked (`relay`, `allorigins`, `codetabs`), so callers
 * can expose it as a header and make the fallback visible.
 *
 * Blocked requests (403/429/503...) are retried through a relay or the public
 * proxies before failing, because Cloudflare Workers are flagged by
 * Cloudflare-fronted origins.
 */
export async function fetchDocument(url, options = {}) {
	const {
		cacheTtl = 300,
		timeoutMs = 15000,
		upstreamProxy = null,
		publicProxyFallback = true,
		headers = {},
	} = options;

	const finalHeaders = { ...BROWSER_HEADERS, ...refererFor(url), ...headers };

	let response = null;
	let failure = null;

	try {
		response = await request(url, { cacheTtl, timeoutMs, headers: finalHeaders });
	} catch (error) {
		failure = error;
	}

	if (response?.ok) return { response, mode: 'direct' };
	if (response?.status === 404) throw upstreamError(`Upstream answered 404: ${url}`, 404);

	const blocked = response ? isBlockedStatus(response.status) : false;
	const blockReason = blocked ? await describeBlock(response) : null;

	if (blocked && (upstreamProxy || publicProxyFallback)) {
		for (const candidate of proxyCandidates(url, { upstreamProxy, includePublic: publicProxyFallback })) {
			try {
				const viaProxy = await request(candidate.url, {
					cacheTtl: 0,
					timeoutMs: Math.min(timeoutMs, 12000),
					headers: finalHeaders,
				});

				if (viaProxy.ok) return { response: viaProxy, mode: candidate.id };
				if (viaProxy.status === 404) break;
			} catch {
				// Try the next transport.
			}
		}
	}

	if (failure) {
		if (isTimeout(failure)) {
			throw upstreamError(`Upstream request timed out after ${timeoutMs}ms: ${url}`, 504, { cause: failure });
		}
		throw upstreamError(`Could not reach upstream: ${failure?.message ?? failure}`, 502, { cause: failure });
	}

	if (blocked) {
		const detail = blockReason ? ` (${blockReason})` : '';
		throw upstreamError(`Upstream blocked the request: ${url}${detail}`, 502, { hint: BLOCKED_HINT });
	}

	throw upstreamError(`Upstream answered ${response.status}: ${url}`, 502);
}

/**
 * Probes every available transport for a URL and reports the outcome.
 * Used by `GET /api/diagnose/upstream` - it never throws.
 */
export async function probeUpstream(url, options = {}) {
	const { timeoutMs = 15000, upstreamProxy = null, publicProxyFallback = true } = options;
	const headers = { ...BROWSER_HEADERS, ...refererFor(url) };

	const transports = [
		{ id: 'direct', url },
		...proxyCandidates(url, { upstreamProxy, includePublic: publicProxyFallback }),
	];

	const probes = await Promise.all(
		transports.map(async (transport) => {
			const started = Date.now();

			try {
				const response = await request(transport.url, { cacheTtl: 0, timeoutMs, headers });
				const snippet = await readSnippet(response);

				return {
					transport: transport.id,
					target: transport.url,
					status: response.status,
					ok: response.ok,
					blocked: isBlockedStatus(response.status),
					cfMitigated: response.headers.get('cf-mitigated'),
					contentType: response.headers.get('content-type'),
					snippet,
					ms: Date.now() - started,
				};
			} catch (error) {
				return {
					transport: transport.id,
					target: transport.url,
					status: 0,
					ok: false,
					blocked: false,
					error: isTimeout(error) ? `timed out after ${timeoutMs}ms` : String(error?.message ?? error),
					ms: Date.now() - started,
				};
			}
		}),
	);

	return { url, probes, working: probes.filter((probe) => probe.ok).map((probe) => probe.transport) };
}
