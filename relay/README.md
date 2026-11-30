# Relay (optional) — how to fix `Upstream blocked the request: 403`

## Why this exists

`4kwallpapers.com` is served through Cloudflare. Every subrequest a Cloudflare
Worker makes to another Cloudflare-fronted zone carries a `CF-Worker` header
(added by the edge, **not removable** by your code) and uses a shared Worker
egress IP. Sites with bot protection — like this one — answer `403` before your
scraper ever runs.

No header tweak can fix that. The page has to be fetched from a network that
isn't Cloudflare, and then handed back to the Worker. That is what this small
relay does.

```
browser ──▶ Worker (wallpapers-api) ──403?──▶ relay (Vercel/PHP/VPS) ──200──▶ 4kwallpapers.com
                        │                                   │
                        └──────── raw HTML ◀────────────────┘  → parsed by HTMLRewriter
```

The Worker already supports this through one variable:

```jsonc
// wrangler.jsonc → vars
"UPSTREAM_FETCH_PROXY": "https://your-relay.vercel.app/api/fetch?url={url}"
```

`{url}` is replaced with the URL-encoded source page. That's the whole contract.

---

## Option A — Deploy the Node relay on Vercel (5 minutes, free)

This folder is a standalone Vercel project (`api/fetch.js`, no dependencies).

```bash
cd relay
npx vercel login
npx vercel --prod          # → https://your-relay-xxxx.vercel.app
```

Check it:

```bash
curl -s -o /dev/null -w '%{http_code}\n' \
  'https://your-relay-xxxx.vercel.app/api/fetch?url=https%3A%2F%2F4kwallpapers.com%2Fanime%2F'
# 200 = works.  403 = Vercel's IPs are blocked too, try Option B.
```

Then point the Worker at it:

```jsonc
"UPSTREAM_FETCH_PROXY": "https://your-relay-xxxx.vercel.app/api/fetch?url={url}"
```

```bash
npx wrangler deploy
curl -s "$BASE/api/diagnose/upstream?path=/anime" | jq '.working'
# [ "relay" ]
```

### Optional: lock the relay down

Set a secret on Vercel and append it to the URL you give the Worker:

```bash
cd relay && npx vercel env add RELAY_TOKEN production   # type a long random string
```

```jsonc
"UPSTREAM_FETCH_PROXY": "https://your-relay-xxxx.vercel.app/api/fetch?url={url}&token=YOUR_SECRET"
```

Without `RELAY_TOKEN` the relay is still not an open proxy: it only fetches
`4kwallpapers.com` / `www.4kwallpapers.com` and rejects every other host with
`403`.

---

## Option B — PHP relay on any shared host / cPanel

Upload [`php/fetch.php`](php/fetch.php) to your host, e.g.
`https://example.com/relay/fetch.php`, and use:

```jsonc
"UPSTREAM_FETCH_PROXY": "https://example.com/relay/fetch.php?url={url}"
```

```bash
curl -s -o /dev/null -w '%{http_code}\n' \
  'https://example.com/relay/fetch.php?url=https%3A%2F%2F4kwallpapers.com%2Fanime%2F'
```

Requirements: PHP 8+, the `curl` extension. Some shared hosts' IPs are also
flagged — test before relying on it.

---

## Option C — Anything else

Any HTTP endpoint that accepts `?url=<encoded>` and returns the raw HTML body
works: a VPS with nginx + `proxy_pass`, Deno Deploy, Render, Fly.io, a
Cloudflare Container, or a paid scraping API. Put its URL template in
`UPSTREAM_FETCH_PROXY` and you're done.

---

## Fallback without any relay

If `PUBLIC_PROXY_FALLBACK` is `1` (the default), a blocked request is retried
through public raw-HTML proxies (`api.allorigins.win`, `api.codetabs.com`)
before failing. It keeps the API usable with zero setup, but those services are
rate-limited and can disappear — treat them as a stopgap, not production
infrastructure.

Set it to `"0"` to disable them once your relay works:

```jsonc
"PUBLIC_PROXY_FALLBACK": "0"
```

---

## Verifying

```bash
# What does each transport return right now?
curl -s "$BASE/api/diagnose/upstream?path=/anime" | jq '.probes[] | {transport, status, cfMitigated, ok}'

# Which transport produced the last successful response?
curl -sI "$BASE/api/category/anime" | grep -i x-upstream-mode
```

`X-Upstream-Mode` is one of `direct`, `relay`, `allorigins`, `codetabs`.

If `direct` is `403` with `cfMitigated: "challenge"` and your relay is `200`,
everything is working as intended — that's exactly the situation this folder
solves.
