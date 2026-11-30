import { badRequest } from './errors.js';

/** Highest page number forwarded to a source site. */
const MAX_PAGE = 1000;

/**
 * Parses the `page` query parameter. Anything that is not a positive integer
 * falls back to 1 (matching the previous API behaviour), and huge values are
 * clamped so we never hammer a source site.
 */
export function parsePage(value) {
	const parsed = Number.parseInt(value ?? '1', 10);
	if (!Number.isFinite(parsed) || parsed < 1) return 1;
	return Math.min(parsed, MAX_PAGE);
}

/**
 * Validates a single URL path segment (a category or wallpaper slug).
 * Rejects anything that could escape into another path.
 */
export function safeSegment(value, label = 'slug') {
	const raw = String(value ?? '').trim();
	if (!raw) throw badRequest(`Invalid ${label}: it cannot be empty`);
	if (raw === '.' || raw === '..' || raw.includes('..')) throw badRequest(`Invalid ${label}: "${raw}"`);
	if (!/^[A-Za-z0-9._~%-]+$/.test(raw)) throw badRequest(`Invalid ${label}: "${raw}"`);
	return raw;
}

/** Validates a short multi-segment path such as `nature/desert-rocks-27362`. */
export function safePath(value, label = 'path') {
	const raw = String(value ?? '').trim().replace(/^\/+|\/+$/g, '');
	if (!raw) return '';

	const segments = raw.split('/');
	if (segments.length > 4) throw badRequest(`Invalid ${label}: too many path segments`);

	return segments.map((segment) => safeSegment(segment, label)).join('/');
}
