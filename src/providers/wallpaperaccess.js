import { badRequest, notFound } from '../lib/errors.js';
import { fetchDocument } from '../lib/http.js';
import { parsePage, safePath } from '../lib/params.js';
import { absoluteUrl, attribute, imageUrl, resolutionFrom, runRewriter, textHandler } from '../lib/rewrite.js';

export const id = 'wallpaperaccess';
export const name = 'WallpaperAccess';
export const homepage = 'https://wallpaperaccess.com';

const BASE_URL = homepage;

/** Numeric wallpaper id, taken from the tail of a `/download/...` link. */
const idFrom = (url) => /(\d+)\/?$/.exec(url ?? '')?.[1] ?? url ?? null;

/**
 * Scrapes a collection page (or the home page) into the common wallpaper shape.
 *
 * Unlike the previous Puppeteer implementation this only needs `fetch` plus
 * `HTMLRewriter`, so it runs on Cloudflare Workers without a browser.
 *
 * Every wallpaper shows up twice in the markup - once as the image link and
 * once as a "Get Wallpaper" button - so results are de-duplicated by id.
 */
async function scrapeCollection(url, options) {
	const response = await fetchDocument(url, options);

	const items = [];
	const byKey = new Map();
	const cardStack = [];
	const completedCards = [];
	let current = null;

	const rewriter = new HTMLRewriter()
		// Primary strategy: the download link is the most reliable identity.
		.on('a[href*="/download/"]', {
			element(element) {
				const href = absoluteUrl(attribute(element, 'href'), BASE_URL);
				if (!href) {
					current = null;
					return;
				}

				const key = idFrom(href);
				let item = byKey.get(key);

				if (!item) {
					item = {
						title: attribute(element, 'title'),
						link: href,
						thumb: null,
						id: key,
						resolution: null,
					};
					byKey.set(key, item);
					items.push(item);
				}

				current = item;
				element.onEndTag(() => {
					current = null;
				});
			},
		})
		.on('a[href*="/download/"] img', {
			element(element) {
				if (!current) return;

				current.thumb ??= imageUrl(element, BASE_URL);

				// The `alt` text is the descriptive label the site shows
				// ("1920x1338 Anime HD Wallpaper...") - prefer it over the
				// short anchor title.
				const alt = attribute(element, 'alt');
				if (alt) current.title = alt;
				current.resolution ??= resolutionFrom(alt) ?? resolutionFrom(current.title);
			},
		})
		// Fallback strategy: classic `.collection_thumb` cards, in case the site
		// changes its download links but keeps the grid markup.
		.on('.collection_thumb', {
			element(element) {
				const card = { link: null, thumb: null, title: null };
				cardStack.push(card);

				element.onEndTag(() => {
					cardStack.pop();
					completedCards.push(card);
				});
			},
		})
		.on('.collection_thumb a[href]', {
			element(element) {
				const card = cardStack.at(-1);
				if (!card || card.link) return;

				card.link = absoluteUrl(attribute(element, 'href'), BASE_URL);
				card.title ??= attribute(element, 'title');
			},
		})
		.on('.collection_thumb img', {
			element(element) {
				const card = cardStack.at(-1);
				if (!card) return;

				card.thumb ??= imageUrl(element, BASE_URL);

				const alt = attribute(element, 'alt');
				if (alt) card.title = alt;
			},
		});

	await runRewriter(response, rewriter);

	// Merge the fallback cards that the download-link strategy did not see.
	for (const card of completedCards) {
		if (!card.link) continue;

		const key = idFrom(card.link);
		if (byKey.has(key)) continue;

		const item = {
			title: card.title,
			link: card.link,
			thumb: card.thumb,
			id: key,
			resolution: resolutionFrom(card.title),
		};

		byKey.set(key, item);
		items.push(item);
	}

	return { items, totalPages: null, sourceUrl: url };
}

/** Wallpaper collections: `/` for the home page, `/{slug}` for a collection. */
export async function list({ path = '', page = 1 } = {}, options = {}) {
	if (parsePage(page) > 1) {
		throw badRequest('Page navigation is not supported by the wallpaperaccess provider');
	}

	const slug = safePath(path, 'path');
	return scrapeCollection(slug ? `${BASE_URL}/${slug}` : `${BASE_URL}/`, options);
}

/** A collection is addressed by its top-level slug, e.g. `/api/category/anime`. */
export async function category({ slug, page = 1 } = {}, options = {}) {
	if (!slug) throw badRequest('Category slug is mandatory. Use /api/category/{slug}');

	return list({ path: slug, page }, options);
}

/** Details for a collection or an individual download page. */
export async function details({ slug } = {}, options = {}) {
	if (!slug) throw badRequest('Wallpaper slug is mandatory. Use /api/wallpaper/{category}/{slug}');

	const clean = safePath(slug, 'slug');
	const url = `${BASE_URL}/${clean}`;

	let response;
	try {
		response = await fetchDocument(url, options);
	} catch (error) {
		if (error.status === 404) throw notFound(`Wallpaper not found: /${clean}`);
		throw error;
	}

	let title = '';
	let description = '';
	let image = null;
	let downloadLink = null;
	let resolution = null;

	const rewriter = new HTMLRewriter()
		.on('h1', textHandler((text) => (title ||= text)))
		.on('meta[name="description"]', {
			element(element) {
				description ||= attribute(element, 'content') ?? '';
			},
		})
		.on('meta[property="og:image"]', {
			element(element) {
				image ??= absoluteUrl(attribute(element, 'content'), BASE_URL);
			},
		})
		.on('a[href*="/download/"]', {
			element(element) {
				downloadLink ??= absoluteUrl(attribute(element, 'href'), BASE_URL);
			},
		})
		.on('img', {
			element(element) {
				const candidate = imageUrl(element, BASE_URL);
				if (!candidate || !/\/full\/\d+\.(jpe?g|png|webp)$/i.test(candidate)) return;

				image ??= candidate;
				resolution ??= resolutionFrom(attribute(element, 'alt'));
			},
		});

	await runRewriter(response, rewriter);

	if (!title && !image && !downloadLink) throw notFound(`Wallpaper not found: /${clean}`);

	return {
		title: title || null,
		description: description || null,
		downloadLink,
		image,
		resolution,
		id: idFrom(downloadLink ?? clean),
		pageUrl: url,
	};
}

/**
 * The site has no stable category feed to scrape, so - like the previous
 * version - this provider reports no categories. Every top-level slug
 * (`/anime`, `/nature`, ...) can still be used with `/api/category/{slug}`.
 */
export const categories = async () => [];

export const supports = { categories: false, list: true, search: false, details: true };
