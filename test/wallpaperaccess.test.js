import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SELF, fetchMock } from 'cloudflare:test';

import { notFoundPage, wallpaperAccessDetails, wallpaperAccessLegacyGrid, wallpaperAccessListing } from './fixtures.js';
import { apiUrl } from './helpers.js';

const ORIGIN = 'https://wallpaperaccess.com';

beforeAll(() => {
	fetchMock.activate();
	fetchMock.disableNetConnect();
});

afterEach(() => {
	fetchMock.assertNoPendingInterceptors();
});

const intercept = (path, body, status = 200) =>
	fetchMock.get(ORIGIN).intercept({ path }).reply(status, body, { headers: { 'content-type': 'text/html' } });

describe('wallpaperaccess listings', () => {
	it('scrapes a collection without a browser and de-duplicates the cards', async () => {
		intercept('/anime', wallpaperAccessListing);

		const response = await SELF.fetch(apiUrl('/api/wallpapers?provider=wallpaperaccess&slug=anime'));

		expect(response.status).toBe(200);
		// No pagination bar on the source site, so no header.
		expect(response.headers.get('x-total-pages')).toBeNull();

		expect(await response.json()).toEqual([
			{
				title: '1920x1338 Anime HD Wallpaper and Background Image',
				link: 'https://wallpaperaccess.com/download/anime-435',
				thumb: 'https://wallpaperaccess.com/full/435.jpg',
				id: '435',
				resolution: '1920x1338',
			},
			{
				title: '4105x3268 Anime HD Wallpaper and Background Image',
				link: 'https://wallpaperaccess.com/download/anime-44724',
				thumb: 'https://wallpaperaccess.com/full/44724.jpg',
				id: '44724',
				resolution: '4105x3268',
			},
			{
				title: '1366x975 Nao Tomori',
				link: 'https://wallpaperaccess.com/download/anime-24538',
				thumb: 'https://wallpaperaccess.com/full/24538.png',
				id: '24538',
				resolution: '1366x975',
			},
		]);
	});

	it('resolves a collection through /api/category/{slug}', async () => {
		intercept('/anime', wallpaperAccessListing);

		const response = await SELF.fetch(apiUrl('/api/category/anime?provider=wallpaperaccess'));

		expect(response.status).toBe(200);
		expect(await response.json()).toHaveLength(3);
	});

	it('scrapes the home page when no slug is given', async () => {
		intercept('/', wallpaperAccessListing);

		const response = await SELF.fetch(apiUrl('/api/wallpapers?provider=wallpaperaccess'));

		expect(response.status).toBe(200);
		expect(await response.json()).toHaveLength(3);
	});

	it('falls back to .collection_thumb cards when download links are absent', async () => {
		intercept('/nature', wallpaperAccessLegacyGrid);

		const response = await SELF.fetch(apiUrl('/api/wallpapers?provider=wallpaperaccess&slug=nature'));

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual([
			{
				title: '1920x1080 Nature Wallpaper',
				link: 'https://wallpaperaccess.com/nature-123',
				thumb: 'https://wallpaperaccess.com/full/123.jpg',
				id: '123',
				resolution: '1920x1080',
			},
		]);
	});

	it('rejects page numbers, which the source site does not paginate', async () => {
		const response = await SELF.fetch(apiUrl('/api/wallpapers?provider=wallpaperaccess&page=2'));

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({
			error: 'Page navigation is not supported by the wallpaperaccess provider',
		});
	});

	it('reports no categories, like v1', async () => {
		const response = await SELF.fetch(apiUrl('/api/categories?provider=wallpaperaccess'));

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual([]);
	});
});

describe('wallpaperaccess details', () => {
	it('returns title, description, image and the download link', async () => {
		intercept('/anime', wallpaperAccessDetails);

		const response = await SELF.fetch(apiUrl('/api/wallpaper/anime/anime?provider=wallpaperaccess'));

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			title: 'Anime Wallpapers',
			description: 'A collection of the top 54 Anime wallpapers and backgrounds.',
			downloadLink: 'https://wallpaperaccess.com/download/anime-435',
			image: 'https://wallpaperaccess.com/full/435.jpg',
			resolution: '1920x1338',
			id: '435',
			pageUrl: 'https://wallpaperaccess.com/anime',
		});
	});

	it('maps an upstream 404 to a friendly 404', async () => {
		intercept('/nope', notFoundPage, 404);

		const response = await SELF.fetch(apiUrl('/api/wallpaper/anime/nope?provider=wallpaperaccess'));

		expect(response.status).toBe(404);
		expect(await response.json()).toEqual({ error: 'Wallpaper not found: /nope' });
	});
});
