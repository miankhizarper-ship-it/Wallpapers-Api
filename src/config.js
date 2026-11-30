/**
 * Global configuration. Everything is overridable with Worker vars/env so the
 * same code can run locally, in preview and in production.
 */

export const VERSION = '2.1.0';

export const DEFAULTS = {
	/** Seconds upstream pages / API responses stay cached at the edge. */
	cacheTtl: 300,
	/** Timeout for a single upstream request. */
	timeoutMs: 15000,
	/** Requests allowed per client IP inside one window. */
	rateLimitMax: 100,
	rateLimitWindowMs: 15 * 60 * 1000,
	/** Highest `page` value we forward upstream. */
	maxPage: 1000,
	/**
	 * When the source site blocks Cloudflare-to-Cloudflare traffic (403), retry
	 * the request through a relay / public proxy instead of failing.
	 */
	publicProxyFallback: true,
};

const int = (value, fallback) => {
	const parsed = Number.parseInt(value, 10);
	return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

const bool = (value, fallback) => {
	if (value === undefined || value === null || value === '') return fallback;
	return !/^(0|false|no|off)$/i.test(String(value).trim());
};

const str = (value) => {
	const trimmed = typeof value === 'string' ? value.trim() : '';
	return trimmed === '' ? null : trimmed;
};

/** Normalises the Worker environment into a plain options object. */
export function settings(env = {}) {
	return {
		cacheTtl: int(env.CACHE_TTL, DEFAULTS.cacheTtl),
		timeoutMs: int(env.UPSTREAM_TIMEOUT_MS, DEFAULTS.timeoutMs) || DEFAULTS.timeoutMs,
		rateLimitMax: int(env.RATE_LIMIT_MAX, DEFAULTS.rateLimitMax) || DEFAULTS.rateLimitMax,
		rateLimitWindowMs: int(env.RATE_LIMIT_WINDOW_MS, DEFAULTS.rateLimitWindowMs) || DEFAULTS.rateLimitWindowMs,
		maxPage: DEFAULTS.maxPage,
		/** Relay outside Cloudflare, e.g. `https://relay.example.workers.dev/?url={url}`. */
		upstreamProxy: str(env.UPSTREAM_FETCH_PROXY),
		/** Allow the built-in public proxies as a last resort. */
		publicProxyFallback: bool(env.PUBLIC_PROXY_FALLBACK, DEFAULTS.publicProxyFallback),
	};
}
