# Wallpapers API — Full API Reference

**Version:** `2.0.0` · **Runtime:** Cloudflare Workers · **Format:** JSON (`application/json; charset=utf-8`)

A multi-provider wallpaper API. It scrapes two public wallpaper sites, normalises
their markup into a small, predictable JSON shape, and serves the result from the
edge with caching and rate limiting.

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
9. [Object reference](#9-object-reference)
10. [Provider reference](#10-provider-reference)
11. [Pagination guide](#11-pagination-guide)
12. [Integration recipes](#12-integration-recipes)
13. [Limits & troubleshooting](#13-limits--troubleshooting)
14. [Migrating from v1](#14-migrating-from-v1)

---

## 1. Quick reference

| Method | Path | Provider | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/` | — | Health check |
| `GET` | `/api` | — | Self-describing endpoint index |
| `GET` | `/api/providers` | — | Providers and their capabilities |
| `GET` | `/api/categories` | required | All categories of a provider |
| `GET` | `/api/wallpapers` | required | Home / recent wallpapers (paginated) |
| `GET` | `/api/category/{slug}` | required | Wallpapers of one category (paginated) |
| `GET` | `/api/search/{query}` | required | Search (paginated) |
| `GET` | `/api/search?q={query}` | required | Search, query-string style |
| `GET` | `/api/wallpaper/{category}/{slug}` | required | One wallpaper with download links |
| `GET` | `/api/diagnose` | required | Scrape a page and report what was parsed |

`HEAD` is supported on every route. All routes are `GET`-only — `POST`, `PUT`,
`DELETE` return `404` from the router.

### Providers at a glance

| Provider id | Source site | Categories | List | Search | Details |
| :--- | :--- | :---: | :---: | :---: | :---: |
| `4kwallpapers` | [4kwallpapers.com](https://4kwallpapers.com) | ✅ | ✅ | ✅ | ✅ |
| `wallpaperaccess` | [wallpaperaccess.com](https://wallpaperaccess.com) | — (returns `[]`) | ✅ | ❌ `400` | ✅ |

---

## 2. Base URL

There is one Worker serving both "environments"; use whichever URL you have:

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
| `provider` parameter | **Mandatory** on `/api/categories`, `/api/wallpapers`, `/api/category/{slug}`, `/api/search*`, `/api/wallpaper/*` and `/api/diagnose`. Missing → `400`. |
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
| `provider` | string | all `/api/*` data endpoints |
| `page` | integer ≥ 1 | `/api/wallpapers`, `/api/category/{slug}`, `/api/search*`, `/api/diagnose` |
| `slug` | path string | `/api/wallpapers` (optional listing path) |
| `q` | string | `/api/search` (query-string style) |
| `path` | path string | `/api/diagnose` only |
| `refresh` | `1` | any endpoint — bypass the cache for this request |
| `nocache` | `1` | alias of `refresh` |

---

## 4. Response headers

Every response carries these:

| Header | Example | Meaning |
| :--- | :--- | :--- |
| `Content-Type` | `application/json` | Always JSON |
| `X-Total-Pages` | `78` | **List endpoints only.** Pages detected in the source pagination bar. `0` means the listing is exhausted. Absent when the source has no pagination. |
| `X-Cache` | `HIT` / `MISS` / `BYPASS` | Whether the edge cache served it, generated it, or was bypassed (`?refresh=1`, `HEAD`, non-cacheable route). |
| `Cache-Control` | `public, max-age=300` | How long a client/CDN may cache the response (`CACHE_TTL`). Errors and diagnostics use `no-store`. |
| `RateLimit-Limit` | `100` | Requests allowed per window. |
| `RateLimit-Remaining` | `98` | Requests left in the current window. |
| `RateLimit-Reset` | `898` | Seconds until the window resets. |
| `RateLimit-Policy` | `100;w=900` | Limit and window size in seconds. |
| `Retry-After` | `60` | Seconds to wait — on `429` only. |
| `Access-Control-Allow-Origin` | `*` | CORS |
| `Access-Control-Expose-Headers` | `X-Total-Pages,X-Cache,RateLimit-…` | These headers are readable from browser JS. |
| `X-Content-Type-Options` | `nosniff` | Hardening |
| `X-Frame-Options` | `DENY` | Hardening |
| `Content-Security-Policy` | `default-src 'none'; frame-ancestors 'none'` | Hardening |
| `Referrer-Policy` | `no-referrer` | Hardening |
| `Permissions-Policy` | `interest-cohort=()` | Hardening |

### Raw HTTP example

```http
GET /api/category/anime?provider=4kwallpapers&page=2 HTTP/1.1
Host: wallpapers-api.YOUR-SUBDOMAIN.workers.dev
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Total-Pages: 79
X-Cache: MISS
Cache-Control: public, max-age=300
RateLimit-Limit: 100
RateLimit-Remaining: 98
RateLimit-Reset: 898
RateLimit-Policy: 100;w=900
Access-Control-Allow-Origin: *
Access-Control-Expose-Headers: X-Total-Pages,X-Cache,RateLimit-Limit,RateLimit-Remaining,RateLimit-Reset,RateLimit-Policy,Retry-After
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Content-Security-Policy: default-src 'none'; frame-ancestors 'none'
Referrer-Policy: no-referrer

[ { "title": "Dandadan Wallpaper", "link": "/anime/dandadan-season-3-27978.html", "thumb": "https://4kwallpapers.com/images/walls/thumbs/27978.jpg", "id": "27978" } ]
```

---

## 5. Errors

Every error uses the same shape — a single `error` string. Router-level `404`s
also carry a `hint`.

```json
{ "error": "Provider is mandatory. Use ?provider=4kwallpapers or ?provider=wallpaperaccess" }
```

### Status codes

| Status | When | `error` example |
| :--- | :--- | :--- |
| `400` | `provider` missing | `Provider is mandatory. Use ?provider=4kwallpapers or ?provider=wallpaperaccess` |
| `400` | `provider` unknown | `Invalid provider: "nope". Supported: 4kwallpapers, wallpaperaccess` |
| `400` | Search query missing | `Search query is mandatory. Use /api/search/{query} or ?q={query}` |
| `400` | Provider has no search | `Search is not supported by this provider` |
| `400` | Provider has no pagination | `Page navigation is not supported by the wallpaperaccess provider` |
| `400` | Unsafe path/slug | `Invalid category slug: "../secret"` |
| `404` | Wallpaper does not exist | `Wallpaper not found: /nature/missing-123.html` |
| `404` | Unknown route | `Not found: GET /api/nope` + `"hint": "GET /api lists every endpoint"` |
| `429` | Rate limit exceeded | `Too many requests, please try again later.` |
| `500` | Unexpected bug | `Internal server error` (details only in Worker logs) |
| `502` | Source site error / unexpected page | `Upstream answered 500: https://4kwallpapers.com/anime/` |
| `504` | Source site too slow | `Upstream request timed out after 15000ms: https://4kwallpapers.com/anime/` |

### Real error bodies

**400 — missing provider**

```json
{ "error": "Provider is mandatory. Use ?provider=4kwallpapers or ?provider=wallpaperaccess" }
```

**400 — unknown provider**

```json
{ "error": "Invalid provider: \"nope\". Supported: 4kwallpapers, wallpaperaccess" }
```

**400 — missing search query**

```json
{ "error": "Search query is mandatory. Use /api/search/{query} or ?q={query}" }
```

**400 — wallpaperaccess has no search**

```json
{ "error": "Search is not supported by this provider" }
```

**400 — path traversal attempt**

```json
{ "error": "Invalid category slug: \"../secret\"" }
```

**404 — wallpaper not found upstream**

```json
{ "error": "Wallpaper not found: /nature/missing-123.html" }
```

**404 — unknown route (note the extra hint)**

```json
{ "error": "Not found: GET /api/nope", "hint": "GET /api lists every endpoint" }
```

**502 — the source site failed**

```json
{ "error": "Upstream answered 500: https://4kwallpapers.com/anime/" }
```

**504 — the source site was too slow**

```json
{ "error": "Upstream request timed out after 15000ms: https://4kwallpapers.com/anime/" }
```

> **Note:** a page *past the end* of a listing is **not** an error — it returns
> `200` with `[]` and `X-Total-Pages: 0`. See [Pagination](#11-pagination-guide).

---

## 6. Rate limiting

* Default: **100 requests per IP per 15 minutes** (`RATE_LIMIT_MAX` /
  `RATE_LIMIT_WINDOW_MS`).
* The client IP is taken from `CF-Connecting-IP`.
* Every response includes `RateLimit-Limit`, `RateLimit-Remaining`,
  `RateLimit-Reset` and `RateLimit-Policy`.
* Exceeding the budget returns `429` with `Retry-After`.

### Example `429`

```http
HTTP/1.1 429 Too Many Requests
RateLimit-Limit: 100
RateLimit-Remaining: 0
RateLimit-Reset: 412
RateLimit-Policy: 100;w=900
Retry-After: 412

{ "error": "Too many requests, please try again later." }
```

The example above was produced with `RATE_LIMIT_MAX=1` to make it reachable:

```json
{
  "status": 429,
  "headers": {
    "ratelimit-limit": "1",
    "ratelimit-remaining": "0",
    "ratelimit-reset": "60",
    "ratelimit-policy": "1;w=60",
    "retry-after": "60"
  },
  "body": { "error": "Too many requests, please try again later." }
}
```

> **Deployment note:** by default the limiter is per-isolate best-effort. For a
> globally consistent quota, enable the optional `RATE_LIMITER` binding in
> `wrangler.jsonc` (see README) — no API change.

---

## 7. Caching

Two independent layers:

1. **Edge cache (API responses).** Successful `GET` JSON responses are stored in
   Cloudflare's cache for `CACHE_TTL` seconds (default **300**). Key: the full
   request URL, including query string.
2. **Upstream cache (scraped HTML).** The HTML fetch also uses
   `cf.cacheTtl = CACHE_TTL`, so repeated API calls do not hammer the source
   sites.

| Behaviour | How |
| :--- | :--- |
| Cache hit | `X-Cache: HIT`, response served in a few ms |
| Cold request | `X-Cache: MISS`, scraped from the source site |
| Bypass | `?refresh=1` or `?nocache=1` → `X-Cache: BYPASS` |
| Never cached | `/api/diagnose` (`Cache-Control: no-store`), all non-`200`s, all `HEAD`s |
| Disable entirely | Set `CACHE_TTL = 0` |

```bash
curl -s -o /dev/null -D- "$BASE/api/providers" | grep -i x-cache   # MISS
curl -s -o /dev/null -D- "$BASE/api/providers" | grep -i x-cache   # HIT
curl -s -o /dev/null -D- "$BASE/api/providers?refresh=1" | grep -i x-cache  # BYPASS
```

Clients may cache list responses for `max-age` (300 s) safely; use the
`X-Total-Pages` value from the same response.

---

## 8. Endpoints

### 8.1. `GET /` — health check

Liveness probe. Never requires a provider.

**Request**

```bash
curl "$BASE/"
```

**Response `200`** — real output:

```json
{
  "message": "4k-wallpapers API is running",
  "name": "wallpapers-api",
  "version": "2.0.0",
  "runtime": "cloudflare-workers",
  "providers": [
    "4kwallpapers",
    "wallpaperaccess"
  ],
  "docs": "/api"
}
```

| Field | Type | Description |
| :--- | :--- | :--- |
| `message` | string | Constant string, unchanged since v1 (safe for uptime monitors) |
| `name` | string | Worker name |
| `version` | string | API version |
| `runtime` | string | Always `cloudflare-workers` |
| `providers` | string[] | Registered provider ids |
| `docs` | string | Path to the endpoint index |

---

### 8.2. `GET /api` — self description

Machine-readable index of every endpoint plus provider capabilities. Open it in
a browser after deploying to confirm everything is wired up.

**Request**

```bash
curl "$BASE/api"
```

**Response `200`** (abridged — `endpoints` has 8 entries, shown fully here)

```json
{
  "name": "wallpapers-api",
  "version": "2.0.0",
  "runtime": "cloudflare-workers",
  "providers": [
    { "id": "4kwallpapers", "name": "4KWallpapers", "homepage": "https://4kwallpapers.com",
      "supports": { "categories": true, "list": true, "search": true, "details": true } },
    { "id": "wallpaperaccess", "name": "WallpaperAccess", "homepage": "https://wallpaperaccess.com",
      "supports": { "categories": false, "list": true, "search": false, "details": true } }
  ],
  "endpoints": [
    { "method": "GET", "path": "/", "description": "Health check" },
    { "method": "GET", "path": "/api/providers", "description": "Providers and what they support" },
    { "method": "GET", "path": "/api/categories?provider={p}", "description": "All categories of a provider" },
    { "method": "GET", "path": "/api/wallpapers?provider={p}&page={n}&slug={path}", "description": "Home / recent wallpapers (X-Total-Pages header)" },
    { "method": "GET", "path": "/api/category/{slug}?provider={p}&page={n}", "description": "Wallpapers of one category" },
    { "method": "GET", "path": "/api/search/{query}?provider={p}&page={n}", "description": "Search (also available as /api/search?q={query})" },
    { "method": "GET", "path": "/api/wallpaper/{category}/{slug}?provider={p}", "description": "Wallpaper details and download links" },
    { "method": "GET", "path": "/api/diagnose?provider={p}&path={path}&page={n}", "description": "Scrape a source page and report what was parsed (debugging)" }
  ],
  "notes": [
    "Every endpoint except / and /api requires ?provider=.",
    "Responses are JSON; list endpoints send X-Total-Pages.",
    "Add ?refresh=1 (or ?nocache=1) to bypass the edge cache."
  ]
}
```

---

### 8.3. `GET /api/providers`

Lists providers and what each one supports. Use it to build the `provider`
selector in a UI instead of hard-coding the list.

**Parameters** — none.

**Request**

```bash
curl "$BASE/api/providers"
```

**Response `200`** — real output:

```json
[
  {
    "id": "4kwallpapers",
    "name": "4KWallpapers",
    "homepage": "https://4kwallpapers.com",
    "supports": { "categories": true, "list": true, "search": true, "details": true }
  },
  {
    "id": "wallpaperaccess",
    "name": "WallpaperAccess",
    "homepage": "https://wallpaperaccess.com",
    "supports": { "categories": false, "list": true, "search": false, "details": true }
  }
]
```

| Field | Type | Description |
| :--- | :--- | :--- |
| `id` | string | Value to pass as `?provider=` |
| `name` | string | Display name |
| `homepage` | string | Source site |
| `supports.categories` | boolean | `GET /api/categories` returns data |
| `supports.list` | boolean | `GET /api/wallpapers`, `/api/category/{slug}` work |
| `supports.search` | boolean | `GET /api/search*` works |
| `supports.details` | boolean | `GET /api/wallpaper/...` works |

---

### 8.4. `GET /api/categories`

All categories offered by a provider.

**Parameters**

| Name | In | Required | Default | Description |
| :--- | :--- | :---: | :--- | :--- |
| `provider` | query | ✅ | — | `4kwallpapers` \| `wallpaperaccess` |

**Request**

```bash
curl "$BASE/api/categories?provider=4kwallpapers"
```

**Response `200`** — real output:

```json
[
  { "name": "Abstract", "url": "/abstract/", "slug": "abstract" },
  { "name": "Anime", "url": "/anime/", "slug": "anime" },
  { "name": "Black", "url": "/black-dark/", "slug": "black-dark" }
]
```

(The live site exposes ~30 categories; three are shown here.)

| Field | Type | Description |
| :--- | :--- | :--- |
| `name` | string | Display name, with any count suffix stripped (`"Anime 1234"` → `"Anime"`) |
| `url` | string | Path on the source site |
| `slug` | string | Value to use as `/api/category/{slug}` |

`wallpaperaccess` has no stable category feed, so it returns an empty array:

```json
[]
```

Any top-level wallpaperaccess slug still works with `/api/category/{slug}` — see
[§10.2](#102-wallpaperaccess).

**Errors:** `400` missing/invalid provider · `502`/`504` source site problems.

---

### 8.5. `GET /api/wallpapers`

Home / recent wallpapers, or any listing path passed via `slug`.

**Parameters**

| Name | In | Required | Default | Description |
| :--- | :--- | :---: | :--- | :--- |
| `provider` | query | ✅ | — | |
| `page` | query | — | `1` | Page number (1–1000) |
| `slug` | query | — | — | Optional listing path, e.g. `nature` or `most-popular-4k-wallpapers` |

**Request**

```bash
curl -i "$BASE/api/wallpapers?provider=4kwallpapers&page=3"
```

**Response headers**

```http
X-Total-Pages: 78
X-Cache: MISS
Cache-Control: public, max-age=300
```

**Response `200`** — real output (shortened; a page holds 24–34 items):

```json
[
  {
    "title": "Dandadan Wallpaper",
    "link": "/anime/dandadan-season-3-27978.html",
    "thumb": "https://4kwallpapers.com/images/walls/thumbs/27978.jpg",
    "id": "27978"
  },
  {
    "title": "Asta Wallpaper",
    "link": "/anime/asta-red-aesthetic-28014.html",
    "thumb": "https://4kwallpapers.com/images/walls/thumbs/28014.jpg",
    "id": "28014"
  }
]
```

With another listing path:

```bash
curl "$BASE/api/wallpapers?provider=4kwallpapers&slug=nature&page=2"   # → /nature/?page=2
```

`wallpaperaccess` example (absolute URLs, extra `resolution` field):

```bash
curl "$BASE/api/wallpapers?provider=wallpaperaccess&slug=anime"
```

```json
[
  {
    "title": "1920x1338 Anime HD Wallpaper and Background Image",
    "link": "https://wallpaperaccess.com/download/anime-435",
    "thumb": "https://wallpaperaccess.com/full/435.jpg",
    "id": "435",
    "resolution": "1920x1338"
  },
  {
    "title": "4105x3268 Anime HD Wallpaper and Background Image",
    "link": "https://wallpaperaccess.com/download/anime-44724",
    "thumb": "https://wallpaperaccess.com/full/44724.jpg",
    "id": "44724",
    "resolution": "4105x3268"
  }
]
```

(A collection page holds ~54 wallpapers; two are shown. Note there is **no**
`X-Total-Pages` header for this provider — see [§9.2](#92-wallpaper--wallpaperaccess).)

**Errors:** `400` missing/invalid provider · `400` `page > 1` on
`wallpaperaccess` · `502` when the scraped page contains neither wallpapers nor
pagination (a sign the source markup changed) · `504` timeout.

---

### 8.6. `GET /api/category/{slug}`

All wallpapers in one category.

**Parameters**

| Name | In | Required | Default | Description |
| :--- | :--- | :---: | :--- | :--- |
| `slug` | path | ✅ | — | Category slug from `/api/categories` (e.g. `anime`) |
| `provider` | query | ✅ | — | |
| `page` | query | — | `1` | Page number |

**Request**

```bash
curl -i "$BASE/api/category/anime?provider=4kwallpapers&page=2"
```

**Response `200`** — real output:

```json
[
  {
    "title": "Dandadan Wallpaper",
    "link": "/anime/dandadan-season-3-27978.html",
    "thumb": "https://4kwallpapers.com/images/walls/thumbs/27978.jpg",
    "id": "27978"
  },
  {
    "title": "Asta Wallpaper",
    "link": "/anime/asta-red-aesthetic-28014.html",
    "thumb": "https://4kwallpapers.com/images/walls/thumbs/28014.jpg",
    "id": "28014"
  }
]
```

`X-Total-Pages: 78` for `/anime` (the value grows as the site adds wallpapers).

**Page past the end** — real output:

```http
HTTP/1.1 200 OK
X-Total-Pages: 0
```

```json
[]
```

For `wallpaperaccess`, the slug is a top-level collection:

```bash
curl "$BASE/api/category/anime?provider=wallpaperaccess"
```

```json
[
  {
    "title": "1920x1338 Anime HD Wallpaper and Background Image",
    "link": "https://wallpaperaccess.com/download/anime-435",
    "thumb": "https://wallpaperaccess.com/full/435.jpg",
    "id": "435",
    "resolution": "1920x1338"
  }
]
```

**Errors:** `400` missing/invalid provider · `400` unsafe slug · `502`/`504` source site.

---

### 8.7. `GET /api/search/{query}`

Search a provider that supports it (`4kwallpapers` only).

Two equivalent forms:

```http
GET /api/search/{query}?provider={p}&page={n}     ← path style
GET /api/search?provider={p}&q={query}&page={n}   ← query-string style
```

**Parameters**

| Name | In | Required | Default | Description |
| :--- | :--- | :---: | :--- | :--- |
| `query` / `q` | path / query | ✅ | — | Search term. Spaces are allowed (`anime%20girl`). |
| `provider` | query | ✅ | — | |
| `page` | query | — | `1` | Page number |

Multi-word queries are hyphenated the way the source site expects:
`anime girl` → `anime-girl`.

**Requests**

```bash
curl -i "$BASE/api/search/anime%20girl?provider=4kwallpapers"
curl -i "$BASE/api/search?provider=4kwallpapers&q=naruto&page=2"
```

**Response `200`** — real output:

```http
X-Total-Pages: 78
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
    "title": "Asta Wallpaper",
    "link": "/anime/asta-red-aesthetic-28014.html",
    "thumb": "https://4kwallpapers.com/images/walls/thumbs/28014.jpg",
    "id": "28014"
  }
]
```

Search with no matches returns `200 []` (the API retries the alternate upstream
URL form once, automatically).

**Errors**

| Status | Body |
| :--- | :--- |
| `400` | `{ "error": "Search query is mandatory. Use /api/search/{query} or ?q={query}" }` |
| `400` | `{ "error": "Search is not supported by this provider" }` — for `provider=wallpaperaccess` |

---

### 8.8. `GET /api/wallpaper/{category}/{slug}`

One wallpaper, with every download resolution.

**Parameters**

| Name | In | Required | Description |
| :--- | :--- | :---: | :--- |
| `category` | path | ✅ | Category slug |
| `slug` | path | ✅ | Wallpaper slug. The `.html` suffix is optional and appended automatically. |
| `provider` | query | ✅ | |

For `wallpaperaccess` the `{category}` segment is ignored (collections live at
the site root); pass anything, e.g. the collection name.

**Request — 4kwallpapers**

```bash
curl "$BASE/api/wallpaper/anime/dandadan-season-3-27978?provider=4kwallpapers"
```

**Response `200`** — real output (`downloadLinks` typically has 24–42 entries):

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
  "tags": ["Anime", "Dandadan"],
  "id": "27978"
}
```

**Request — wallpaperaccess**

```bash
curl "$BASE/api/wallpaper/anime/anime?provider=wallpaperaccess"
```

**Response `200`** — real output:

```json
{
  "title": "Anime Wallpapers",
  "description": "A collection of the top 54 Anime wallpapers and backgrounds.",
  "downloadLink": "https://wallpaperaccess.com/download/anime-435",
  "image": "https://wallpaperaccess.com/full/435.jpg",
  "resolution": "1920x1338",
  "id": "435",
  "pageUrl": "https://wallpaperaccess.com/anime"
}
```

**Response `404`** — real output:

```json
{ "error": "Wallpaper not found: /nature/missing-123.html" }
```

A wallpaper URL without `.html` makes the source site answer `200` with the
*category* page instead of the wallpaper. The API detects that soft 404 and
still answers `404`.

**Errors:** `404` not found · `400` missing/invalid provider or unsafe slug ·
`502`/`504` source site.

---

### 8.9. `GET /api/diagnose`

Scrapes the same page as `/api/wallpapers` and reports what was parsed. Intended
for debugging after a deploy, or when a source site changes its markup. Never
cached.

**Parameters**

| Name | In | Required | Default | Description |
| :--- | :--- | :---: | :--- | :--- |
| `provider` | query | ✅ | — | |
| `path` | query | — | `/` | Listing path inside the source site (e.g. `/anime`) |
| `page` | query | — | `1` | Page number |

**Request**

```bash
curl "$BASE/api/diagnose?provider=4kwallpapers&path=/anime"
```

**Response `200`** — real output:

```json
{
  "provider": "4kwallpapers",
  "sourceUrl": "https://4kwallpapers.com/anime/",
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
    },
    {
      "title": "Asta Wallpaper",
      "link": "/anime/asta-red-aesthetic-28014.html",
      "thumb": "https://4kwallpapers.com/images/walls/thumbs/28014.jpg",
      "id": "28014"
    }
  ],
  "durationMs": 1
}
```

| Field | Type | Description |
| :--- | :--- | :--- |
| `provider` | string | Provider used |
| `sourceUrl` | string | Exact URL that was scraped |
| `path` | string | Normalised path (no leading/trailing slash) |
| `page` | number | Page that was scraped |
| `itemCount` | number | Wallpapers parsed |
| `totalPages` | number \| null | Detected pagination, `null` if the page has none |
| `sample` | object[] | First 3 parsed wallpapers |
| `durationMs` | number | Wall-clock scrape time; expect 200–800 ms in production |

**How to read it**

| Symptom | Likely cause |
| :--- | :--- |
| `itemCount: 0` and `totalPages: null` | Source markup changed → selectors need updating |
| `itemCount: 0` with a `502` | The page was blocked or the layout is unrecognised |
| `sourceUrl` different from what you expect | URL building for that path needs a look |
| Very large `durationMs` | Slow source site; consider raising `CACHE_TTL` |

Headers: `Cache-Control: no-store`, `X-Cache: BYPASS`.

---

## 9. Object reference

### 9.1. `Category`

| Field | Type | Nullable | Description |
| :--- | :--- | :---: | :--- |
| `name` | string | no | Display name |
| `url` | string | no | Path on the source site (`/anime/`) |
| `slug` | string | no | Use with `/api/category/{slug}` |

```json
{ "name": "Anime", "url": "/anime/", "slug": "anime" }
```

### 9.2. `Wallpaper` — `wallpaperaccess`

| Field | Type | Nullable | Description |
| :--- | :--- | :---: | :--- |
| `title` | string | **yes** | Descriptive label from the image `alt` text |
| `link` | string | no | **Absolute** URL of the download page |
| `thumb` | string | **yes** | Absolute image URL (lazy `data-src` resolved) |
| `id` | string | no | Numeric wallpaper id, as a string |
| `resolution` | string | **yes** | `"{width}x{height}"` parsed from the label |

```json
{
  "title": "1920x1338 Anime HD Wallpaper and Background Image",
  "link": "https://wallpaperaccess.com/download/anime-435",
  "thumb": "https://wallpaperaccess.com/full/435.jpg",
  "id": "435",
  "resolution": "1920x1338"
}
```

### 9.3. `Wallpaper` — `4kwallpapers`

| Field | Type | Nullable | Description |
| :--- | :--- | :---: | :--- |
| `title` | string | **yes** | From the anchor `title`, fallback `img[alt]` |
| `link` | string | no | **Site-relative** path (`/category/slug-id.html`) |
| `thumb` | string | **yes** | Absolute thumbnail URL |
| `id` | string | no | Numeric id, as a string |

```json
{
  "title": "Dandadan Wallpaper",
  "link": "/anime/dandadan-season-3-27978.html",
  "thumb": "https://4kwallpapers.com/images/walls/thumbs/27978.jpg",
  "id": "27978"
}
```

### 9.4. `WallpaperDetails` — `4kwallpapers`

| Field | Type | Nullable | Description |
| :--- | :--- | :---: | :--- |
| `title` | string | **yes** | Page `h1`, fallback `og:title` |
| `description` | string | **yes** | Intro paragraph |
| `downloadLinks` | `{resolution, url}[]` | no | Every available resolution, in page order |
| `downloadLinks[].resolution` | string | **yes** | `"1920x1080"` |
| `downloadLinks[].url` | string | no | Absolute image URL |
| `tags` | string[] | no | Tags, de-duplicated |
| `id` | string | **yes** | Numeric id parsed from the URL |

### 9.5. `WallpaperDetails` — `wallpaperaccess`

| Field | Type | Nullable | Description |
| :--- | :--- | :---: | :--- |
| `title` | string | **yes** | Page `h1` |
| `description` | string | **yes** | `meta[name=description]` |
| `downloadLink` | string | **yes** | Absolute download-page URL |
| `image` | string | **yes** | Absolute full-size image URL |
| `resolution` | string | **yes** | `"{width}x{height}"` |
| `id` | string | **yes** | Numeric id |
| `pageUrl` | string | no | URL that was scraped |

### 9.6. `Provider`

| Field | Type | Description |
| :--- | :--- | :--- |
| `id` | string | Value for `?provider=` |
| `name` | string | Display name |
| `homepage` | string | Source site |
| `supports` | `{categories, list, search, details}: boolean` | Capability flags |

### 9.7. `Diagnostic`

See [§8.9](#89-get-apidiagnose) for the field table and a live example.

### 9.8. `Error`

| Field | Type | Present |
| :--- | :--- | :--- |
| `error` | string | always |
| `hint` | string | only on router `404`s |

---

## 10. Provider reference

### 10.1. `4kwallpapers`

| Endpoint | Upstream URL built |
| :--- | :--- |
| `/api/wallpapers?page=1` | `https://4kwallpapers.com/` |
| `/api/wallpapers?page=3` | `https://4kwallpapers.com/?page=3` |
| `/api/wallpapers?slug=nature&page=2` | `https://4kwallpapers.com/nature/?page=2` |
| `/api/category/anime` | `https://4kwallpapers.com/anime/` |
| `/api/category/anime&page=79` | `https://4kwallpapers.com/anime/?page=79` |
| `/api/search/naruto` | `https://4kwallpapers.com/search/?q=naruto` |
| `/api/search/naruto&page=2` | `https://4kwallpapers.com/search/naruto?page=2` |
| `/api/wallpaper/anime/dandadan-season-3-27978` | `https://4kwallpapers.com/anime/dandadan-season-3-27978.html` |

**Behaviour notes**

* Promotional / collection cards mixed into listings are filtered out — an item
  is only kept if its link matches `-{id}.html`.
* Duplicate links on a page are collapsed.
* Thumbnails resolve `data-src` → `data-original` → `src` → `srcset`.
* `X-Total-Pages` = the largest number in the source pagination bar (also
  cross-checked against `?page=` links).
* Pages past the end of a listing: source answers `404` → API answers
  `200 []`, `X-Total-Pages: 0`.
* A page with neither wallpapers nor pagination → `502` (markup changed/blocked)
  instead of a silently empty list.
* Detail slugs get `.html` appended; the soft-404 guard detects category pages
  served for wallpaper URLs and answers `404`.
* Category names have count suffixes stripped; tags are de-duplicated.

### 10.2. `wallpaperaccess`

| Endpoint | Upstream URL built |
| :--- | :--- |
| `/api/wallpapers?provider=wallpaperaccess` | `https://wallpaperaccess.com/` |
| `/api/wallpapers?provider=wallpaperaccess&slug=anime` | `https://wallpaperaccess.com/anime` |
| `/api/category/anime?provider=wallpaperaccess` | `https://wallpaperaccess.com/anime` |
| `/api/wallpaper/anime/anime?provider=wallpaperaccess` | `https://wallpaperaccess.com/anime` |

**Behaviour notes**

* No browser: the grid is server-rendered, so a plain `fetch` + `HTMLRewriter`
  scrape is enough (v1 needed Puppeteer).
* Each wallpaper appears twice in the markup (image link + "Get Wallpaper"
  button) — results are de-duplicated by numeric id.
* `title` prefers the descriptive `alt` text, then the anchor `title`.
* Lazy images are resolved from `data-src`, `srcset`, … before `src`.
* A `.collection_thumb` fallback handles older grid markup.
* **No pagination:** `page > 1` → `400 Page navigation is not supported by the
  wallpaperaccess provider`. The source site serves identical content for
  `?page=2`.
* **No search:** `/api/search*` → `400 Search is not supported by this provider`.
* **No categories:** `/api/categories` → `[]` (every top-level slug still works
  as a category slug).
* Items use **absolute** URLs; `X-Total-Pages` is omitted.

---

## 11. Pagination guide

* Every listing endpoint accepts `page` (default `1`, max `1000`).
* The number of pages comes from the source site and is exposed as
  **`X-Total-Pages`** on the response — not inside the JSON body, so list
  responses stay plain arrays.
* **End of listing:** either `page >= X-Total-Pages`, or the response is `[]`
  (with `X-Total-Pages: 0`).
* `wallpaperaccess` listings are single-page: any `page > 1` is a `400`.

```js
async function fetchAll(provider, category) {
  const items = [];
  for (let page = 1; page <= 1000; page++) {
    const res = await fetch(
      `${BASE}/api/category/${category}?provider=${provider}&page=${page}`,
    );
    if (!res.ok) throw new Error((await res.json()).error);

    const batch = await res.json();
    if (batch.length === 0) break;            // past the end
    items.push(...batch);

    const totalPages = Number(res.headers.get('X-Total-Pages') ?? 1);
    if (page >= totalPages) break;
  }
  return items;
}
```

> `X-Total-Pages` is only exposed to browsers because the API sends
> `Access-Control-Expose-Headers` — no extra CORS configuration is needed.

---

## 12. Integration recipes

### cURL

```bash
BASE=https://wallpapers-api.YOUR-SUBDOMAIN.workers.dev

# 1. categories
curl -s "$BASE/api/categories?provider=4kwallpapers" | jq -r '.[].slug'

# 2. first page of a category, with the page count
curl -s -D /tmp/h -o /tmp/b "$BASE/api/category/anime?provider=4kwallpapers"
grep -i x-total-pages /tmp/h && jq 'length' /tmp/b

# 3. search
curl -s "$BASE/api/search/naruto?provider=4kwallpapers&page=1" | jq '.[0].link'

# 4. download links of one wallpaper
curl -s "$BASE/api/wallpaper/anime/dandadan-season-3-27978?provider=4kwallpapers" \
  | jq -r '.downloadLinks[].url'
```

### JavaScript (browser or Node 18+)

```js
const BASE = 'https://wallpapers-api.YOUR-SUBDOMAIN.workers.dev';

async function listCategory(slug, page = 1, provider = '4kwallpapers') {
  const res = await fetch(
    `${BASE}/api/category/${encodeURIComponent(slug)}?provider=${provider}&page=${page}`,
  );
  if (!res.ok) throw new Error((await res.json()).error);

  return {
    items: await res.json(),
    totalPages: Number(res.headers.get('X-Total-Pages') ?? 0),
  };
}

// infinite scroll
let page = 1;
let finished = false;

async function loadNextPage() {
  if (finished) return;
  const { items, totalPages } = await listCategory('anime', page);
  if (items.length === 0) { finished = true; return; }
  render(items);
  finished = page >= totalPages;
  page++;
}
```

### Python (requests)

```python
import requests

BASE = "https://wallpapers-api.YOUR-SUBDOMAIN.workers.dev"

res = requests.get(
    f"{BASE}/api/category/anime",
    params={"provider": "4kwallpapers", "page": 2},
    timeout=30,
)
res.raise_for_status()

print("total pages:", res.headers.get("X-Total-Pages"))
for wallpaper in res.json():
    print(wallpaper["title"], wallpaper["thumb"])
```

### TypeScript types

```ts
export interface Category {
  name: string;
  url: string;
  slug: string;
}

export interface Wallpaper4K {
  title: string | null;
  link: string;        // site-relative path
  thumb: string | null;
  id: string;
}

export interface WallpaperAccess {
  title: string | null;
  link: string;        // absolute URL
  thumb: string | null;
  id: string;
  resolution: string | null;
}

export type Wallpaper = Wallpaper4K | WallpaperAccess;

export interface Details4K {
  title: string | null;
  description: string | null;
  downloadLinks: { resolution: string | null; url: string }[];
  tags: string[];
  id: string | null;
}

export interface DetailsAccess {
  title: string | null;
  description: string | null;
  downloadLink: string | null;
  image: string | null;
  resolution: string | null;
  id: string | null;
  pageUrl: string;
}

export interface Provider {
  id: '4kwallpapers' | 'wallpaperaccess';
  name: string;
  homepage: string;
  supports: { categories: boolean; list: boolean; search: boolean; details: boolean };
}

export interface ApiError {
  error: string;
  hint?: string;
}

export interface Diagnostic {
  provider: string;
  sourceUrl: string;
  path: string;
  page: number;
  itemCount: number;
  totalPages: number | null;
  sample: Wallpaper[];
  durationMs: number;
}
```

### Showing a wallpaper in an `<img>`

`4kwallpapers` links are site-relative, so join them with its origin:

```js
const asset = (path) => new URL(path, 'https://4kwallpapers.com').href;
```

`wallpaperaccess` URLs are already absolute.

---

## 13. Limits & troubleshooting

| Symptom | Cause & fix |
| :--- | :--- |
| `502 Upstream answered 4xx/5xx` | The source site refused or failed. Retry later; if persistent, run `/api/diagnose`. |
| `502 No wallpapers found at …` | Source markup changed or a bot challenge was served → selectors need updating. |
| `504 Upstream request timed out` | Source site slow. Raise `UPSTREAM_TIMEOUT_MS` or rely on the cache. |
| Always empty arrays for one provider | Run `/api/diagnose?provider=…&path=/…` and compare `itemCount`. |
| `429` immediately | A shared IP is over the limit; the limiter is per IP. |
| Stale data | `?refresh=1`, or lower `CACHE_TTL`. |
| Browser can't read `X-Total-Pages` behind a proxy | Ensure the proxy forwards `Access-Control-Expose-Headers`. |

Operational limits:

* One upstream request per API call (two only when a search retries).
* Workers subrequest limits apply (50/request on the free plan — never reached here).
* Response sizes are small: a page of wallpapers is typically 4–12 KB JSON.
* The Worker bundle is ~95 KiB uncompressed / ~24 KiB gzipped.

> **Scraping note:** this API reads public web pages. Caching is on by default to
> keep request volume against those sites low — leave it on in production and
> respect the source sites' terms.

---

## 14. Migrating from v1

Unchanged: all paths, query parameters, the `X-Total-Pages` header, the
`{ "error": ... }` shape, the `200 []` past the end of a listing, and the `/`
health-check message.

Changed:

| Area | v1 | v2 |
| :--- | :--- | :--- |
| `wallpaperaccess` item `link` | relative (`download/anime-435`) | **absolute** URL |
| `wallpaperaccess` item fields | `title`, `link`, `thumb` | + `id`, `resolution` |
| `wallpaperaccess` `page` | silently ignored | `400` for `page > 1` |
| `wallpaperaccess` details | `title`, `downloadLink` | + `image`, `resolution`, `id`, `pageUrl` |
| `4kwallpapers` details | `title`, `description`, `downloadLinks`, `tags` | + `id`, de-duplicated `tags` |
| Category names | stripped at the first letter `i` (regex bug) | count suffix stripped correctly |
| Runtime | Express on Vercel | Cloudflare Worker |
| Caching | none | edge cache, `X-Cache` header, `?refresh=1` |
| Rate limit | `express-rate-limit` per instance | native binding or per-isolate fallback |

New endpoints in v2: `GET /api`, `GET /api/providers`, `GET /api/diagnose`.

---

*OpenAPI 3.1 description: [`openapi.yaml`](./openapi.yaml) — import it into
Postman, Insomnia, Swagger Editor or Bruno.*
