import { badRequest } from '../lib/errors.js';
import * as fourKWallpapers from './4kwallpapers.js';

/**
 * Provider registry.
 *
 * Only 4kwallpapers is enabled: wallpaperaccess needed a headless browser in
 * v1 and its Cloudflare-protected pages are not reachable from Workers, so it
 * was removed instead of shipping a provider that always fails.
 */
const modules = [fourKWallpapers];

/** `{ '4kwallpapers': module }` */
export const providers = Object.fromEntries(modules.map((provider) => [provider.id, provider]));

export const providerIds = modules.map((provider) => provider.id);

/** Used when `?provider=` is omitted. */
export const defaultProviderId = modules[0].id;

/** Small public description of every provider, used by `/api/providers`. */
export const providerSummaries = modules.map((provider) => ({
	id: provider.id,
	name: provider.name,
	homepage: provider.homepage,
	supports: provider.supports,
}));

/**
 * Resolves `?provider=` to a provider module.
 *
 * The parameter is optional now that there is a single provider (omitting it
 * selects `4kwallpapers`), but an unknown value is still a 400 so mistakes are
 * not silently ignored.
 */
export function getProvider(value) {
	const key = String(value ?? '').trim().toLowerCase() || defaultProviderId;
	const provider = providers[key];

	if (!provider) {
		throw badRequest(`Invalid provider: "${key}". Supported: ${providerIds.join(', ')}`, {
			hint: 'Only the 4kwallpapers provider is enabled in this deployment.',
		});
	}

	return provider;
}
