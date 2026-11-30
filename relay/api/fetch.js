/**
 * Minimal relay for the wallpaper API.
 *
 * 4kwallpapers.com sits behind Cloudflare and refuses Cloudflare-to-Cloudflare
 * traffic (Workers always send an unremovable `CF-Worker` header), so a Worker
 * gets 403. This function fetches the page from a non-Cloudflare network and
 * returns the raw HTML, which the Worker then parses as usual.
 *
 * GET /api/fetch?url=https%3A%2F%2F4kwallpapers.com%2Fanime%2F
 * GET /api/fetch?url=...&token=YOUR_SECRET      (when RELAY_TOKEN is set)
 */

// Only these hosts may be fetched - this is not an open proxy.
const ALLOWED_HOSTS = new Set(['4kwallpapers.com', 'www.4kwallpapers.com']);

const BROWSER_HEADERS = {
	'user-agent':
		'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
	accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
	'accept-language': 'en-US,en;q=0.9',
	'upgrade-insecure-requests': '1',
};

module.exports = async (req, res) => {
	const expectedToken = process.env.RELAY_TOKEN;
	const givenToken = req.query.token || req.headers['x-relay-token'];

	if (expectedToken && givenToken !== expectedToken) {
		return res.status(401).json({ error: 'Unauthorized' });
	}

	const raw = Array.isArray(req.query.url) ? req.query.url[0] : req.query.url;
	if (!raw) return res.status(400).json({ error: 'Missing ?url=' });

	let target;
	try {
		target = new URL(raw);
	} catch {
		return res.status(400).json({ error: 'Invalid ?url=' });
	}

	if (target.protocol !== 'https:') return res.status(400).json({ error: 'Only https URLs are allowed' });
	if (!ALLOWED_HOSTS.has(target.hostname)) {
		return res.status(403).json({ error: `Host not allowed: ${target.hostname}` });
	}

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 15000);

	try {
		const upstream = await fetch(target, {
			headers: { ...BROWSER_HEADERS, referer: target.origin + '/' },
			redirect: 'follow',
			signal: controller.signal,
		});

		const body = await upstream.text();

		res.status(upstream.status);
		res.setHeader('content-type', upstream.headers.get('content-type') ?? 'text/html; charset=utf-8');
		res.setHeader('x-relay-status', String(upstream.status));
		// Successful pages are worth caching; blocks are not.
		res.setHeader('cache-control', upstream.ok ? 'public, max-age=120, s-maxage=300' : 'no-store');

		return res.send(body);
	} catch (error) {
		return res.status(502).json({ error: `Relay fetch failed: ${error.message}` });
	} finally {
		clearTimeout(timer);
	}
};
