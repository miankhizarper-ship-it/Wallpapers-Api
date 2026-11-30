import { describe, expect, it } from 'vitest';
import { SELF } from 'cloudflare:test';

import { app } from '../src/index.js';
import { apiUrl } from './helpers.js';

describe('health + discovery', () => {
	it('keeps the v1 health-check message', async () => {
		const response = await SELF.fetch(apiUrl('/'));

		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toContain('application/json');

		const body = await response.json();
		expect(body.message).toBe('4k-wallpapers API is running');
		expect(body.runtime).toBe('cloudflare-workers');
		expect(body.providers).toEqual(['4kwallpapers', 'wallpaperaccess']);
		expect(body.docs).toBe('/api');
	});

	it('describes itself on GET /api', async () => {
		const response = await SELF.fetch(apiUrl('/api'));
		const body = await response.json();

		expect(response.status).toBe(200);
		expect(body.endpoints.map((endpoint) => endpoint.path)).toContain('/api/wallpaper/{category}/{slug}?provider={p}');
	});

	it('lists providers with their capabilities', async () => {
		const response = await SELF.fetch(apiUrl('/api/providers'));
		const body = await response.json();

		expect(response.status).toBe(200);
		expect(body).toEqual([
			{
				id: '4kwallpapers',
				name: '4KWallpapers',
				homepage: 'https://4kwallpapers.com',
				supports: { categories: true, list: true, search: true, details: true },
			},
			{
				id: 'wallpaperaccess',
				name: 'WallpaperAccess',
				homepage: 'https://wallpaperaccess.com',
				supports: { categories: false, list: true, search: false, details: true },
			},
		]);
	});
});

describe('validation', () => {
	it('requires a provider', async () => {
		const response = await SELF.fetch(apiUrl('/api/categories'));

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({
			error: 'Provider is mandatory. Use ?provider=4kwallpapers or ?provider=wallpaperaccess',
		});
	});

	it('rejects an unknown provider', async () => {
		const response = await SELF.fetch(apiUrl('/api/categories?provider=nope'));

		expect(response.status).toBe(400);
		expect((await response.json()).error).toContain('Invalid provider');
	});

	it('requires a search query', async () => {
		const response = await SELF.fetch(apiUrl('/api/search?provider=4kwallpapers'));

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({
			error: 'Search query is mandatory. Use /api/search/{query} or ?q={query}',
		});
	});

	it('reports unsupported search for wallpaperaccess', async () => {
		const response = await SELF.fetch(apiUrl('/api/search/anime?provider=wallpaperaccess'));

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ error: 'Search is not supported by this provider' });
	});

	it('rejects path traversal attempts in slugs', async () => {
		const response = await SELF.fetch(apiUrl('/api/category/..%2Fsecret?provider=4kwallpapers'));

		expect(response.status).toBe(400);
		expect((await response.json()).error).toContain('Invalid category slug');
	});
});

describe('routing', () => {
	it('answers unknown routes with a JSON 404', async () => {
		const response = await SELF.fetch(apiUrl('/api/nope'));

		expect(response.status).toBe(404);
		const body = await response.json();
		expect(body.error).toContain('Not found');
		expect(body.hint).toBe('GET /api lists every endpoint');
	});

	it('answers CORS preflight requests', async () => {
		const response = await SELF.fetch('https://api.test/api/providers', { method: 'OPTIONS' });

		expect(response.status).toBe(204);
		expect(response.headers.get('access-control-allow-origin')).toBe('*');
		expect(response.headers.get('access-control-expose-headers')).toContain('X-Total-Pages');
	});

	it('adds hardening headers', async () => {
		const response = await SELF.fetch(apiUrl('/'));

		expect(response.headers.get('x-content-type-options')).toBe('nosniff');
		expect(response.headers.get('x-frame-options')).toBe('DENY');
		expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
	});

	it('supports HEAD requests', async () => {
		const response = await SELF.fetch(apiUrl('/api/providers'), { method: 'HEAD' });

		expect(response.status).toBe(200);
	});
});

describe('edge cache', () => {
	it('serves a repeated request from the cache', async () => {
		const url = apiUrl('/api/providers');

		const first = await SELF.fetch(url);
		const second = await SELF.fetch(url);

		expect(first.headers.get('x-cache')).toBe('MISS');
		expect(first.headers.get('cache-control')).toContain('public, max-age=');
		expect(second.headers.get('x-cache')).toBe('HIT');
	});

	it('bypasses the cache with ?refresh=1', async () => {
		const url = apiUrl('/api/providers?refresh=1');

		const first = await SELF.fetch(url);
		const second = await SELF.fetch(url);

		expect(first.headers.get('x-cache')).toBe('BYPASS');
		expect(second.headers.get('x-cache')).toBe('BYPASS');
	});
});

describe('rate limiting', () => {
	it('returns 429 with RateLimit headers once the budget is used up', async () => {
		const env = { RATE_LIMIT_MAX: '2', RATE_LIMIT_WINDOW_MS: '60000', CACHE_TTL: '0' };
		const headers = { 'x-forwarded-for': '203.0.113.9' };

		const first = await app.request('/api/providers', { headers }, env);
		const second = await app.request('/api/providers', { headers }, env);
		const third = await app.request('/api/providers', { headers }, env);

		expect(first.status).toBe(200);
		expect(first.headers.get('ratelimit-limit')).toBe('2');
		expect(first.headers.get('ratelimit-remaining')).toBe('1');

		expect(second.status).toBe(200);
		expect(second.headers.get('ratelimit-remaining')).toBe('0');

		expect(third.status).toBe(429);
		expect(third.headers.get('ratelimit-remaining')).toBe('0');
		expect(third.headers.get('retry-after')).toBeTruthy();
		expect(await third.json()).toEqual({ error: 'Too many requests, please try again later.' });
	});
});
