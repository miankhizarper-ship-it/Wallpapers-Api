# Wallpapers API — Cloudflare Workers edition

A multi-provider wallpaper scraping API that runs as a **single Cloudflare Worker**.

It is a rewrite of the original Express + Puppeteer API:

| | v1 (Express) | v2 (this repo) |
| :--- | :--- | :--- |
| Runtime | Node.js / Vercel function | Cloudflare Workers (workerd) |
| HTML parsing | axios + cheerio | native `HTMLRewriter` (streaming) |
| `wallpaperaccess` provider | Puppeteer (needs a Chrome binary) | plain `fetch` – works in a Worker |
| Bundle | npm tree of ~50 MB | one Worker, ~24 KiB gzipped |
| Caching | none | edge cache + upstream `cacheTtl` |
| Rate limiting | express-rate-limit (per instance) | native binding **or** built-in fallback |

No Node.js built-ins and no browser are required, so it deploys on the
**Workers free plan**. The old Express version is preserved untouched in
[`legacy/`](legacy/) if you still want the Vercel deployment.

---

## Documentation

| Document | What is inside |
| :--- | :--- |
| **[`docs/API.md`](docs/API.md)** | Full API reference: every endpoint and parameter, all response headers, the complete status-code catalogue, field-by-field object tables, real example payloads, provider behaviour, pagination guide, cURL/JavaScript/Python/TypeScript recipes and troubleshooting. |
| **[`docs/openapi.yaml`](docs/openapi.yaml)** | OpenAPI 3.1 description of the whole surface — import it into Postman, Insomnia, Swagger Editor or Bruno. |

Quick sanity check of a fresh deployment:

```bash
curl "$BASE/api"                                   # endpoint index
curl "$BASE/api/diagnose?provider=4kwallpapers&path=/anime"   # scraper health
```

---

## Deploy in three commands

```bash
npm install
npx wrangler login     # opens the browser once
npm run deploy
```

Wrangler prints the live URL when it finishes, normally:

```
https://wallpapers-api.<your-subdomain>.workers.dev
```

That is it — there is nothing to configure, no database, no secrets.

<details>
<summary>Deploying from CI / without the interactive login</summary>

Create an API token in the Cloudflare dashboard (**My Profile → API Tokens →
Edit Cloudflare Workers** template), then:

```bash
CLOUDFLARE_API_TOKEN=xxx CLOUDFLARE_ACCOUNT_ID=yyy npm run deploy
```

The included workflow [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)
does exactly this on every push to `main` once you add the
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets.

</details>

### Check that it worked

```bash
BASE=https://wallpapers-api.<your-subdomain>.workers.dev

curl "$BASE/"                                   # health check
curl "$BASE/api/providers"                      # what each provider supports
curl "$BASE/api/category/anime?provider=4kwallpapers&page=2"
curl -i "$BASE/api/wallpapers?provider=4kwallpapers" | grep -i x-total-pages
```

`/api/diagnose` scrapes a page and reports what was parsed, which is the fastest
way to confirm the source sites still match the selectors after a deployment:

```bash
curl "$BASE/api/diagnose?provider=4kwallpapers&path=/anime"
# { "provider":"4kwallpapers", "sourceUrl":"https://4kwallpapers.com/anime/",
#   "itemCount":24, "totalPages":79, "sample":[...], "durationMs":412 }
```

---

## Endpoints

Every request needs `?provider=4kwallpapers` or `?provider=wallpaperaccess`.
All responses are `application/json`; errors are `{ "error": "message" }`.

### `GET /` — health check

```json
{ "message": "4k-wallpapers API is running", "version": "2.0.0", "runtime": "cloudflare-workers", "providers": ["4kwallpapers", "wallpaperaccess"], "docs": "/api" }
```

The `message` field is unchanged from v1, so existing uptime checks keep working.

### `GET /api` — self-describing index

Lists every endpoint, the providers and their capabilities. Handy to open in a
browser right after deploying.

### `GET /api/providers`

```json
[
  { "id": "4kwallpapers",    "name": "4KWallpapers",  "homepage": "https://4kwallpapers.com",
    "supports": { "categories": true,  "list": true, "search": true,  "details": true } },
  { "id": "wallpaperaccess", "name": "WallpaperAccess", "homepage": "https://wallpaperaccess.com",
    "supports": { "categories": false, "list": true, "search": false, "details": true } }
]
```

### `GET /api/categories?provider={p}`

```json
[{ "name": "Abstract", "url": "/abstract/", "slug": "abstract" }]
```

`wallpaperaccess` returns `[]` (unchanged from v1 — the site has no stable
category feed), but any top-level slug still works with
`/api/category/{slug}`.

### `GET /api/wallpapers?provider={p}&page={n}&slug={path}`

Home / recent wallpapers. `slug` optionally points at another listing path.

```json
[
  {
    "title": "Dandadan Wallpaper",
    "link": "/anime/dandadan-season-3-27978.html",
    "thumb": "https://4kwallpapers.com/images/walls/thumbs/27978.jpg",
    "id": "27978"
  }
]
```

* Page 1 of the 4KWallpapers home listing returns 34 wallpapers, later pages 24.
* `X-Total-Pages` carries the number of pages scraped from the pagination bar.

### `GET /api/category/{slug}?provider={p}&page={n}`

Same shape as above. Example: `/api/category/anime?provider=4kwallpapers&page=4`.

### `GET /api/search/{query}?provider={p}&page={n}`

Also available in query style: `/api/search?provider=4kwallpapers&q=naruto`.

* Multi-word queries are hyphenated (`anime girl` → `anime-girl`).
* `wallpaperaccess` does not support search → `400`.
* If the source site answers with the empty query form, the API retries the
  path form automatically.

### `GET /api/wallpaper/{category}/{slug}?provider={p}`

The `.html` suffix is optional.

```json
{
  "title": "Dandadan Season 3 Wallpaper",
  "description": "Get this Cool Dandadan background in 7680x4320 8K resolution ...",
  "downloadLinks": [
    { "resolution": "1920x1080", "url": "https://4kwallpapers.com/images/wallpapers/dandadan-season-3-1920x1080-27978.jpg" }
  ],
  "tags": ["Anime", "Dandadan"],
  "id": "27978"
}
```

For `wallpaperaccess` the response is
`{ title, description, downloadLink, image, resolution, id, pageUrl }`.
The `{category}` segment is ignored there (collections live at the site root).

### `GET /api/diagnose?provider={p}&path={path}&page={n}`

Runs the same scrape as a listing and returns what was found — item count, the
detected total pages, the upstream URL, a 3-item sample and the duration.
Never cached. Use it when a scraper stops returning results.

### Status codes

| Status | Meaning |
| :--- | :--- |
| `200` | Success (a page past the end of a listing is `200` with `[]`) |
| `400` | Bad input: missing/invalid provider, missing query, unsupported endpoint |
| `404` | The wallpaper does not exist upstream |
| `429` | Rate limit exceeded (`Retry-After` + `RateLimit-*` headers) |
| `502` | The source site answered with an error or an unexpected page |
| `504` | The source site timed out |

### Response headers

| Header | Meaning |
| :--- | :--- |
| `X-Total-Pages` | Pages in the listing (list endpoints only) |
| `X-Cache` | `HIT`, `MISS` or `BYPASS` |
| `RateLimit-Limit` / `-Remaining` / `-Reset` / `-Policy` | Rate limit status |
| `Access-Control-Allow-Origin` | `*` — the API is open to browsers |

---

## Configuration

All optional — the defaults are baked in. Change them in `wrangler.jsonc`
(`vars`) or in the dashboard under **Settings → Variables**.

| Variable | Default | Description |
| :--- | :--- | :--- |
| `CACHE_TTL` | `300` | Seconds a response/upstream page is edge-cached. `0` disables caching. |
| `UPSTREAM_TIMEOUT_MS` | `15000` | Timeout for one upstream request. |
| `RATE_LIMIT_MAX` | `100` | Requests per client IP per window. |
| `RATE_LIMIT_WINDOW_MS` | `900000` | Window length (15 minutes). |

Add `?refresh=1` (or `?nocache=1`) to any request to bypass the edge cache.

### Stricter rate limiting (optional)

By default the limiter is per-isolate best-effort: each isolate counts its own
requests, which is enough to stop a single abusive client but is not a global
quota. For a globally consistent limit, uncomment the `ratelimits` block in
`wrangler.jsonc`:

```jsonc
"ratelimits": [
  { "name": "RATE_LIMITER", "namespace_id": "1001", "simple": { "limit": 100, "period": 60 } }
]
```

The Worker picks it up automatically through `env.RATE_LIMITER` — no code change.

### Custom domain

```jsonc
"routes": [{ "pattern": "wallpapers.example.com", "custom_domain": true }]
```

The domain must be on the same Cloudflare account.

---

## Local development

```bash
npm install
npm run dev        # http://localhost:8787
npm test           # 36 tests, run inside the real Workers runtime (workerd)
npm run build:worker   # dry-run bundle, prints the upload size
```

The tests start a real `workerd` instance, intercept outbound requests with
`fetchMock` and exercise the full stack: routing, CORS, caching, rate limiting
and both scrapers against HTML fixtures modelled on the live markup.

To try it against the real websites, just run `npm run dev` and open
`http://localhost:8787/api/diagnose?provider=4kwallpapers&path=/anime`.

---

## How it works

```
request
  → cors                 (open, exposes X-Total-Pages)
  → security headers     (nosniff, DENY framing, CSP)
  → rate limit           (native binding or in-isolate fallback)
  → edge cache           (caches.default, CACHE_TTL)
  → route → provider → fetch + HTMLRewriter → JSON
```

* **`HTMLRewriter`, not cheerio.** It is built into the Workers runtime and
  parses while streaming, so a 1 MB page never lands in memory as a string and
  CPU usage stays well inside the free-plan budget.
* **Two cache layers.** The Workers cache API serves repeat API calls; upstream
  HTML is fetched with `cf.cacheTtl` so the source sites are not hit for every
  request either.
* **No browser.** `wallpaperaccess` used Puppeteer in v1, which cannot run on
  Workers. The site renders its grid server-side, so a normal `fetch` plus a
  `.collection_thumb` fallback covers it.
* **Fail loudly, not silently.** An upstream page that yields neither
  wallpapers nor pagination is reported as `502` instead of an empty `200`, so a
  broken selector is obvious. Pages past the end of a listing stay `200 []`.

## Project structure

```
.
├── src/
│   ├── index.js                 # Hono app: routes, middleware, error mapping
│   ├── config.js                # defaults + env parsing
│   ├── lib/
│   │   ├── errors.js            # ApiError → { error } + status code
│   │   ├── http.js              # fetchDocument: UA, timeout, upstream errors
│   │   ├── rewrite.js           # HTMLRewriter helpers (text, images, urls)
│   │   ├── params.js            # page/slug validation
│   │   ├── rate-limit.js        # native binding or in-isolate limiter
│   │   └── edge-cache.js        # caches.default middleware
│   └── providers/
│       ├── 4kwallpapers.js      # categories, listings, search, details
│       ├── wallpaperaccess.js   # collections + details
│       └── index.js             # registry + provider resolution
├── test/                        # vitest (workers pool) + HTML fixtures
├── legacy/                      # original Express/Vercel version
├── wrangler.jsonc               # Worker configuration
└── vitest.config.js
```

## Differences from v1

* The repository root is now the Worker. The Express app lives in `legacy/`;
  to keep Vercel alive, set the Vercel project's **Root Directory** to `legacy`.
* `wallpaperaccess` items now return **absolute** URLs plus `id` and
  `resolution`. In v1 they were relative paths and `page` was silently ignored;
  now `page > 1` answers `400` because the source site does not paginate.
* `wallpaperaccess` details return extra fields (`image`, `resolution`, `id`,
  `pageUrl`); `title` and `downloadLink` are unchanged.
* `4kwallpapers` details gained `id`; duplicate tags are de-duplicated.
* Category names are cleaned (`"Anime 1234"` → `"Anime"`). v1 stripped
  everything after the first letter `i` because of an escaped-regex bug.
* Everything else — paths, query parameters, the `X-Total-Pages` header, the
  `{ "error": ... }` shape, empty pages past the end — is unchanged.

## Notes and limitations

* The API scrapes third-party sites; those sites can change their markup at any
  time. `/api/diagnose` exists so you can spot that quickly.
* Keep caching enabled in production: it protects the source sites and makes
  responses ~20× faster.
* Workers subrequest limits apply (50 per request on the free plan — this API
  uses one upstream request, two at most when a search retries).
* Scrape responsibly and respect the terms of the sites you read data from.
