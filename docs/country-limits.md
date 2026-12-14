# Country / day-wise generation limits

An admin decides, per country, how many generations a **new** user may make on each of their first days
(example: US day 1 = 6, day 2 = 4, day 3 = 3). Everything is edited in the admin panel (`/admin` -> *Country limits*),
changes apply on the next request, no restart.

## The rules
- **Rule** = country (ISO code, or `DEFAULT` = all other countries) + limit for day 1..N (1-90 days, each 0-1000 or *unlimited*, 0 blocks the day) + `after_limit` (a number or unlimited) + active/paused.
- **After the last day** `after_limit` applies. A rule saved without it keeps the last day's value.
- **Which rule applies:** the user's own country (if active) -> else the `DEFAULT` rule (if active) -> else the admin-editable "other countries" limit (falls back to `DEFAULT_DAILY_LIMIT`, empty = unlimited).
- **"Day N"** = calendar days since the device was first seen, in `QUOTA_TZ`. Day 1 starts the first time the backend sees the device (register-device, quota status or a generation), even if that day is partial.
- **Existing users** (they had a token record before this feature shipped) are flagged `legacy` on first sight: no schedule, they keep `LEGACY_DAILY_LIMIT` (empty = unlimited, i.e. nothing changes for them).
- **Country** is detected on the server: CDN header (`CF-IPCountry`, `CloudFront-Viewer-Country`, `X-Vercel-IP-Country`, `X-Country-Code`; `XX`/`T1` ignored) -> request IP via offline GeoIP (`geoip-lite`) -> `country` field sent by the app. It is stored at first sight and never changed afterwards, only filled in if it was unknown.
- Pure logic: `computeEntitlement()` in `src/quota/entitlement.js`.

## What the app sees
- `GET /api/quota/status?device_id=` (read-only, never consumes; registers a first-time device) and `POST /api/register-device` return
  `unlimited, phase (onboarding|ongoing|unlimited|standard), day, country, daily_limit, used, remaining, resets_at`.
  For unlimited users `daily_limit` and `remaining` are `999999` so older app versions that parse numbers keep working.
- Every generation response (`/api/templates/:id/generate`, `/api/<feature>`, `/api/mytrend/generate`) carries the same fields.
- Over the limit: HTTP **429**, `code: "DAILY_QUOTA_EXCEEDED"` with `daily_limit, used, remaining, resets_at, day, phase`; the AILab/MyTrend call is not made and no tokens are taken.
- One unit is **reserved atomically before** the provider call and **released** if the request fails (validation error, not enough tokens, provider error). Concurrent requests can never exceed the limit (one counter document per device and day with a unique index and a conditional upsert).

## Admin API (all behind the admin login, under `/admin/api`)
`GET /overview`, `GET /users` (search, country, type=new|existing, page), `DELETE /users/:id`,
`GET /policies`, `GET|PUT|DELETE /policies/:country`, `GET /settings`, `PUT /settings/fallback`.
Deleting a user removes their tokens, counters and reward history; if they return they start again at day 1 (with the welcome tokens).

## Before deploying
1. `npm install` on the server (new packages: `geoip-lite`, `@aws-sdk/client-s3`), then restart.
2. `.env`: `ADMIN_PASSWORD` (and a long `ADMIN_SESSION_SECRET`), `QUOTA_TZ`, `TRUST_PROXY` (nginx in front = 1).
3. nginx must forward the client IP: `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` (or use Cloudflare, which sends `CF-IPCountry`). Do not expose the Node port directly when `TRUST_PROXY=1`, otherwise clients could fake their country.
4. Deploy order: deploy the server first, open `/admin` -> *Country limits*, then create the rules. Until a rule exists new users are only limited by the "other countries" limit (unlimited by default), and users that existed before the deploy are never limited by the schedule.
5. Behind a CDN/proxy, make sure the app (Android) sends nothing it must not: the country sent in the request body is only a last resort.
