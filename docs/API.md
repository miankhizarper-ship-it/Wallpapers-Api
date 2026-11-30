# Wallpapers API — Full API Reference

**Version:** `2.1.0` · **Runtime:** Cloudflare Workers · **Format:** JSON (`application/json; charset=utf-8`)

A wallpaper API that runs as a single Cloudflare Worker. It scrapes
[4kwallpapers.com](https://4kwallpapers.com), normalises its markup into a small,
predictable JSON shape, and serves the result from the edge with caching, rate
limiting and automatic transport fallback when the source site blocks
Cloudflare-to-Cloudflare traffic.

> **Every example output in this document was produced by the actual Worker code**
> (`npm test` runs the same scenarios). Only the item lists are shortened — the
> API returns 24–34 wallpapers per page.

---

## Table of contents

1. [Quick reference](#1-quick-reference)
2. [Base URL](#2-base-url)
3. [Conventions](#3-conventions)
4. [Response headers](#4-response-headers)
5. [Errors](#5-errors)
6. [Rate limiting](#6-rate-limiting)
7. [Caching](#7-caching)
8. [Endpoints](#8-endpoints)
   - [GET /](#81-get--health-check)
   - [GET /api](#82-get-api--self-description)
   - [GET /api/providers](#83-get-apiproviders)
   - [GET /api/categories](#84-get-apicategories)
   - [GET /api/wallpapers](#85-get-apiwallpapers)
   - [GET /api/category/{slug}](#86-get-apicategoryslug)
   - [GET /api/search/{query}](#87-get-apisearchquery)
   - [GET /api/wallpaper/{category}/{slug}](#88-get-apiwallpapercategoryslug)
   - [GET /api/diagnose](#89-get-apidiagnose)
   - [GET /api/diagnose/upstream](#810-get-apidiagnoseupstream)
9. [Object reference](#9-object-reference)
10. [Provider reference](#10-provider-reference)
11. [Pagination guide](#11-pagination-guide)
12. [Integration recipes](#12-integration-recipes)
13. [Limits & troubleshooting](#13-limits--troubleshooting)
14. [Version history & migration](#14-version-history--migration)

---

## 1. Quick reference

| Method | Path | `provider` | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/` | — | Health check |
| `GET` | `/api` | — | Self-describing endpoint index |
| `GET` | `/api/providers` | — | Provider capabilities |
| `GET` | `/api/categories` | optional | All categories |
| `GET` | `/api/wallpapers` | optional | Home / recent wallpapers (paginated) |
| `GET` | `/api/category/{slug}` | optional | Wallpapers of one category (paginated) |
| `GET` | `/api/search/{query}` | optional | Search (paginated) |
| `GET` | `/api/search?q={query}` | optional | Search, query-string style |
| `GET` | `/api/wallpaper/{category}/{slug}` | optional | One wallpaper with download links |
| `GET` | `/api/diagnose` | optional | Scrape a page and report what was parsed |
| `GET` | `/api/diagnose/upstream` | optional | Probe every transport against the source site |

`HEAD` is supported on every route. All routes are `GET`-only — `POST`, `PUT`
and `DELETE` return `404` from the router.

### Provider at a glance

| Provider id | Source site | Categories | List | Search | Details |
| :--- | :--- | :---: | :---: | :---: | :---: |
| `4kwallpapers` | [4kwallpapers.com](https://4kwallpapers.com) | ✅ | ✅ | ✅ | ✅ |

Only one provider is enabled, so `?provider=4kwallpapers` is **optional**
everywhere. Passing it is harmless and keeps client code explicit. Any other
value is a `400` — see [§14](#14-version-history--migration) for why
`wallpaperaccess` was removed.

---

## 2. Base URL

There is one Worker serving every environment; use whichever URL you have:

| Environment | Base URL |
| :--- | :--- |
| Production (workers.dev) | `https://wallpapers-api.YOUR-SUBDOMAIN.workers.dev` |
| Custom domain (optional) | `https://wallpapers.example.com` |
| Local development | `http://localhost:8787` |

Examples in this document use the placeholder `$BASE`. Every path is relative to it:

```bash
BASE=https://wallpapers-api.YOUR-SUBDOMAIN.workers.dev
curl "$BASE/api/providers"
```

There is **no authentication** and no API key. The API is public and read-only.

---

## 3. Conventions

| Topic | Rule |
| :--- | :--- |
| Body format | JSON only. Responses always have `Content-Type: application/json`. |
| Character encoding | UTF-8. Non-ASCII titles are returned as-is (not escaped). |
| `provider` parameter | Optional. Defaults to `4kwallpapers`; an unknown value is a `400`. |
| `provider` casing | Case-insensitive (`4KWallpapers` works, but lowercase is canonical). |
| `page` parameter | 1-based integer. Missing, `0`, negative or non-numeric → `1`. Values above `1000` are clamped to `1000`. |
| Path parameters | URL-encoded. Slugs are validated; `..`, `/` and other unsafe characters → `400`. |
| IDs | Numeric wallpaper ids are returned as **strings** (`"27978"`), because they are scraped from URLs. |
| Unknown routes | `404` with `{ "error": ..., "hint": ... }`. |
| CORS | `Access-Control-Allow-Origin: *` — callable directly from browsers. |
| Methods | `GET` and `HEAD`. `OPTIONS` preflight answers `204`. |
| Trailing slashes | Not significant for API paths. |

### Query parameters accepted per endpoint

| Parameter | Type | Used by |
| :--- | :--- | :--- |
| `provider` | string | all `/api/*` data endpoints (optional) |
| `page` | integer ≥ 1 | `/api/wallpapers`, `/api/category/{slug}`, `/api/search*`, `/api/diagnose`, `/api/diagnose/upstream` |
| `slug` | path string | `/api/wallpapers` (optional listing path) |
| `q` | string | `/api/search` (query-string style) |
| `path` | path string | `/api/diagnose`, `/api/diagnose/upstream` |
| `refresh` | `1` | any endpoint — bypass the cache for this request |
| `nocache` | `1` | alias of `refresh` |

---

## 4. Response headers

Every response carries these:

| Header | Example | Meaning |
| :--- | :--- | :--- |
| `Content-Type` | `application/json` | Always JSON |
| `X-Total-Pages` | `78` | **List endpoints only.** Pages detected in the source pagination bar. `0` means the listing is exhausted. Absent when the source has no pagination. |
| `X-Upstream-Mode` | `direct` | How the source page was fetched: `direct`, `relay`, `allorigins` or `codetabs`. Absent on endpoints that do not scrape on the request path. |
| `X-Cache` | `HIT` / `MISS` / `BYPASS` | Whether the edge cache served it, generated it, or was bypassed (`?refresh=1`, `HEAD`, diagnostics). |
| `Cache-Control` | `public, max-age=300` | How long a client/CDN may cache the response (`CACHE_TTL`). Errors and diagnostics use `no-store`. |
| `RateLimit-Limit` | `100` | Requests allowed per window. |
| `RateLimit-Remaining` | `98` | Requests left in the current window. |
| `RateLimit-Reset` | `898` | Seconds until the window resets. |
| `RateLimit-Policy` | `100;w=900` | Limit and window size in seconds. |
| `Retry-After` | `60` | Seconds to wait — on `429` only. |
| `Access-Control-Allow-Origin` | `*` | CORS |
| `Access-Control-Expose-Headers` | `X-Total-Pages,X-Cache,X-Upstream-Mode,…` | These headers are readable from browser JS. |
| `X-Content-Type-Options` | `nosniff` | Hardening |
| `X-Frame-Options` | `DENY` | Hardening |
| `Content-Security-Policy` | `default-src 'none'; frame-ancestors 'none'` | Hardening |
| `Referrer-Policy` | `no-referrer` | Hardening |
| `Permissions-Policy` | `interest-cohort=()` | Hardening |

### Raw HTTP example

```http
GET /api/category/anime?page=2 HTTP/1.1
Host: wallpapers-api.YOUR-SUBDOMAIN.workers.dev
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Total-Pages: 78
X-Upstream-Mode: direct
X-Cache: MISS
Cache-Control: public, max-age=300
RateLimit-Limit: 100
RateLimit-Remaining: 98
RateLimit-Reset: 898
RateLimit-Policy: 100;w=900
Access-Control-Allow-Origin: *
Access-Control-Expose-Headers: X-Total-Pages,X-Cache,X-Upstream-Mode,RateLimit-Limit,RateLimit-Remaining,RateLimit-Reset,RateLimit-Policy,Retry-After
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Content-Security-Policy: default-src 'none'; frame-ancestors 'none'
Referrer-Policy: no-referrer

[ { "title": "Dandadan Wallpaper", "link": "/anime/dandadan-season-3-27978.html", "thumb": "https://4kwallpapers.com/images/walls/thumbs/27978.jpg", "id": "27978" } ]
```

---

## 5. Errors

Every error uses the same shape — a single `error` string. When the fix is
actionable, a `hint` string is added next to it.

```json
{ "error": "Invalid provider: \"nope\". Supported: 4kwallpapers", "hint": "Only the 4kwallpapers provider is enabled in this deployment." }
```

### Status codes

| Status | When | `error` example |
| :--- | :--- | :--- |
| `400` | `provider` unknown | `Invalid provider: "nope". Supported: 4kwallpapers` |
| `400` | Search query missing | `Search query is mandatory. Use /api/search/{query} or ?q={query}` |
| `400` | Unsafe path/slug | `Invalid category slug: "../secret"` |
| `404` | Wallpaper does not exist | `Upstream answered 404: https://4kwallpapers.com/nature/missing-123.html` |
| `404` | Unknown route | `Not found: GET /api/nope` + `"hint": "GET /api lists every endpoint"` |
| `429` | Rate limit exceeded | `Too many requests, please try again later.` |
| `500` | Unexpected bug | `Internal server error` (details only in Worker logs) |
| `502` | Source blocks Cloudflare | `Upstream blocked the request: https://4kwallpapers.com/ (status 403, cf-mitigated=challenge, server=cloudflare, challenge page)` + `hint` |
| `502` | Source answered with an error | `Upstream answered 500: https://4kwallpapers.com/anime/` |
| `502` | Source unreachable | `Could not reach upstream: ...` |
| `504` | Source too slow | `Upstream request timed out after 15000ms: https://4kwallpapers.com/anime/` |

### Real error bodies

**400 — unknown provider (for example the removed `wallpaperaccess`)**

```json
{ "error": "Invalid provider: \"wallpaperaccess\". Supported: 4kwallpapers", "hint": "Only the 4kwallpapers provider is enabled in this deployment." }
```

**400 — missing search query**

```json
{ "error": "Search query is mandatory. Use /api/search/{query} or ?q={query}" }
```

**400 — unsafe slug**

```json
{ "error": "Invalid category slug: \"../secret\"" }
```

**404 — unknown route**

```json
{ "error": "Not found: GET /api/nope", "hint": "GET /api lists every endpoint" }
```

**404 — wallpaper that does not exist upstream**

```json
{ "error": "Upstream answered 404: https://4kwallpapers.com/nature/missing-123.html" }
```

**429 — rate limited**

```json
{ "error": "Too many requests, please try again later." }
```

**502 — the source site blocks Cloudflare traffic**

This is the one you will actually hit in production. It means the Worker reached
the site and was refused; see [§10.2](#102-transports-and-the-403-problem).

```json
{
  "error": "Upstream blocked the request: https://4kwallpapers.com/ (status 403, cf-mitigated=challenge, server=cloudflare, challenge page)",
  "hint": "The source site blocks Cloudflare-to-Cloudflare traffic. Set UPSTREAM_FETCH_PROXY to a relay outside Cloudflare (see relay/README.md), or keep PUBLIC_PROXY_FALLBACK enabled. GET /api/diagnose/upstream shows exactly what each transport returns."
}
```

**502 — the source site answered with a server error**

```json
{ "error": "Upstream answered 500: https://4kwallpapers.com/anime/" }
```

**504 — the source site timed out**

```json
{ "error": "Upstream request timed out after 15000ms: https://4kwallpapers.com/anime/" }
```

---

## 6. Rate limiting

Default: **100 requests per IP per 15 minutes** (`RATE_LIMIT_MAX`,
`RATE_LIMIT_WINDOW_MS`).

* Every rate-limited response carries `RateLimit-Limit`, `RateLimit-Remaining`,
  `RateLimit-Reset` and `RateLimit-Policy`.
* When the budget is exhausted the status becomes `429`, `Retry-After` is added
  and the body is `{ "error": "Too many requests, please try again later." }`.
* The client IP is taken from `CF-Connecting-IP` (falling back to
  `X-Forwarded-For`).
* With the optional native `ratelimits` binding configured in `wrangler.jsonc`
  the quota is global; otherwise each isolate counts its own requests.

### Example `429`

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 60
RateLimit-Limit: 100
RateLimit-Remaining: 0
RateLimit-Reset: 60
RateLimit-Policy: 100;w=900
```

```json
{ "error": "Too many requests, please try again later." }
```

---

## 7. Caching

Two layers:

1. **API responses** — cached in the edge cache for `CACHE_TTL` seconds
   (default `300`). `X-Cache` reports `HIT`, `MISS` or `BYPASS`.
   Only `200` responses with a JSON body are stored; errors never are.
2. **Upstream HTML** — fetched with `cf.cacheTtl` so repeated scrapes of the same
   page do not hit the source site. Direct fetches only; relay/proxy responses
   are not edge-cached.

Bypass the first layer (and force a fresh scrape) with `?refresh=1` or
`?nocache=1`:

```bash
curl -i "$BASE/api/category/anime?refresh=1"
```

Diagnostics (`/api/diagnose`, `/api/diagnose/upstream`) are always `no-store`.

Set `CACHE_TTL=0` to disable caching entirely.

---

## 8. Endpoints

### 8.1. `GET /` — health check

Liveness probe. Never requires a provider.

```bash
curl "$BASE/"
```

```json
{
  "message": "4k-wallpapers API is running",
  "name": "wallpapers-api",
  "version": "2.1.0",
  "runtime": "cloudflare-workers",
  "providers": [
    "4kwallpapers"
  ],
  "docs": "/api"
}
```

| Field | Type | Notes |
| :--- | :--- | :--- |
| `message` | string | Unchanged from v1 — existing uptime checks keep working |
| `name` | string | Worker name |
| `version` | string | API version |
| `runtime` | string | Always `cloudflare-workers` |
| `providers` | string[] | Registered provider ids |
| `docs` | string | Path of the self-describing index |

---

### 8.2. `GET /api` — self description

Machine-readable index of every endpoint plus provider capabilities. Open it in
a browser right after deploying.

```bash
curl "$BASE/api"
```

```json
{
  "name": "wallpapers-api",
  "version": "2.1.0",
  "runtime": "cloudflare-workers",
  "providers": [
    {
      "id": "4kwallpapers",
      "name": "4KWallpapers",
      "homepage": "https://4kwallpapers.com",
      "supports": {
        "categories": true,
        "list": true,
        "search": true,
        "details": true
      }
    }
  ],
  "endpoints": [
    { "method": "GET", "path": "/", "description": "Health check" },
    { "method": "GET", "path": "/api/providers", "description": "Providers and what they support" },
    { "method": "GET", "path": "/api/categories?provider={p}", "description": "All categories of a provider" },
    { "method": "GET", "path": "/api/wallpapers?provider={p}&page={n}&slug={path}", "description": "Home / recent wallpapers (X-Total-Pages header)" },
    { "method": "GET", "path": "/api/category/{slug}?provider={p}&page={n}", "description": "Wallpapers of one category" },
    { "method": "GET", "path": "/api/search/{query}?provider={p}&page={n}", "description": "Search (also available as /api/search?q={query})" },
    { "method": "GET", "path": "/api/wallpaper/{category}/{slug}?provider={p}", "description": "Wallpaper details and download links" },
    { "method": "GET", "path": "/api/diagnose?provider={p}&path={path}&page={n}", "description": "Scrape a source page and report what was parsed (debugging)" },
    { "method": "GET", "path": "/api/diagnose/upstream?provider={p}&path={path}", "description": "Test every transport (direct, relay, public proxies) against the source page" }
  ],
  "notes": [
    "?provider= is optional while only one provider is enabled (defaults to 4kwallpapers).",
    "Responses are JSON; list endpoints send X-Total-Pages.",
    "X-Upstream-Mode reports how the page was fetched: direct, relay, allorigins or codetabs.",
    "Add ?refresh=1 (or ?nocache=1) to bypass the edge cache."
  ]
}
```

---

### 8.3. `GET /api/providers`

Lists providers and what each one supports.

```bash
curl "$BASE/api/providers"
```

```json
[
  {
    "id": "4kwallpapers",
    "name": "4KWallpapers",
    "homepage": "https://4kwallpapers.com",
    "supports": {
      "categories": true,
      "list": true,
      "search": true,
      "details": true
    }
  }
]
```

| Field | Type | Notes |
| :--- | :--- | :--- |
| `id` | string | Value accepted as `?provider=` |
| `name` | string | Human-readable name |
| `homepage` | string | Source site |
| `supports.categories` | boolean | `/api/categories` returns real data |
| `supports.list` | boolean | `/api/wallpapers` and `/api/category/{slug}` work |
| `supports.search` | boolean | `/api/search*` works |
| `supports.details` | boolean | `/api/wallpaper/{category}/{slug}` works |

---

### 8.4. `GET /api/categories`

All categories offered by the source site.

| Parameter | In | Required | Default | Values |
| :--- | :--- | :---: | :--- | :--- |
| `provider` | query | — | `4kwallpapers` | `4kwallpapers` |

```bash
curl "$BASE/api/categories"
```

```json
[
  { "name": "Abstract", "url": "/abstract/", "slug": "abstract" },
  { "name": "Anime", "url": "/anime/", "slug": "anime" },
  { "name": "Nature", "url": "/nature/", "slug": "nature" }
]
```

`slug` is the value to pass to `/api/category/{slug}`. Trailing digits in the
source's link text are stripped (`"Anime 1234"` → `"Anime"`).

**Errors:** `400` invalid provider · `502`/`504` source site problems.

---

### 8.5. `GET /api/wallpapers`

Home / recent wallpapers. `slug` optionally points at another listing path.

| Parameter | In | Required | Default | Values |
| :--- | :--- | :---: | :--- | :--- |
| `provider` | query | — | `4kwallpapers` | `4kwallpapers` |
| `page` | query | — | `1` | 1–1000 |
| `slug` | query | — | *(home)* | any listing path, e.g. `nature` or `nature/desert-rocks-27362` |

```bash
curl -i "$BASE/api/wallpapers?page=3"
```

```http
HTTP/1.1 200 OK
X-Total-Pages: 78
X-Upstream-Mode: direct
X-Cache: MISS
```

```json
[
  {
    "title": "Dandadan Wallpaper",
    "link": "/anime/dandadan-season-3-27978.html",
    "thumb": "https://4kwallpapers.com/images/walls/thumbs/27978.jpg",
    "id": "27978"
  },
  {
    "title": "Desert Rocks Wallpaper",
    "link": "/nature/desert-rocks-27362.html",
    "thumb": "https://4kwallpapers.com/images/walls/thumbs/27362.jpg",
    "id": "27362"
  }
]
```

Notes:

* `link` is a **site-relative** path; prefix it with `https://4kwallpapers.com`
  to open the page, or split it into `{category}` / `{slug}` for
  `/api/wallpaper/{category}/{slug}`.
* `thumb` is always an absolute URL, ready for an `<img src>`.
* `slug` accepts at most four path segments; deeper paths are a `400`.

```bash
curl "$BASE/api/wallpapers?slug=nature&page=2"   # → https://4kwallpapers.com/nature/?page=2
```

**Errors:** `400` invalid provider or unsafe slug · `502` when the page contains
neither wallpapers nor pagination (a broken selector) or the source blocks the
request · `504` timeout.

---

### 8.6. `GET /api/category/{slug}`

Same item shape as `/api/wallpapers`, restricted to one category.

| Parameter | In | Required | Default | Values |
| :--- | :--- | :---: | :--- | :--- |
| `slug` | path | ✅ | — | category slug from `/api/categories` |
| `provider` | query | — | `4kwallpapers` | `4kwallpapers` |
| `page` | query | — | `1` | 1–1000 |

```bash
curl -i "$BASE/api/category/anime?page=2"
```

```http
HTTP/1.1 200 OK
X-Total-Pages: 78
X-Upstream-Mode: direct
```

```json
[
  {
    "title": "Dandadan Wallpaper",
    "link": "/anime/dandadan-season-3-27978.html",
    "thumb": "https://4kwallpapers.com/images/walls/thumbs/27978.jpg",
    "id": "27978"
  },
  {
    "title": "Frieren Wallpaper",
    "link": "/anime/frieren-beyond-journeys-end-27104.html",
    "thumb": "https://4kwallpapers.com/images/walls/thumbs/27104.jpg",
    "id": "27104"
  }
]
```

A page past the end of the listing returns `200` with `[]` and the real
`X-Total-Pages`, never `404`.

**Errors:** `400` invalid provider or unsafe slug · `502`/`504` source site.

---

### 8.7. `GET /api/search/{query}`

Both styles are equivalent:

```
GET /api/search/{query}?provider={p}&page={n}     ← path style
GET /api/search?provider={p}&q={query}&page={n}   ← query-string style
```

| Parameter | In | Required | Notes |
| :--- | :--- | :---: | :--- |
| `query` / `q` | path or query | ✅ | Multi-word queries are hyphenated (`anime girl` → `anime-girl`) |
| `provider` | query | — | Defaults to `4kwallpapers` |
| `page` | query | — | 1–1000 |

```bash
curl -i "$BASE/api/search/anime%20girl"
curl -i "$BASE/api/search?q=naruto&page=2"
```

```http
HTTP/1.1 200 OK
X-Total-Pages: 12
X-Upstream-Mode: direct
```

```json
[
  {
    "title": "Naruto Wallpaper",
    "link": "/anime/naruto-uzumaki-24519.html",
    "thumb": "https://4kwallpapers.com/images/walls/thumbs/24519.jpg",
    "id": "24519"
  }
]
```

If the source answers the `?q=` form with an empty page, the API retries the
path form automatically — one extra subrequest, no client involvement.

**Result codes**

| Status | Body |
| :--- | :--- |
| `200` | `[ ... ]` — possibly empty if the site found nothing |
| `400` | `{ "error": "Search query is mandatory. Use /api/search/{query} or ?q={query}" }` |
| `502` | The source answered with an error or a blocked/challenge page |

---

### 8.8. `GET /api/wallpaper/{category}/{slug}`

Details and download links for one wallpaper. The `.html` suffix is optional.

| Parameter | In | Required | Notes |
| :--- | :--- | :---: | :--- |
| `category` | path | ✅ | e.g. `anime` |
| `slug` | path | ✅ | e.g. `dandadan-season-3-27978`, with or without `.html` |
| `provider` | query | — | Defaults to `4kwallpapers` |

```bash
curl "$BASE/api/wallpaper/anime/dandadan-season-3-27978"
```

```json
{
  "title": "Dandadan Season 3 Wallpaper",
  "description": "Get this Cool Dandadan background in 7680x4320 8K resolution from Anime category.",
  "downloadLinks": [
    {
      "resolution": "1920x1080",
      "url": "https://4kwallpapers.com/images/wallpapers/dandadan-season-3-1920x1080-27978.jpg"
    },
    {
      "resolution": "3840x2160",
      "url": "https://4kwallpapers.com/images/wallpapers/dandadan-season-3-3840x2160-27978.jpg"
    }
  ],
  "tags": [
    "Anime",
    "Dandadan"
  ],
  "id": "27978"
}
```

Notes:

* `title` comes from the page `<h1>`; the `og:title` is the fallback.
* `description` is the intro paragraph, whitespace-collapsed.
* `downloadLinks` are deduplicated images under `/images/wallpapers/`, each with
  the resolution parsed from the file name. Links that are not images (for
  example `/download/...`) are ignored.
* `tags` come from the tag block, deduplicated, in source order.

**Errors:** `404` wallpaper does not exist · `400` invalid provider or unsafe
slug · `502`/`504` source site.

---

### 8.9. `GET /api/diagnose`

Runs the same scrape as a listing and reports what was found. Never cached.
Use it when a scraper stops returning results.

| Parameter | In | Required | Default |
| :--- | :--- | :---: | :--- |
| `provider` | query | — | `4kwallpapers` |
| `path` | query | — | *(home)* — for example `/anime` |
| `page` | query | — | `1` |

```bash
curl "$BASE/api/diagnose?path=/anime"
```

```json
{
  "provider": "4kwallpapers",
  "sourceUrl": "https://4kwallpapers.com/anime/",
  "upstreamMode": "direct",
  "path": "anime",
  "page": 1,
  "itemCount": 2,
  "totalPages": 78,
  "sample": [
    {
      "title": "Dandadan Wallpaper",
      "link": "/anime/dandadan-season-3-27978.html",
      "thumb": "https://4kwallpapers.com/images/walls/thumbs/27978.jpg",
      "id": "27978"
    }
  ],
  "durationMs": 412
}
```

| Field | Type | Meaning |
| :--- | :--- | :--- |
| `provider` | string | Provider used |
| `sourceUrl` | string \| null | The page that was fetched |
| `upstreamMode` | string \| null | Transport that worked (`direct`, `relay`, `allorigins`, `codetabs`); `null` when nothing was scraped |
| `path` | string | Normalised listing path (`""` for home) |
| `page` | integer | Page requested |
| `itemCount` | integer | Wallpapers parsed |
| `totalPages` | integer | Pages detected in the pagination bar |
| `sample` | object[] | First three items |
| `durationMs` | integer | Wall time of the scrape |

`sourceUrl` is the fastest way to confirm the URL the Worker built. `itemCount:
0` together with a non-zero `totalPages` means the selectors no longer match the
site's markup.

---

### 8.10. `GET /api/diagnose/upstream`

Fetches the same page through **every** available transport and reports each
outcome. This is the endpoint that answers "is the source blocking us, or is my
code broken?". Never cached.

| Parameter | In | Required | Default |
| :--- | :--- | :---: | :--- |
| `provider` | query | — | `4kwallpapers` |
| `path` | query | — | *(home)* — for example `/anime` |
| `page` | query | — | `1` |

```bash
curl "$BASE/api/diagnose/upstream?path=/anime"
```

```json
{
  "provider": "4kwallpapers",
  "target": "https://4kwallpapers.com/anime/",
  "ok": true,
  "working": [
    "relay"
  ],
  "hint": null,
  "probes": [
    {
      "transport": "direct",
      "target": "https://4kwallpapers.com/anime/",
      "status": 403,
      "ok": false,
      "blocked": true,
      "cfMitigated": "challenge",
      "contentType": "text/html; charset=UTF-8",
      "snippet": "4kwallpapers.com | Just a moment... Enable JavaScript and cookies to continue",
      "ms": 30
    },
    {
      "transport": "relay",
      "target": "https://relay.example.dev/api/fetch?url=https%3A%2F%2F4kwallpapers.com%2Fanime%2F",
      "status": 200,
      "ok": true,
      "blocked": false,
      "cfMitigated": null,
      "contentType": "text/html; charset=utf-8",
      "snippet": "Anime Wallpapers - 4K Wallpapers",
      "ms": 240
    }
  ]
}
```

| Field | Type | Meaning |
| :--- | :--- | :--- |
| `target` | string | The page that was probed |
| `ok` | boolean | At least one transport returned `2xx` |
| `working` | string[] | Transport ids that returned `2xx` |
| `hint` | string \| null | What to do when nothing worked |
| `probes[].transport` | string | `direct`, `relay`, `allorigins` or `codetabs` |
| `probes[].status` | integer | HTTP status (`0` when the request failed before a response) |
| `probes[].blocked` | boolean | Status is one of `401/403/429/451/503` |
| `probes[].cfMitigated` | string \| null | Cloudflare's `cf-mitigated` header, when present |
| `probes[].error` | string | Only present when `status` is `0` (timeout, DNS, …) |
| `probes[].ms` | integer | Duration of that probe |

The probes run in parallel, so a single request covers everything.

---

## 9. Object reference

### 9.1. `Category`

```json
{ "name": "Abstract", "url": "/abstract/", "slug": "abstract" }
```

| Field | Type | Notes |
| :--- | :--- | :--- |
| `name` | string | Display name with trailing counters removed |
| `url` | string | Site-relative path, e.g. `/abstract/` |
| `slug` | string | Last path segment — pass to `/api/category/{slug}` |

### 9.2. `Wallpaper` (list item)

```json
{
  "title": "Dandadan Wallpaper",
  "link": "/anime/dandadan-season-3-27978.html",
  "thumb": "https://4kwallpapers.com/images/walls/thumbs/27978.jpg",
  "id": "27978"
}
```

| Field | Type | Notes |
| :--- | :--- | :--- |
| `title` | string | From the anchor `title` attribute, falling back to the image `alt` |
| `link` | string | Site-relative page path |
| `thumb` | string | Absolute thumbnail URL |
| `id` | string | Digits at the end of `link`, or the file name of `thumb` |

### 9.3. `WallpaperDetails`

```json
{
  "title": "Dandadan Season 3 Wallpaper",
  "description": "Get this Cool Dandadan background in 7680x4320 8K resolution from Anime category.",
  "downloadLinks": [
    { "resolution": "1920x1080", "url": "https://4kwallpapers.com/images/wallpapers/dandadan-season-3-1920x1080-27978.jpg" }
  ],
  "tags": ["Anime", "Dandadan"],
  "id": "27978"
}
```

| Field | Type | Notes |
| :--- | :--- | :--- |
| `title` | string | `<h1>` text, then `og:title` |
| `description` | string | Intro paragraph, whitespace-collapsed; `""` when absent |
| `downloadLinks` | `Resolution[]` | Deduplicated, source order |
| `downloadLinks[].resolution` | string | `1920x1080`, `3840x2160`, … |
| `downloadLinks[].url` | string | Absolute image URL |
| `tags` | string[] | Deduplicated, source order |
| `id` | string | Wallpaper id |

### 9.4. `Provider`

```json
{
  "id": "4kwallpapers",
  "name": "4KWallpapers",
  "homepage": "https://4kwallpapers.com",
  "supports": { "categories": true, "list": true, "search": true, "details": true }
}
```

### 9.5. `Diagnostic`

See [§8.9](#89-get-apidiagnose) and [§8.10](#810-get-apidiagnoseupstream) for the
field tables.

### 9.6. `Error`

```json
{ "error": "Upstream answered 500: https://4kwallpapers.com/anime/" }
```

| Field | Type | Notes |
| :--- | :--- | :--- |
| `error` | string | Human-readable message, stable enough to log |
| `hint` | string? | Present when the fix is actionable (blocked upstream, unknown route) |

---

## 10. Provider reference

### 10.1. `4kwallpapers`

| Property | Value |
| :--- | :--- |
| Homepage | `https://4kwallpapers.com` |
| Parsing | native `HTMLRewriter` (streaming, no browser) |
| Categories | ✅ from the category menu |
| Listings | ✅ `?page=N`, ~24–34 items per page |
| Search | ✅ `?q=` with a path-form retry |
| Details | ✅ resolutions + tags + description |
| Upstream cache | `cf.cacheTtl` (same as `CACHE_TTL`) |

URL mapping:

| API request | Source page |
| :--- | :--- |
| `/api/wallpapers` | `https://4kwallpapers.com/` |
| `/api/wallpapers?slug=nature&page=2` | `https://4kwallpapers.com/nature/?page=2` |
| `/api/category/anime?page=2` | `https://4kwallpapers.com/anime/?page=2` |
| `/api/search/naruto` | `https://4kwallpapers.com/?q=naruto` (retries `/search/naruto` on an empty page) |
| `/api/wallpaper/anime/dandadan-season-3-27978` | `https://4kwallpapers.com/anime/dandadan-season-3-27978.html` |

Markup the scraper relies on: `.wallpapers__item` cards, anchor `title`
attributes, `images/walls/thumbs/{id}.jpg` thumbnails, `/{category}/{slug}-{id}.html`
links, `…-{WxH}-{id}.jpg` resolution links and the `.tags` block. If the site
changes these, `/api/diagnose` reports `itemCount: 0` instead of silently
returning nothing.

### 10.2. Transports and the `403` problem

4kwallpapers.com is itself served through Cloudflare. A Cloudflare Worker
calling it is *Cloudflare-to-Cloudflare* traffic: the edge attaches a `CF-Worker`
header that cannot be removed from your code and uses a shared Worker egress IP,
so the site's bot protection answers `403` (usually with
`cf-mitigated: challenge`) before any parsing happens.

`fetchDocument` therefore treats `401`, `403`, `429`, `451` and `503` as
"blocked" and retries the same page in this order:

| Order | Transport | Configured by |
| :---: | :--- | :--- |
| 1 | `direct` — plain Worker fetch | always tried first |
| 2 | `relay` — your own endpoint outside Cloudflare | `UPSTREAM_FETCH_PROXY` |
| 3 | `allorigins` — public raw-HTML proxy | `PUBLIC_PROXY_FALLBACK=1` (default) |
| 4 | `codetabs` — public raw-HTML proxy | `PUBLIC_PROXY_FALLBACK=1` (default) |

* The template can be `https://relay.example/api/fetch?url={url}`; `{url}` is
  replaced with the URL-encoded source page. A bare base URL receives `?url=`.
* A `404` from the direct fetch is **not** retried — the wallpaper genuinely
  does not exist.
* The transport that produced the response is exposed as `X-Upstream-Mode`.
* When every transport fails, the response is `502` with a `hint` pointing at
  `UPSTREAM_FETCH_PROXY`.

Deploying the relay takes about five minutes and is the only fix that survives
the public proxies disappearing: [`relay/README.md`](../relay/README.md).

---

## 11. Pagination guide

* `page` is 1-based. Omitted or invalid → `1`. Above `1000` → clamped to `1000`.
* `X-Total-Pages` is scraped from the source pagination bar. It is the total
  number of pages, not the current page.
* A page past the end is `200 []` — useful as a natural stop condition.
* Nothing is remembered between requests: passing "the next page" is the only
  state a client needs.

```js
async function fetchAll(category) {
	const items = [];

	for (let page = 1; ; page += 1) {
		const response = await fetch(
			`${BASE}/api/category/${category}?page=${page}`,
		);

		if (!response.ok) throw new Error(`${response.status}: ${await response.text()}`);

		const batch = await response.json();
		if (batch.length === 0) break;

		items.push(...batch);

		const totalPages = Number(response.headers.get('X-Total-Pages') ?? 0);
		if (totalPages && page >= totalPages) break;
		if (page >= 1000) break;
	}

	return items;
}
```

Stop on an empty batch **or** on `X-Total-Pages`, and keep a hard cap: some
categories report stale page counts.

---

## 12. Integration recipes

### cURL

```bash
BASE=https://wallpapers-api.YOUR-SUBDOMAIN.workers.dev

# category slugs
curl -s "$BASE/api/categories" | jq -r '.[].slug'

# page 2 of anime, with the total page count
curl -s -D /tmp/h -o /tmp/b "$BASE/api/category/anime?page=2"
grep -i x-total-pages /tmp/h
jq length /tmp/b

# search
curl -s "$BASE/api/search/naruto?page=1" | jq '.[0].link'

# download links of one wallpaper
curl -s "$BASE/api/wallpaper/anime/dandadan-season-3-27978" \
  | jq -r '.downloadLinks[] | "\(.resolution)\t\(.url)"'

# is the source reachable right now?
curl -s "$BASE/api/diagnose/upstream?path=/anime" | jq '{ok, working}'
```

### JavaScript (browser or Node 18+)

```js
const BASE = 'https://wallpapers-api.YOUR-SUBDOMAIN.workers.dev';

async function listCategory(slug, page = 1) {
	const response = await fetch(
		`${BASE}/api/category/${encodeURIComponent(slug)}?page=${page}`,
	);

	if (!response.ok) {
		const { error, hint } = await response.json();
		throw new Error(hint ? `${error} ${hint}` : error);
	}

	return {
		items: await response.json(),
		totalPages: Number(response.headers.get('X-Total-Pages') ?? 0),
		upstreamMode: response.headers.get('X-Upstream-Mode'),
	};
}

const { items, totalPages } = await listCategory('anime', 2);
console.log(items.length, totalPages);
```

### Python (requests)

```python
import requests

BASE = "https://wallpapers-api.YOUR-SUBDOMAIN.workers.dev"

response = requests.get(f"{BASE}/api/category/anime", params={"page": 2}, timeout=30)
response.raise_for_status()

items = response.json()
total_pages = int(response.headers.get("X-Total-Pages", 0))
print(len(items), total_pages, response.headers.get("X-Upstream-Mode"))
```

### TypeScript types

```ts
export interface Category {
  name: string;
  url: string;
  slug: string;
}

export interface Wallpaper {
  title: string;
  link: string;
  thumb: string;
  id: string;
}

export interface Resolution {
  resolution: string;
  url: string;
}

export interface WallpaperDetails {
  title: string;
  description: string;
  downloadLinks: Resolution[];
  tags: string[];
  id: string;
}

export type ProviderId = '4kwallpapers';

export interface Provider {
  id: ProviderId;
  name: string;
  homepage: string;
  supports: { categories: boolean; list: boolean; search: boolean; details: boolean };
}

export interface ApiError {
  error: string;
  hint?: string;
}

export type UpstreamMode = 'direct' | 'relay' | 'allorigins' | 'codetabs';
```

### Showing a wallpaper in an `<img>`

`thumb` is already absolute:

```html
<img src="https://4kwallpapers.com/images/walls/thumbs/27978.jpg" alt="Dandadan Wallpaper" loading="lazy">
```

Do not hotlink the full-size files from the details endpoint in production — the
source site is not a CDN. Cache them on your own storage if you need them.

---

## 13. Limits & troubleshooting

| Limit | Value |
| :--- | :--- |
| Best page size | 24–34 wallpapers |
| Max `page` | 1000 |
| Max listing path segments | 4 |
| Rate limit | 100 requests / 15 min / IP |
| Default cache TTL | 300 s |
| Upstream timeout | 15 000 ms |

| Symptom | Fix |
| :--- | :--- |
| `502 Upstream blocked the request … cf-mitigated=challenge` | The source blocks Cloudflare. Set `UPSTREAM_FETCH_PROXY` — see [`relay/`](../relay/README.md) — or leave `PUBLIC_PROXY_FALLBACK=1`. Confirm with `/api/diagnose/upstream`. |
| `502 Upstream answered 500` | The source site is having a bad day. Retry later; check with `/api/diagnose/upstream`. |
| `504 Upstream request timed out` | Raise `UPSTREAM_TIMEOUT_MS`, or the source is slow from your colo. Retry. |
| `400 Invalid provider` | Only `4kwallpapers` exists. Drop the `provider` parameter. |
| Always empty arrays | Run `/api/diagnose?path=/…` and compare `itemCount`; `0` means the markup changed. |
| Stale data | `?refresh=1`, or lower `CACHE_TTL`. |
| `429` too easily | Raise `RATE_LIMIT_MAX`, or configure the native `ratelimits` binding. |
| Headers missing in the browser | Read them from `Access-Control-Expose-Headers` — `X-Total-Pages` and `X-Upstream-Mode` are exposed. |

---

## 14. Version history & migration

### 2.1.0 — single provider + transport fallback

* **`wallpaperaccess` removed.** Its `?provider=wallpaperaccess` requests now
  answer `400 Invalid provider`. Reasons: it needed Puppeteer for several page
  types (impossible on Workers) and its Cloudflare-protected HTML is not
  reachable from a Worker. `test/wallpaperaccess.test.js` and every doc mention
  are gone.
* `?provider=` became **optional** (defaults to `4kwallpapers`).
* New: `X-Upstream-Mode` header, `GET /api/diagnose/upstream`, `relay/`.
* New env vars: `UPSTREAM_FETCH_PROXY`, `PUBLIC_PROXY_FALLBACK`.
* Errors may now carry `hint`.

### 2.0.0 — Workers rewrite

* Express + Puppeteer → one Worker + `HTMLRewriter`.
* Same public surface as v1: paths, `X-Total-Pages`, `{ "error": ... }`, empty
  pages past the end.
* `4kwallpapers` details gained `id`; duplicate tags de-duplicated.
* Category names are cleaned (`"Anime 1234"` → `"Anime"`); v1 stripped
  everything after the first letter `i` because of an escaped-regex bug.

### Client checklist when upgrading to 2.1.0

1. Delete any `provider=wallpaperaccess` call — it now returns `400`.
2. `provider=4kwallpapers` may be kept or dropped.
3. Log `X-Upstream-Mode` if you want visibility into relay usage.
4. Treat `502` bodies as `{ error, hint? }` and surface `hint` in admin tooling.
