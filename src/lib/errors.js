/**
 * Errors that carry the HTTP status code we want to return to the client.
 *
 * The API answers with `{ "error": "..." }`, plus an optional `hint` that
 * explains what to do about it (used for blocked upstreams).
 */
export class ApiError extends Error {
	constructor(status, message, options = {}) {
		super(message, options.cause ? { cause: options.cause } : undefined);
		this.name = 'ApiError';
		this.status = status;
		this.hint = options.hint ?? null;
	}
}

export const badRequest = (message, options) => new ApiError(400, message, options);

export const notFound = (message, options) => new ApiError(404, message, options);

export const tooManyRequests = (message = 'Too many requests, please try again later.', options) =>
	new ApiError(429, message, options);

/**
 * Something went wrong while talking to the source site. 502 = bad upstream
 * response, 504 = upstream took too long.
 */
export const upstreamError = (message, status = 502, options = {}) => new ApiError(status, message, options);
