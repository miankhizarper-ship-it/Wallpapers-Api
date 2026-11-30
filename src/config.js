/**
 * Global configuration. Everything is overridable with Worker vars/env so the
 * same code can run locally, in preview and in production.
 */

export const VERSION = '2.0.0';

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
};

const int = (value, fallback) => {
	const parsed = Number.parseInt(value, 10);
	return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

/** Normalises the Worker environment into a plain options object. */
export function settings(env = {}) {
	return {
		cacheTtl: int(env.CACHE_TTL, DEFAULTS.cacheTtl),
		timeoutMs: int(env.UPSTREAM_TIMEOUT_MS, DEFAULTS.timeoutMs) || DEFAULTS.timeoutMs,
		rateLimitMax: int(env.RATE_LIMIT_MAX, DEFAULTS.rateLimitMax) || DEFAULTS.rateLimitMax,
		rateLimitWindowMs: int(env.RATE_LIMIT_WINDOW_MS, DEFAULTS.rateLimitWindowMs) || DEFAULTS.rateLimitWindowMs,
		maxPage: DEFAULTS.maxPage,
	};
}
