# Wallpapers API — Cloudflare Workers edition

A wallpaper scraping API that runs as a **single Cloudflare Worker**, backed by
[4kwallpapers.com](https://4kwallpapers.com).

It is a rewrite of the original Express + Puppeteer API:

| | v1 (Express) | v2 (this repo) |
| :--- | :--- | :--- |
| Runtime | Node.js / Vercel function | Cloudflare Workers (workerd) |
| HTML parsing | axios + cheerio | native `HTMLRewriter` (streaming) |
| Providers | `4kwallpapers` + `wallpaperaccess` (Puppeteer) | `4kwallpapers` only |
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
| **[`relay/README.md`](relay/README.md)** | How to fix `403 Upstream blocked the request` with a relay outside Cloudflare (Vercel or PHP). |

Quick sanity check of a fresh deployment:

```bash
curl "$BASE/api"                                  # endpoint index
curl "$BASE/api/diagnose?path=/anime"             # scraper health
curl "$BASE/api/diagnose/upstream?path=/anime"    # can we reach the site at all?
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

curl "$BASE/"                                      # health check
curl "$BASE/api/providers"                         # provider capabilities
curl "$BASE/api/category/anime?page=2"             # a listing
curl -i "$BASE/api/wallpapers" | grep -i x-total-pages
```

`/api/diagnose` scrapes a page and reports what was parsed, which is the fastest
way to confirm the source site still matches the selectors:

```bash
curl "$BASE/api/diagnose?path=/anime"
# { "provider":"4kwallpapers", "sourceUrl":"https://4kwallpapers.com/anime/",
#   "upstreamMode":"direct", "itemCount":24, "totalPages":79, "sample":[...] }
```

---

## When the API answers 403 / 502

`4kwallpapers.com` is served through Cloudflare. Every subrequest a Worker makes
to another Cloudflare-fronted zone carries a `CF-Worker` header — added by the
edge, **not removable from your code** — and uses a shared Worker egress IP.
Sites with bot protection answer `403` before your scraper runs:

```json
{
  "error": "Upstream blocked the request: https://4kwallpapers.com/ (status 403, cf-mitigated=challenge, server=cloudflare, challenge page)",
  "hint": "The source site blocks Cloudflare-to-Cloudflare traffic. Set UPSTREAM_FETCH_PROXY to a relay outside Cloudflare (see relay/README.md), or keep PUBLIC_PROXY_FALLBACK enabled. GET /api/diagnose/upstream shows exactly what each transport returns."
}
```

Because of that the Worker never gives up after a `403`/`429`/`451`/`503`: it
retries the same page through other transports, in this order —

1. **`UPSTREAM_FETCH_PROXY`** — your own relay (`relay/`, 5-minute Vercel deploy
   or a single PHP file). This is the only production-grade fix.
2. **Public raw-HTML proxies** (`api.allorigins.win`, `api.codetabs.com`) when
   `PUBLIC_PROXY_FALLBACK` is on. Zero setup, but rate-limited stopgaps.

`X-Upstream-Mode` tells you which transport served the response (`direct`,
`relay`, `allorigins`, `codetabs`), and `/api/diagnose/upstream` tries all of
them at once:

```bash
curl "$BASE/api/diagnose/upstream?path=/anime" | jq '.working, .probes[] | {transport, status, cfMitigated, ok}'
```

If `direct` is `403` but `relay` is `200`, set the variable and redeploy:

```jsonc
"UPSTREAM_FETCH_PROXY": "https://your-relay.vercel.app/api/fetch?url={url}"
```

Full walkthrough: [`relay/README.md`](relay/README.md).

---

## Endpoints

`?provider=4kwallpapers` is accepted but **optional** — it is the only
provider, so omitting it is the normal case. All responses are
`application/json`; errors are `{ "error": "message" }` plus a `hint` when the
fix is actionable.

### `GET /` — health check

```json
{ "message": "4k-wallpapers API is running", "version": "2.1.0", "runtime": "cloudflare-workers", "providers": ["4kwallpapers"], "docs": "/api" }
```

The `message` field is unchanged from v1, so existing uptime checks keep working.

### `GET /api` — self-describing index

Lists every endpoint and the provider capabilities. Handy to open in a browser
right after deploying.

### `GET /api/providers`

```json
[
  { "id": "4kwallpapers", "name": "4KWallpapers", "homepage": "https://4kwallpapers.com",
    "supports": { "categories": true, "list": true, "search": true, "details": true } }
]
```

### `GET /api/categories?provider={p}`

```json
[{ "name": "Abstract", "url": "/abstract/", "slug": "abstract" }]
```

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

Same shape as above. Example: `/api/category/anime?page=4`.

### `GET /api/search/{query}?provider={p}&page={n}`

Also available in query style: `/api/search?q=naruto`.

* Multi-word queries are hyphenated (`anime girl` → `anime-girl`).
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

### `GET /api/diagnose?provider={p}&path={path}&page={n}`

Runs the same scrape as a listing and returns what was found — item count, the
detected total pages, the upstream URL, the transport used, a 3-item sample and
the duration. Never cached. Use it when a scraper stops returning results.

### `GET /api/diagnose/upstream?provider={p}&path={path}`

Fetches the same page through the direct Worker fetch, your relay and the public
proxies, and reports status, block detection and duration for each. Never
cached.

```json
{
  "target": "https://4kwallpapers.com/anime/",
  "ok": true,
  "working": ["relay"],
  "hint": null,
  "probes": [
    { "transport": "direct", "url": "https://4kwallpapers.com/anime/", "ok": false, "status": 403,
      "blocked": true, "cfMitigated": "challenge", "server": "cloudflare", "challengePage": true },
    { "transport": "relay", "url": "https://relay.example.dev/fetch?url=...", "ok": true, "status": 200 }
  ]
}
```

### Status codes

| Status | Meaning |
| :--- | :--- |
| `200` | Success (a page past the end of a listing is `200` with `[]`) |
| `400` | Bad input: invalid provider, missing query, invalid slug/page |
| `404` | The wallpaper does not exist upstream |
| `429` | Rate limit exceeded (`Retry-After` + `RateLimit-*` headers) |
| `502` | The source site is blocked, answered with an error, or returned an unexpected page |
| `504` | The source site timed out |

### Response headers

| Header | Meaning |
| :--- | :--- |
| `X-Total-Pages` | Pages in the listing (list endpoints only) |
| `X-Upstream-Mode` | How the upstream page was fetched: `direct`, `relay`, `allorigins`, `codetabs` |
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
| `UPSTREAM_TIMEOUT_MS` | `15000` | Timeout for one upstream (or relay) request. |
| `RATE_LIMIT_MAX` | `100` | Requests per client IP per window. |
| `RATE_LIMIT_WINDOW_MS` | `900000` | Window length (15 minutes). |
| `UPSTREAM_FETCH_PROXY` | *(unset)* | Relay URL template used when the source blocks Cloudflare. Either `https://relay.example/api/fetch?url={url}` or a bare base that receives `?url=`. See [`relay/`](relay/README.md). |
| `PUBLIC_PROXY_FALLBACK` | `1` | Retry blocked pages through public proxies. Set `0` to disable. |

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
npm run dev            # http://localhost:8787
npm test               # 32 tests, run inside the real Workers runtime (workerd)
npm run build:worker   # dry-run bundle, prints the upload size
```

The tests start a real `workerd` instance, intercept outbound requests with
`fetchMock` and exercise the full stack: routing, CORS, caching, rate limiting,
the scraper against HTML fixtures modelled on the live markup, and the
403 → relay / public-proxy fallback chain.

To try it against the real website, just run `npm run dev` and open
`http://localhost:8787/api/diagnose?path=/anime`.

---

## How it works

```
request
  → cors                 (open, exposes X-Total-Pages, X-Upstream-Mode)
  → security headers     (nosniff, DENY framing, CSP)
  → rate limit           (native binding or in-isolate fallback)
  → edge cache           (caches.default, CACHE_TTL)
  → route → provider → fetch (+ relay fallback) → HTMLRewriter → JSON
```

* **`HTMLRewriter`, not cheerio.** It is built into the Workers runtime and
  parses while streaming, so a 1 MB page never lands in memory as a string and
  CPU usage stays well inside the free-plan budget.
* **Two cache layers.** The Workers cache API serves repeat API calls; upstream
  HTML is fetched with `cf.cacheTtl` so the source site is not hit for every
  request either.
* **No browser.** Puppeteer cannot run on Workers, and the site renders its grid
  server-side — a normal `fetch` plus `HTMLRewriter` is enough.
* **Transport fallback.** `src/lib/upstream.js` recognises a blocked response
  (`401/403/429/451/503`, `cf-mitigated`, challenge pages) and builds the relay
  and public-proxy candidates; `src/lib/http.js` walks them in order.
* **Fail loudly, not silently.** An upstream page that yields neither wallpapers
  nor pagination is reported as `502` instead of an empty `200`, so a broken
  selector is obvious. Pages past the end of a listing stay `200 []`.

## Project structure

```
.
├── src/
│   ├── index.js                 # Hono app: routes, middleware, error mapping
│   ├── config.js                # defaults + env parsing
│   ├── lib/
│   │   ├── errors.js            # ApiError → { error, hint } + status code
│   │   ├── http.js              # fetchDocument (UA, timeout, relay fallback), probeUpstream
│   │   ├── upstream.js          # block detection + proxy candidate list
│   │   ├── rewrite.js           # HTMLRewriter helpers (text, images, urls)
│   │   ├── params.js            # page/slug validation
│   │   ├── rate-limit.js        # native binding or in-isolate limiter
│   │   └── edge-cache.js        # caches.default middleware
│   └── providers/
│       ├── 4kwallpapers.js      # categories, listings, search, details
│       └── index.js             # registry (single provider) + resolution
├── relay/                       # optional non-Cloudflare relay (Vercel + PHP)
├── test/                        # vitest (workers pool) + HTML fixtures
├── legacy/                      # original Express/Vercel version
├── docs/                        # API.md + openapi.yaml
├── wrangler.jsonc               # Worker configuration
└── vitest.config.js
```

## Differences from v1

* The repository root is now the Worker. The Express app lives in `legacy/`;
  to keep Vercel alive, set the Vercel project's **Root Directory** to `legacy`.
* **`wallpaperaccess` was removed in 2.1.0.** It needed Puppeteer for several
  pages and its Cloudflare-protected HTML is not reachable from Workers, so
  `?provider=wallpaperaccess` now answers `400`. Only `4kwallpapers` remains.
* `4kwallpapers` details gained `id`; duplicate tags are de-duplicated.
* Category names are cleaned (`"Anime 1234"` → `"Anime"`). v1 stripped
  everything after the first letter `i` because of an escaped-regex bug.
* Errors may carry a `hint`; `X-Upstream-Mode` reports the transport.
* Everything else — paths, `X-Total-Pages`, the `{ "error": ... }` shape, empty
  pages past the end — is unchanged.

## Notes and limitations

* The API scrapes a third-party site; it can change its markup at any time.
  `/api/diagnose` exists so you can spot that quickly.
* Keep caching enabled in production: it protects the source site and makes
  responses ~20× faster.
* Workers subrequest limits apply (50 per request on the free plan — this API
  uses one upstream request, two at most when a search retries, plus fallbacks).
* Scrape responsibly and respect the terms of the site you read data from.
