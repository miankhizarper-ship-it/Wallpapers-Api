import { badRequest, notFound, upstreamError } from '../lib/errors.js';
import { fetchDocument } from '../lib/http.js';
import { absoluteUrl, attribute, imageUrl, resolutionFrom, runRewriter, squish, textHandler } from '../lib/rewrite.js';

export const id = '4kwallpapers';
export const name = '4KWallpapers';
export const homepage = 'https://4kwallpapers.com';

const BASE_URL = homepage;

/**
 * Builds listing URLs the way the source site does:
 *
 *   page 1 -> /anime/          (home listing -> /)
 *   page 4 -> /anime/?page=4   (home listing -> /?page=3)
 */
export function buildPageUrl(path, page) {
	const pageNumber = Number.parseInt(page, 10) || 1;
	const trimmed = String(path ?? '').trim();
	const clean = trimmed === '' || trimmed === '/' ? '' : `/${trimmed.replace(/^\/+|\/+$/g, '')}`;
	const base = clean === '' ? '/' : `${clean}/`;

	return pageNumber > 1 ? `${base}?page=${pageNumber}` : base;
}

/** Normalises a link found on the page into a site-relative path. */
function toPath(href) {
	if (!href) return null;

	try {
		const url = new URL(href, BASE_URL);
		return url.origin === new URL(BASE_URL).origin ? `${url.pathname}${url.search}` : url.toString();
	} catch {
		return href;
	}
}

/**
 * Scrapes one listing page (home, category or search).
 *
 * Returns `{ items, totalPages }`. `totalPages` comes from the pagination bar
 * ("‹ Previous 1 2 3 … 79 Next ›") and is `null` when the page has none.
 */
async function scrapeListing(url, options, { allowEmpty = false } = {}) {
	let response;
	let upstreamMode = null;

	try {
		({ response, mode: upstreamMode } = await fetchDocument(url, options));
	} catch (error) {
		// The source site answers 404 for pages past the end of a listing, which
		// we report as an empty page so "next" buttons stop cleanly.
		if (error.status === 404) return { items: [], totalPages: 0, sourceUrl: url, upstreamMode: null };
		throw error;
	}

	const items = [];
	const seenLinks = new Set();
	let current = null;
	let pagesText = '';
	let linkedPage = null;

	const rewriter = new HTMLRewriter()
		// One card per wallpaper.
		.on('.wallpapers__item', {
			element(element) {
				current = { title: null, link: null, thumb: null };

				element.onEndTag(() => {
					const item = current;
					current = null;

					if (!item?.link) return;

					// Promo / collection cards (e.g. "/5k-wallpapers/") are mixed
					// into listings - real wallpapers always end with "-{id}.html".
					const match = /-(\d+)\.html$/.exec(item.link);
					if (!match) return;
					if (seenLinks.has(item.link)) return;

					seenLinks.add(item.link);
					items.push({ title: item.title, link: item.link, thumb: item.thumb, id: match[1] });
				});
			},
		})
		// The first anchor of a card links to the wallpaper itself, later ones
		// point at tag pages.
		.on('.wallpapers__item a[href]', {
			element(element) {
				if (!current || current.link) return;

				current.link = toPath(element.getAttribute('href'));
				current.title = attribute(element, 'title') || current.title;
			},
		})
		.on('.wallpapers__item img', {
			element(element) {
				if (!current) return;

				current.thumb ??= imageUrl(element, BASE_URL);
				current.title ??= attribute(element, 'alt');
			},
		})
		// Pagination bar, text form: "1 2 3 … 79 Next ›"
		.on('p.pages', {
			text(chunk) {
				pagesText += chunk.text;
			},
		})
		// Pagination bar, link form (also covers layouts without `p.pages`).
		.on('a[href*="page="]', {
			element(element) {
				const match = /[?&]page=(\d+)/.exec(element.getAttribute('href') ?? '');
				if (match) linkedPage = Math.max(linkedPage ?? 0, Number(match[1]));
			},
		});

	await runRewriter(response, rewriter);

	const digits = (pagesText.match(/\d+/g) ?? []).map(Number).filter(Number.isFinite);
	if (typeof linkedPage === 'number') digits.push(linkedPage);
	const totalPages = digits.length ? Math.max(...digits) : null;

	if (!items.length && !allowEmpty && totalPages === null) {
		throw upstreamError(`No wallpapers found at ${url} - the source page layout may have changed`);
	}

	return { items, totalPages, sourceUrl: url, upstreamMode };
}

/** All wallpaper categories offered by the site. */
export async function categories(options = {}) {
	const { response } = await fetchDocument(BASE_URL, options);
	const result = [];
	const seen = new Set();

	await runRewriter(response, collectCategories(result, seen));

	return result;
}

/** Builds the `#categories-menu a` handler pair (element + text). */
function collectCategories(target, seen) {
	let href = null;
	let buffer = '';

	return new HTMLRewriter().on('#categories-menu a', {
		element(element) {
			href = attribute(element, 'href');
			buffer = '';

			element.onEndTag(() => {
				const relative = href ? href.replace(/^https?:\/\/[^/]+/i, '') : '';
				const slug = relative.replace(/^\/+|\/+$/g, '');
				// Menu labels sometimes include a count ("Anime 1234") - drop it.
				const label = squish(buffer).replace(/\s*[（(]?\d+[）)]?\s*$/, '').trim();

				if (label && slug && !seen.has(slug)) {
					seen.add(slug);
					target.push({ name: label, url: relative, slug });
				}

				href = null;
				buffer = '';
			});
		},
		text(chunk) {
			buffer += chunk.text;
		},
	});
}

/** Absolute upstream URL for a listing (also used by `/api/diagnose`). */
export function listingUrl({ path = '', page = 1 } = {}) {
	return `${BASE_URL}${buildPageUrl(path, page)}`;
}

/** Listing for a path (`''` = home, `/anime` = category). */
export async function list({ path = '', page = 1 } = {}, options = {}) {
	return scrapeListing(listingUrl({ path, page }), options);
}

/** Listing for a single category slug. */
export async function category({ slug, page = 1 } = {}, options = {}) {
	if (!slug) throw badRequest('Category slug is mandatory. Use /api/category/{slug}');
	return list({ path: `/${slug}`, page }, options);
}

/**
 * Search.
 *
 *   page 1   -> /search/?q={query}
 *   page 2+  -> /search/{query}?page={n}
 *
 * Multi-word queries are hyphenated the way the site expects
 * ("anime girl" -> "anime-girl").
 */
export async function search({ query, page = 1 } = {}, options = {}) {
	if (!query || !String(query).trim()) {
		throw badRequest('Search query is mandatory. Use /api/search/{query} or ?q={query}');
	}

	const term = encodeURIComponent(String(query).trim().replace(/\s+/g, '-'));
	const pageNumber = Number.parseInt(page, 10) || 1;

	const url =
		pageNumber > 1 ? `${BASE_URL}/search/${term}?page=${pageNumber}` : `${BASE_URL}/search/?q=${term}`;

	const result = await scrapeListing(url, options, { allowEmpty: true });

	// The site occasionally serves the query form instead of results for
	// `?q=`; the path form always renders the result grid.
	if (!result.items.length && !result.totalPages && pageNumber === 1) {
		return scrapeListing(`${BASE_URL}/search/${term}`, options, { allowEmpty: true });
	}

	return result;
}

/** Details for one wallpaper. */
export async function details({ category: categorySlug, slug } = {}, options = {}) {
	if (!slug) throw badRequest('Wallpaper slug is mandatory. Use /api/wallpaper/{category}/{slug}');

	// Without the ".html" suffix the site answers 200 with the *category* page
	// instead of the wallpaper, so the canonical URL is always used.
	const cleanSlug = /\.html$/i.test(slug) ? slug : `${slug}.html`;
	const path = categorySlug ? `/${categorySlug}/${cleanSlug}` : `/${cleanSlug}`;
	const url = `${BASE_URL}${path}`;

	let response;
	let upstreamMode = null;

	try {
		({ response, mode: upstreamMode } = await fetchDocument(url, options));
	} catch (error) {
		if (error.status === 404) throw notFound(`Wallpaper not found: ${path}`);
		throw error;
	}

	let hasResolutionBlock = false;
	let title = '';
	let description = '';
	let fallbackTitle = '';
	const downloadLinks = [];
	const tags = [];
	let downloadHref = null;
	let downloadLabel = '';

	const rewriter = new HTMLRewriter()
		.on('.wallpaper-resolutions', {
			element() {
				hasResolutionBlock = true;
			},
		})
		.on('h1', textHandler((text) => (title ||= text)))
		.on('.wall-intro', textHandler((text) => (description ||= text)))
		.on('meta[property="og:title"]', {
			element(element) {
				fallbackTitle ||= attribute(element, 'content') ?? '';
			},
		})
		.on('.wallpaper-resolutions a[href]', {
			element(element) {
				downloadHref = attribute(element, 'href');
				downloadLabel = '';

				element.onEndTag(() => {
					if (downloadHref?.startsWith('/images/wallpapers/')) {
						downloadLinks.push({
							// "1920x1080 (Full HD 1080p) | ..." -> "1920x1080"
							resolution: resolutionFrom(downloadLabel) ?? (downloadLabel.split(/\s+/)[0] || null),
							url: absoluteUrl(downloadHref, BASE_URL),
						});
					}

					downloadHref = null;
					downloadLabel = '';
				});
			},
			text(chunk) {
				downloadLabel += chunk.text;
			},
		})
		.on('.pic-right .tags a', textHandler((text) => text && !tags.includes(text) && tags.push(text)));

	await runRewriter(response, rewriter);

	// Real detail pages always render the resolution picker. A missing picker
	// (and no description) means we were served a category page - a soft 404.
	const exists = hasResolutionBlock || description || downloadLinks.length > 0;
	if (!exists) throw notFound(`Wallpaper not found: ${path}`);

	return {
		upstreamMode,
		data: {
			title: title || fallbackTitle || null,
			description: description || null,
			downloadLinks,
			tags,
			id: (/-(\d+)\.html$/i.exec(path)?.[1] ?? null),
		},
	};
}

export const supports = { categories: true, list: true, search: true, details: true };
