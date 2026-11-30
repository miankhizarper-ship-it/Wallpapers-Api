import { badRequest } from '../lib/errors.js';
import * as fourKWallpapers from './4kwallpapers.js';
import * as wallpaperAccess from './wallpaperaccess.js';

const modules = [fourKWallpapers, wallpaperAccess];

/** `{ '4kwallpapers': module, wallpaperaccess: module }` */
export const providers = Object.fromEntries(modules.map((provider) => [provider.id, provider]));

export const providerIds = modules.map((provider) => provider.id);

/** Small public description of every provider, used by `/api/providers`. */
export const providerSummaries = modules.map((provider) => ({
	id: provider.id,
	name: provider.name,
	homepage: provider.homepage,
	supports: provider.supports,
}));

/** Resolves `?provider=` to a provider module, or throws a 400. */
export function getProvider(value) {
	const key = String(value ?? '').trim().toLowerCase();

	if (!key) {
		throw badRequest('Provider is mandatory. Use ?provider=4kwallpapers or ?provider=wallpaperaccess');
	}

	const provider = providers[key];
	if (!provider) {
		throw badRequest(`Invalid provider: "${key}". Supported: ${providerIds.join(', ')}`);
	}

	return provider;
}
