/**
 * Fallback transports for fetching upstream HTML.
 *
 * 4kwallpapers.com is served through Cloudflare, and Cloudflare Workers cannot
 * hide themselves from another Cloudflare-fronted origin: every cross-zone
 * subrequest carries a `CF-Worker` header (which cannot be removed) and uses a
 * shared Worker egress IP. Sites with bot protection therefore answer 403.
 *
 * A relay/proxy outside Cloudflare is the only reliable fix, so `fetchDocument`
 * can retry a blocked request through:
 *
 *   1. `UPSTREAM_FETCH_PROXY` - your own relay (see relay/README.md), and/or
 *   2. public raw-HTML proxies - a stopgap, disabled with PUBLIC_PROXY_FALLBACK=0.
 */

/** Status codes that usually mean "the site blocked us", not "the page is gone". */
const BLOCKED_STATUSES = new Set([401, 403, 429, 451, 503]);

export const isBlockedStatus = (status) => BLOCKED_STATUSES.has(status);

/** Public proxies that return the raw HTML body (no key required). */
const PUBLIC_PROXIES = [
	{
		id: 'allorigins',
		build: (url) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
	},
	{
		id: 'codetabs',
		build: (url) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`,
	},
];

/**
 * Builds the list of fallback URLs to try for a blocked request.
 *
 * `UPSTREAM_FETCH_PROXY` may either contain a `{url}` placeholder
 * (`https://relay.example.workers.dev/?url={url}`) or be a bare base URL, in
 * which case `?url=` is appended.
 */
export function proxyCandidates(url, { upstreamProxy = null, includePublic = true } = {}) {
	const candidates = [];

	if (upstreamProxy) {
		const template = String(upstreamProxy).trim();
		const target = template.includes('{url}')
			? template.replace(/\{url\}/g, encodeURIComponent(url))
			: `${template.replace(/\/+$/, '')}/?url=${encodeURIComponent(url)}`;

		candidates.push({ id: 'relay', url: target });
	}

	if (includePublic) {
		for (const proxy of PUBLIC_PROXIES) candidates.push({ id: proxy.id, url: proxy.build(url) });
	}

	return candidates;
}

/** Reads a small prefix of a response body without downloading all of it. */
export async function readSnippet(response, limit = 180) {
	if (!response.body) return '';

	const reader = response.clone().body.getReader();

	try {
		const { value } = await reader.read();
		return new TextDecoder()
			.decode(value ?? new Uint8Array())
			.slice(0, limit)
			.replace(/\s+/g, ' ')
			.trim();
	} catch {
		return '';
	} finally {
		reader.cancel().catch(() => {});
	}
}

/**
 * Explains *why* a response looks blocked, from the headers Cloudflare adds.
 * Returns `null` when the response does not look like a block page.
 */
export async function describeBlock(response) {
	if (!response || !isBlockedStatus(response.status)) return null;

	const parts = [`status ${response.status}`];

	const mitigated = response.headers.get('cf-mitigated');
	if (mitigated) parts.push(`cf-mitigated=${mitigated}`);

	const server = response.headers.get('server');
	if (server) parts.push(`server=${server}`);

	const snippet = (await readSnippet(response, 240)).toLowerCase();
	if (/just a moment|attention required|enable javascript|checking your browser/.test(snippet)) {
		parts.push('challenge page');
	} else if (/access denied|forbidden|blocked/.test(snippet)) {
		parts.push('access denied page');
	}

	return parts.join(', ');
}

/** Hint attached to blocked-upstream errors so callers know what to do. */
export const BLOCKED_HINT =
	'The source site blocks Cloudflare-to-Cloudflare traffic. Set UPSTREAM_FETCH_PROXY to a relay outside Cloudflare (see relay/README.md), or keep PUBLIC_PROXY_FALLBACK enabled. GET /api/diagnose/upstream shows exactly what each transport returns.';
