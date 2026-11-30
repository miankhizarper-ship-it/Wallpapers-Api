import { ApiError, upstreamError } from './errors.js';

/**
 * Runs an `HTMLRewriter` over a streaming response and throws the result away.
 *
 * We only care about the data captured by the handlers, and draining (instead
 * of buffering the whole document into a string) keeps memory and CPU usage
 * low, which matters on Cloudflare Workers.
 */
export async function runRewriter(response, rewriter) {
	const transformed = rewriter.transform(response);

	if (!transformed.body) return;

	try {
		await transformed.body.pipeTo(new WritableStream());
	} catch (error) {
		// Keep our own errors (e.g. a 404 raised from a handler) intact.
		if (error instanceof ApiError) throw error;
		throw upstreamError(`Could not parse the upstream page: ${error?.message ?? error}`, 502, error);
	}
}

/** Collapses markup whitespace into single spaces. */
export const squish = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

/**
 * Builds an element handler that reads the element's text content and reports
 * it once the closing tag is reached.
 *
 * HTMLRewriter streams text in chunks, so the buffer has to be concatenated
 * before it is usable. `report` is called with `(text, startTagElement)`.
 */
export function textHandler(report) {
	let buffer = '';
	let startElement = null;

	return {
		element(element) {
			buffer = '';
			startElement = element;
			element.onEndTag(() => report(squish(buffer), startElement));
		},
		text(chunk) {
			buffer += chunk.text;
		},
	};
}

/** Reads an attribute, returning `null` instead of `undefined`/`''`. */
export function attribute(element, name) {
	const value = element.getAttribute(name);
	return value === null || value === '' ? null : value;
}

/** Turns a possibly-relative href/src into an absolute URL. */
export function absoluteUrl(value, base) {
	if (!value) return null;

	const trimmed = String(value).trim();
	if (!trimmed) return null;
	if (/^data:/i.test(trimmed)) return null;
	if (/^https?:\/\//i.test(trimmed)) return trimmed;
	if (trimmed.startsWith('//')) return `https:${trimmed}`;

	return `${base.replace(/\/+$/, '')}${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
}

/** Picks the first candidate out of a `srcset` attribute. */
export function firstFromSrcset(value) {
	if (!value) return null;
	const candidate = String(value).split(',')[0]?.trim();
	return candidate ? candidate.split(/\s+/)[0] : null;
}

/** Attributes that may hold a usable image URL on lazy-loading sites. */
const IMAGE_ATTRIBUTES = ['data-src', 'data-original', 'data-lazy-src', 'data-lazy', 'src', 'srcset', 'data-srcset'];

/** Resolves the best image URL from an `<img>` element (handles lazy loading). */
export function imageUrl(element, base) {
	for (const name of IMAGE_ATTRIBUTES) {
		const value = element.getAttribute(name);
		if (!value) continue;

		const candidate = name.includes('srcset') ? firstFromSrcset(value) : value;
		const url = absoluteUrl(candidate, base);
		if (url) return url;
	}

	return null;
}

/** Extracts a `1920x1080`-style resolution from free text. */
export function resolutionFrom(value) {
	const match = String(value ?? '').match(/(\d{3,5})\s*[x×]\s*(\d{3,5})/i);
	return match ? `${match[1]}x${match[2]}` : null;
}
