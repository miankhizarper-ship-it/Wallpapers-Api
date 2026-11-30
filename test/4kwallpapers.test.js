import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SELF, fetchMock } from 'cloudflare:test';

import { fourKCategoryPage, fourKDetails, fourKListing, fourKNoResults, notFoundPage } from './fixtures.js';
import { apiUrl } from './helpers.js';

const ORIGIN = 'https://4kwallpapers.com';

beforeAll(() => {
	fetchMock.activate();
	fetchMock.disableNetConnect();
});

afterEach(() => {
	fetchMock.assertNoPendingInterceptors();
});

const intercept = (path, body, status = 200) =>
	fetchMock.get(ORIGIN).intercept({ path }).reply(status, body, { headers: { 'content-type': 'text/html' } });

describe('4kwallpapers categories', () => {
	it('scrapes the menu, strips counts and de-duplicates', async () => {
		intercept('/', fourKListing);

		const response = await SELF.fetch(apiUrl('/api/categories?provider=4kwallpapers'));

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual([
			{ name: 'Abstract', url: '/abstract/', slug: 'abstract' },
			{ name: 'Anime', url: '/anime/', slug: 'anime' },
			{ name: 'Black', url: '/black-dark/', slug: 'black-dark' },
		]);
	});
});

describe('4kwallpapers listings', () => {
	it('parses a category page, filters promo cards and exposes total pages', async () => {
		intercept('/anime/?page=4', fourKListing);

		const response = await SELF.fetch(apiUrl('/api/category/anime?provider=4kwallpapers&page=4'));

		expect(response.status).toBe(200);
		expect(response.headers.get('x-total-pages')).toBe('78');

		const items = await response.json();
		expect(items).toEqual([
			{
				title: 'Dandadan Wallpaper',
				link: '/anime/dandadan-season-3-27978.html',
				thumb: 'https://4kwallpapers.com/images/walls/thumbs/27978.jpg',
				id: '27978',
			},
			{
				title: 'Asta Wallpaper',
				link: '/anime/asta-red-aesthetic-28014.html',
				thumb: 'https://4kwallpapers.com/images/walls/thumbs/28014.jpg',
				id: '28014',
			},
		]);
	});

	it('defaults to 4kwallpapers when ?provider= is omitted', async () => {
		intercept('/', fourKListing);

		const response = await SELF.fetch(apiUrl('/api/wallpapers'));

		expect(response.status).toBe(200);
		expect(response.headers.get('x-upstream-mode')).toBe('direct');
		expect(await response.json()).toHaveLength(2);
	});

	it('builds home listing URLs the way the site does', async () => {
		intercept('/?page=3', fourKListing);

		const response = await SELF.fetch(apiUrl('/api/wallpapers?provider=4kwallpapers&page=3'));

		expect(response.status).toBe(200);
		expect(await response.json()).toHaveLength(2);
	});

	it('accepts a slug on the wallpapers endpoint', async () => {
		intercept('/nature/?page=2', fourKListing);

		const response = await SELF.fetch(apiUrl('/api/wallpapers?provider=4kwallpapers&slug=nature&page=2'));

		expect(response.status).toBe(200);
		expect(await response.json()).toHaveLength(2);
	});

	it('returns an empty page (not an error) past the end of a listing', async () => {
		intercept('/anime/?page=999', notFoundPage, 404);

		const response = await SELF.fetch(apiUrl('/api/category/anime?provider=4kwallpapers&page=999'));

		expect(response.status).toBe(200);
		expect(response.headers.get('x-total-pages')).toBe('0');
		expect(await response.json()).toEqual([]);
	});
});

describe('4kwallpapers search', () => {
	it('hyphenates multi-word queries on page 1', async () => {
		intercept('/search/?q=anime-girl', fourKListing);

		const response = await SELF.fetch(apiUrl('/api/search/anime%20girl?provider=4kwallpapers'));

		expect(response.status).toBe(200);
		expect(await response.json()).toHaveLength(2);
	});

	it('accepts the query-string style too', async () => {
		intercept('/search/?q=naruto', fourKListing);

		const response = await SELF.fetch(apiUrl('/api/search?provider=4kwallpapers&q=naruto'));

		expect(response.status).toBe(200);
		expect(await response.json()).toHaveLength(2);
	});

	it('uses the path form for page 2+', async () => {
		intercept('/search/naruto?page=2', fourKListing);

		const response = await SELF.fetch(apiUrl('/api/search/naruto?provider=4kwallpapers&page=2'));

		expect(response.status).toBe(200);
		expect(await response.json()).toHaveLength(2);
	});

	it('falls back to the path form when the query form returns no grid', async () => {
		intercept('/search/?q=naruto', fourKNoResults);
		intercept('/search/naruto', fourKListing);

		const response = await SELF.fetch(apiUrl('/api/search/naruto?provider=4kwallpapers'));

		expect(response.status).toBe(200);
		expect(await response.json()).toHaveLength(2);
	});
});

describe('4kwallpapers details', () => {
	it('returns title, description, resolutions and tags', async () => {
		intercept('/anime/dandadan-season-3-27978.html', fourKDetails);

		const response = await SELF.fetch(
			apiUrl('/api/wallpaper/anime/dandadan-season-3-27978?provider=4kwallpapers'),
		);

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			title: 'Dandadan Season 3 Wallpaper',
			description:
				'Get this Cool Dandadan background in 7680x4320 8K resolution from Anime category.',
			downloadLinks: [
				{
					resolution: '1920x1080',
					url: 'https://4kwallpapers.com/images/wallpapers/dandadan-season-3-1920x1080-27978.jpg',
				},
				{
					resolution: '3840x2160',
					url: 'https://4kwallpapers.com/images/wallpapers/dandadan-season-3-3840x2160-27978.jpg',
				},
			],
			tags: ['Anime', 'Dandadan'],
			id: '27978',
		});
	});

	it('recognises the soft 404 (category page served for a wallpaper URL)', async () => {
		intercept('/nature/xyz.html', fourKCategoryPage);

		const response = await SELF.fetch(apiUrl('/api/wallpaper/nature/xyz?provider=4kwallpapers'));

		expect(response.status).toBe(404);
		expect(await response.json()).toEqual({ error: 'Wallpaper not found: /nature/xyz.html' });
	});

	it('maps an upstream 404 to a friendly 404', async () => {
		intercept('/nature/missing-123.html', notFoundPage, 404);

		const response = await SELF.fetch(apiUrl('/api/wallpaper/nature/missing-123?provider=4kwallpapers'));

		expect(response.status).toBe(404);
		expect(await response.json()).toEqual({ error: 'Wallpaper not found: /nature/missing-123.html' });
	});
});

describe('diagnose endpoint', () => {
	it('reports what was scraped and bypasses the cache', async () => {
		intercept('/anime/', fourKListing);

		const response = await SELF.fetch(
			apiUrl('/api/diagnose?provider=4kwallpapers&path=/anime'),
		);

		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('no-store');

		const body = await response.json();
		expect(body).toMatchObject({
			provider: '4kwallpapers',
			sourceUrl: 'https://4kwallpapers.com/anime/',
			itemCount: 2,
			totalPages: 78,
			path: 'anime',
		});
		expect(body.sample).toHaveLength(2);
	});
});
