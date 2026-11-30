# Legacy Express / Vercel version

This folder is the original Express implementation of the API, preserved as-is so
the existing Vercel deployment keeps working while the Cloudflare Workers version
at the repository root is the supported one.

* `index.js` - Express app (routes, CORS, helmet, rate limiting)
* `providers/4kwallpapers.js` - axios + cheerio scraper
* `providers/wallpaperaccess.js` - Puppeteer scraper (requires a Chrome binary)
* `vercel.json` - Vercel serverless configuration

## Run locally

```bash
cd legacy
npm install
npm start            # http://localhost:3002
```

## Deploy to Vercel

Create a Vercel project with **Root Directory** set to `legacy`, or point the
existing project at it. `vercel.json` (a relative path) is picked up from there.

> The `wallpaperaccess` provider needs Puppeteer + a Chrome binary, which is not
> installed here, so it only works locally if you `npm i puppeteer` yourself.
> On Cloudflare Workers both providers work without a browser - see the root
> README.
