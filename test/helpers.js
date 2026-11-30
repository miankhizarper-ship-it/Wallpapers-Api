let counter = 0;

/**
 * Builds an API URL with a unique cache-busting parameter, so a response
 * cached by an earlier test can never leak into this one.
 */
export function apiUrl(path) {
	const url = new URL(path, 'https://api.test');
	url.searchParams.set('cb', String((counter += 1)));
	return url.toString();
}

/** Reads a JSON body with the type the API promises. */
export async function readJson(response) {
	return response.json();
}
