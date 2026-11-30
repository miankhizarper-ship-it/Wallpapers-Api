import { tooManyRequests } from './errors.js';

/**
 * Best-effort, per-isolate rate limiter.
 *
 * Cloudflare runs many isolates per colo, so this map is not shared across the
 * edge - it protects a single isolate from a single abusive client. If the
 * optional `RATE_LIMITER` binding is configured in wrangler.jsonc, the native
 * (globally consistent) limiter is used instead and this map is never touched.
 */
const buckets = new Map();
const MAX_TRACKED_CLIENTS = 5000;

/** Identifies the caller for rate limiting purposes. */
export function clientKey(c) {
	const forwarded = c.req.header('x-forwarded-for');
	return (
		c.req.header('cf-connecting-ip') ||
		c.req.header('x-real-ip') ||
		forwarded?.split(',')[0]?.trim() ||
		'anonymous'
	);
}

function prune(now) {
	if (buckets.size <= MAX_TRACKED_CLIENTS) return;
	for (const [key, bucket] of buckets) {
		if (bucket.resetAt <= now) buckets.delete(key);
	}
}

function localLimit(key, max, windowMs) {
	const now = Date.now();
	let bucket = buckets.get(key);

	if (!bucket || bucket.resetAt <= now) {
		prune(now);
		bucket = { count: 0, resetAt: now + windowMs };
		buckets.set(key, bucket);
	}

	bucket.count += 1;

	return {
		allowed: bucket.count <= max,
		remaining: Math.max(0, max - bucket.count),
		resetAt: bucket.resetAt,
	};
}

/**
 * Hono middleware. Adds the standard `RateLimit-*` headers to every response
 * and answers `429` once the caller is over the limit.
 */
export function rateLimit({ max, windowMs }) {
	return async (c, next) => {
		const key = clientKey(c);
		const native = c.env?.RATE_LIMITER;
		let allowed;
		let remaining = null;
		let resetAt = null;

		if (native && typeof native.limit === 'function') {
			const outcome = await native.limit({ key });
			allowed = outcome?.success !== false;
		} else {
			({ allowed, remaining, resetAt } = localLimit(key, max, windowMs));
		}

		if (!allowed) {
			const retryAfter = Math.max(1, Math.ceil(((resetAt ?? Date.now() + windowMs) - Date.now()) / 1000));
			return c.json(
				{ error: 'Too many requests, please try again later.' },
				429,
				{
					'RateLimit-Limit': String(max),
					'RateLimit-Remaining': '0',
					'RateLimit-Reset': String(retryAfter),
					'RateLimit-Policy': `${max};w=${Math.ceil(windowMs / 1000)}`,
					'Retry-After': String(retryAfter),
				},
			);
		}

		await next();

		if (!c.res) return;

		c.header('RateLimit-Limit', String(max));
		if (remaining !== null) c.header('RateLimit-Remaining', String(remaining));
		c.header('RateLimit-Reset', String(Math.max(1, Math.ceil(((resetAt ?? Date.now() + windowMs) - Date.now()) / 1000))));
		c.header('RateLimit-Policy', `${max};w=${Math.ceil(windowMs / 1000)}`);
	};
}
