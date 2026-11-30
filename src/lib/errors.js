/**
 * Errors that carry the HTTP status code we want to return to the client.
 * The API always answers with `{ "error": "..." }`, so the message here is
 * what the caller sees (never a stack trace).
 */
export class ApiError extends Error {
	constructor(status, message, options) {
		super(message, options);
		this.name = 'ApiError';
		this.status = status;
	}
}

export const badRequest = (message) => new ApiError(400, message);

export const notFound = (message) => new ApiError(404, message);

export const tooManyRequests = (message = 'Too many requests, please try again later.') => new ApiError(429, message);

/**
 * Something went wrong while talking to the source site. 502 = bad upstream
 * response, 504 = upstream took too long.
 */
export const upstreamError = (message, status = 502, cause) => new ApiError(status, message, cause ? { cause } : undefined);
