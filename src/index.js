import { Hono } from 'hono';
import { cors } from 'hono/cors';

import { settings, VERSION } from './config.js';
import { edgeCache } from './lib/edge-cache.js';
import { ApiError, badRequest } from './lib/errors.js';
import { parsePage, safePath, safeSegment } from './lib/params.js';
import { rateLimit } from './lib/rate-limit.js';
import { getProvider, providerIds, providerSummaries } from './providers/index.js';

const app = new Hono();

/** Registers a route for both GET and HEAD. */
const get = (path, handler) => app.on(['GET', 'HEAD'], path, handler);

/** Options passed to the providers (`cacheTtl`, `timeoutMs`, ...). */
const requestOptions = (c) => settings(c.env);

/** Pages and details are cached; diagnostics never are. */
const neverCache = (c) => c.req.path === '/api/diagnose';

/* -------------------------------------------------------------------------- */
/* Middleware (outermost first)                                                */
/* -------------------------------------------------------------------------- */

// CORS: the API is public and read-only.
app.use(
	'*',
	cors({
		origin: '*',
		allowMethods: ['GET', 'HEAD', 'OPTIONS'],
		allowHeaders: ['Content-Type'],
		exposeHeaders: [
			'X-Total-Pages',
			'X-Cache',
			'RateLimit-Limit',
			'RateLimit-Remaining',
			'RateLimit-Reset',
			'RateLimit-Policy',
			'Retry-After',
		],
		maxAge: 86400,
	}),
);

// Hardening headers (the Worker equivalent of helmet).
app.use('*', async (c, next) => {
	await next();
	if (!c.res) return;

	c.header('X-Content-Type-Options', 'nosniff');
	c.header('X-Frame-Options', 'DENY');
	c.header('Referrer-Policy', 'no-referrer');
	c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
	c.header('Permissions-Policy', 'interest-cohort=()');
});

// Per-IP rate limiting (native binding when configured, in-isolate otherwise).
app.use('*', async (c, next) => {
	const config = requestOptions(c);
	return rateLimit({ max: config.rateLimitMax, windowMs: config.rateLimitWindowMs })(c, next);
});

// Edge cache for successful JSON responses.
app.use('*', async (c, next) => {
	const { cacheTtl } = requestOptions(c);
	return edgeCache({ ttl: cacheTtl, skip: neverCache })(c, next);
});

/* -------------------------------------------------------------------------- */
/* Routes                                                                      */
/* -------------------------------------------------------------------------- */

/** Health check (shape kept from v1, extra fields are additive). */
get('/', (c) =>
	c.json({
		message: '4k-wallpapers API is running',
		name: 'wallpapers-api',
		version: VERSION,
		runtime: 'cloudflare-workers',
		providers: providerIds,
		docs: '/api',
	}),
);

/** Self-describing index so the deployment can be discovered from a browser. */
get('/api', (c) =>
	c.json({
		name: 'wallpapers-api',
		version: VERSION,
		runtime: 'cloudflare-workers',
		providers: providerSummaries,
		endpoints: [
			{ method: 'GET', path: '/', description: 'Health check' },
			{ method: 'GET', path: '/api/providers', description: 'Providers and what they support' },
			{ method: 'GET', path: '/api/categories?provider={p}', description: 'All categories of a provider' },
			{
				method: 'GET',
				path: '/api/wallpapers?provider={p}&page={n}&slug={path}',
				description: 'Home / recent wallpapers (X-Total-Pages header)',
			},
			{
				method: 'GET',
				path: '/api/category/{slug}?provider={p}&page={n}',
				description: 'Wallpapers of one category',
			},
			{
				method: 'GET',
				path: '/api/search/{query}?provider={p}&page={n}',
				description: 'Search (also available as /api/search?q={query})',
			},
			{
				method: 'GET',
				path: '/api/wallpaper/{category}/{slug}?provider={p}',
				description: 'Wallpaper details and download links',
			},
			{
				method: 'GET',
				path: '/api/diagnose?provider={p}&path={path}&page={n}',
				description: 'Scrape a source page and report what was parsed (debugging)',
			},
		],
		notes: [
			'Every endpoint except / and /api requires ?provider=.',
			'Responses are JSON; list endpoints send X-Total-Pages.',
			'Add ?refresh=1 (or ?nocache=1) to bypass the edge cache.',
		],
	}),
);

get('/api/providers', (c) => c.json(providerSummaries));

get('/api/categories', async (c) => {
	const provider = getProvider(c.req.query('provider'));
	const categories = await provider.categories(requestOptions(c));

	return c.json(categories);
});

get('/api/wallpapers', async (c) => {
	const provider = getProvider(c.req.query('provider'));
	const page = parsePage(c.req.query('page'));
	const path = safePath(c.req.query('slug') ?? '', 'slug');
	const { items, totalPages } = await provider.list({ path, page }, requestOptions(c));

	return listResponse(c, items, totalPages);
});

get('/api/category/:slug', async (c) => {
	const provider = getProvider(c.req.query('provider'));
	const slug = safeSegment(c.req.param('slug'), 'category slug');
	const page = parsePage(c.req.query('page'));
	const { items, totalPages } = await provider.category({ slug, page }, requestOptions(c));

	return listResponse(c, items, totalPages);
});

/** Both search styles share one handler. */
const searchHandler = async (c) => {
	const provider = getProvider(c.req.query('provider'));
	const query = c.req.param('query') ?? c.req.query('q');

	if (!query || !query.trim()) {
		throw badRequest('Search query is mandatory. Use /api/search/{query} or ?q={query}');
	}

	if (typeof provider.search !== 'function') {
		throw badRequest('Search is not supported by this provider');
	}

	const page = parsePage(c.req.query('page'));
	const { items, totalPages } = await provider.search({ query, page }, requestOptions(c));

	return listResponse(c, items, totalPages);
};

get('/api/search', searchHandler);
get('/api/search/:query', searchHandler);

get('/api/wallpaper/:category/:slug', async (c) => {
	const provider = getProvider(c.req.query('provider'));
	const category = safeSegment(c.req.param('category'), 'category slug');
	const slug = safeSegment(c.req.param('slug'), 'wallpaper slug');
	const details = await provider.details({ category, slug }, requestOptions(c));

	return c.json(details);
});

/**
 * Debugging aid: runs the same scrape as `/api/wallpapers` and reports what was
 * parsed. Handy after deploying to check that a source site still matches the
 * selectors.
 */
get('/api/diagnose', async (c) => {
	const provider = getProvider(c.req.query('provider'));
	const path = safePath(c.req.query('path') ?? '', 'path');
	const page = parsePage(c.req.query('page'));
	const started = Date.now();

	const { items, totalPages, sourceUrl } = await provider.list({ path, page }, requestOptions(c));

	return c.json(
		{
			provider: provider.id,
			sourceUrl: sourceUrl ?? null,
			path: path || '/',
			page,
			itemCount: items.length,
			totalPages,
			sample: items.slice(0, 3),
			durationMs: Date.now() - started,
		},
		200,
		{ 'Cache-Control': 'no-store' },
	);
});

/* -------------------------------------------------------------------------- */
/* Helpers + error handling                                                    */
/* -------------------------------------------------------------------------- */

/** Sends a wallpaper list plus the scraped `X-Total-Pages` header. */
function listResponse(c, items, totalPages) {
	if (typeof totalPages === 'number') c.header('X-Total-Pages', String(totalPages));

	return c.json(items);
}

app.notFound((c) =>
	c.json(
		{
			error: `Not found: ${c.req.method} ${new URL(c.req.url).pathname}`,
			hint: 'GET /api lists every endpoint',
		},
		404,
	),
);

app.onError((error, c) => {
	const status = error instanceof ApiError ? error.status : 500;
	const message = error instanceof ApiError ? error.message : 'Internal server error';

	if (status >= 500) {
		console.error('[wallpapers-api]', c.req.method, c.req.url, error);
	}

	return c.json({ error: message }, status);
});

export default app;
export { app };
