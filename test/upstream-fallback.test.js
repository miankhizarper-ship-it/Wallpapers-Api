import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SELF, fetchMock } from 'cloudflare:test';

import { app } from '../src/index.js';
import { fourKListing } from './fixtures.js';
import { apiUrl } from './helpers.js';

/**
 * 4kwallpapers.com is Cloudflare-fronted, and Workers cannot hide their
 * `CF-Worker` header / shared egress IP, so the site answers 403. These tests
 * cover the fallback transports that keep the API usable.
 */
const TARGET = 'https://4kwallpapers.com/anime/';
const HTML = { 'content-type': 'text/html' };
const BLOCKED = '<!DOCTYPE html><html><head><title>Just a moment...</title></head><body>Enable JavaScript and cookies to continue</body></html>';

const blockDirect = () =>
	fetchMock.get('https://4kwallpapers.com').intercept({ path: '/anime/' }).reply(403, BLOCKED, {
		headers: { ...HTML, 'cf-mitigated': 'challenge', server: 'cloudflare' },
	});

const allowAllOrigins = () =>
	fetchMock
		.get('https://api.allorigins.win')
		.intercept({ path: `/raw?url=${encodeURIComponent(TARGET)}` })
		.reply(200, fourKListing, { headers: HTML });

beforeAll(() => {
	fetchMock.activate();
	fetchMock.disableNetConnect();
});

afterEach(() => {
	fetchMock.assertNoPendingInterceptors();
});

describe('blocked upstream fallback', () => {
	it('retries a 403 through a public proxy and reports the transport', async () => {
		blockDirect();
		allowAllOrigins();

		const response = await SELF.fetch(apiUrl('/api/category/anime'));

		expect(response.status).toBe(200);
		expect(response.headers.get('x-upstream-mode')).toBe('allorigins');
		expect(response.headers.get('x-total-pages')).toBe('78');
		expect(await response.json()).toHaveLength(2);
	});

	it('falls through to the next proxy when the first one fails', async () => {
		blockDirect();
		fetchMock
			.get('https://api.allorigins.win')
			.intercept({ path: `/raw?url=${encodeURIComponent(TARGET)}` })
			.reply(429, 'slow down', { headers: HTML });
		fetchMock
			.get('https://api.codetabs.com')
			.intercept({ path: `/v1/proxy?quest=${encodeURIComponent(TARGET)}` })
			.reply(200, fourKListing, { headers: HTML });

		const response = await SELF.fetch(apiUrl('/api/category/anime?refresh=1'));

		expect(response.status).toBe(200);
		expect(response.headers.get('x-upstream-mode')).toBe('codetabs');
	});

	it('explains the block when fallbacks are disabled', async () => {
		blockDirect();

		const response = await app.request(
			'https://api.test/api/category/anime',
			{},
			{ CACHE_TTL: '0', PUBLIC_PROXY_FALLBACK: '0' },
		);

		expect(response.status).toBe(502);

		const body = await response.json();
		expect(body.error).toContain('Upstream blocked the request');
		expect(body.error).toContain('cf-mitigated=challenge');
		expect(body.hint).toContain('UPSTREAM_FETCH_PROXY');
	});

	it('uses the configured relay before any public proxy', async () => {
		blockDirect();
		fetchMock
			.get('https://relay.example.dev')
			.intercept({ path: `/fetch?url=${encodeURIComponent(TARGET)}` })
			.reply(200, fourKListing, { headers: HTML });

		const response = await app.request(
			'https://api.test/api/category/anime',
			{},
			{ CACHE_TTL: '0', UPSTREAM_FETCH_PROXY: 'https://relay.example.dev/fetch?url={url}' },
		);

		expect(response.status).toBe(200);
		expect(response.headers.get('x-upstream-mode')).toBe('relay');
		expect(await response.json()).toHaveLength(2);
	});
});

describe('transport diagnostics', () => {
	it('reports every transport from /api/diagnose/upstream', async () => {
		blockDirect();
		allowAllOrigins();
		fetchMock
			.get('https://api.codetabs.com')
			.intercept({ path: `/v1/proxy?quest=${encodeURIComponent(TARGET)}` })
			.reply(502, 'bad gateway', { headers: HTML });

		const response = await SELF.fetch(apiUrl('/api/diagnose/upstream?path=/anime'));

		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('no-store');

		const body = await response.json();
		expect(body.target).toBe(TARGET);
		expect(body.ok).toBe(true);
		expect(body.working).toEqual(['allorigins']);

		const direct = body.probes.find((probe) => probe.transport === 'direct');
		expect(direct.status).toBe(403);
		expect(direct.blocked).toBe(true);
		expect(direct.cfMitigated).toBe('challenge');

		const codetabs = body.probes.find((probe) => probe.transport === 'codetabs');
		expect(codetabs.status).toBe(502);
		expect(codetabs.ok).toBe(false);
	});
});
