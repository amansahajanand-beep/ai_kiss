# AI Effects Backend

Node.js + Express 5 + MongoDB (tokens only). Same conventions as `../backend` (ESM, `{success,image}` responses, device tokens with refund-on-failure, `MOCK_AI` test mode), but for seven [AILabTools](https://www.ailabtools.com/docs) features, in two categories.

## Categories

`ai_body_beauty` - **AI Body & Beauty** (defined in `data/ai_body_beauty_templates.json`, same format as `../New Json/*.json`; read at startup, nothing to seed).

| template id | name | route | AILab endpoint | files | extra fields |
|---|---|---|---|---|---|
| `butt_enhancement` | AI Butt Enhancement | `POST /api/butt-enhancement` | `/api/portrait/editing/ai-butt-enhancement` | `image` (<=5 MB) | - |
| `try_on_clothes_pro` | Try on Clothes Pro | `POST /api/try-on-clothes-pro` | `/api/portrait/editing/try-on-clothes-pro` | `person_image`, `top_garment`, `bottom_garment`? (<=5 MB each) | `resolution` (-1/1024/1280), `restore_face` |
| `breast_expansion` | AI Breast Expansion | `POST /api/breast-expansion` | `/api/portrait/editing/ai-big-tits` | `image` (<=3 MB) | - |
| `lip_bite_expressions` | AI Lip Bite Expressions | `POST /api/lip-bite-expressions` | `/api/portrait/effects/ai-lip-bite-expressions` | `image` (<=10 MB, jpeg/png/webp) | `grid_count` (1/4/6/9), `aspect_ratio` (auto,1:1,3:4,4:3,9:16,16:9) |
| `red_lip_gloss` | AI Red Lip Gloss | `POST /api/red-lip-gloss` | `/api/portrait/effects/ai-red-lip-gloss` | `image` (<=5 MB) | - |
| `waist_slimming` | AI Waist Slimming | `POST /api/waist-slimming` | `/api/portrait/editing/ai-waist-slimming` | `image` (<=5 MB) | - |
| `ai_photography_prime` | AI Photography | `POST /api/ai-photography-prime` | `/api/image/effects/ai-photography-prime` | `image` x1-2 (<=5 MB, jpeg/png) | `style_title` (<=500 chars), `style_desc` (<=1000 chars), both required, English |

All AILab endpoints here are asynchronous: the backend submits, polls `/api/common/query-async-task-result` (every `AILAB_POLL_MS`, up to `AILAB_MAX_WAIT_MS`) and answers once, so the app makes one request and gets the result URL.

## Country / day-wise limits
Per-country schedules for new users (e.g. US day 1 = 6, day 2 = 4, day 3 = 3) are managed in `/admin` -> *Country limits*; see [docs/country-limits.md](docs/country-limits.md). Over the limit a generation returns HTTP 429 `DAILY_QUOTA_EXCEEDED`.

## Pricing
Tokens per generation, refunded automatically when it fails: **image 30** (every AILab template, `IMAGE_TOKEN_COST`) and **video 60** (`POST /api/mytrend/generate`, `VIDEO_TOKEN_COST`). One price per type, not per template. The video charge is refunded if the generation cannot be started; if MyTrend accepts the job and it fails later while the app is polling, the tokens are not refunded automatically. A new device gets `WELCOME_TOKENS` (default 50, i.e. one image); rewarded ads give 10 tokens each.

## Admin panel (categories, templates, prompts)
`http://localhost:3002/admin`, log in with `ADMIN_PASSWORD` (`.env`, needs MongoDB). You can:
- create / edit / hide / delete **categories**;
- create / edit / hide / delete **templates**: name, tagline, category, the **AILab API** it uses, coins, sort order, and the **prompt / preset values**;
- upload the template's **preview image**: it is stored in **DigitalOcean Spaces** (`DO_SPACES_*` in `.env`; public-read, a new file name on every upload, the old file is deleted). Without `DO_SPACES_*` it is saved in `public/templates` (development only).

**Prompt option per API**: the form shows only what the chosen AILab API accepts. Today that is *AI Photography (prompt)* -> `style_title` (<=500) and `style_desc` (<=1000), both English; the other APIs have no prompt (some have select options, e.g. Lip Bite `grid_count`). A value you fill in is **locked** for that template and used on every generation; a value you leave empty is asked from the user in the app (the template's `fields` lists what the app still has to send).
Examples: template "Retro Portrait" = AI Photography with the prompt filled in; template "Custom Style" = AI Photography with the prompt empty.

Changes are live immediately. On the first start with an empty database the catalog is seeded from `data/ai_body_beauty_templates.json`; after that the database is the source of truth. Without MongoDB the JSON is served read-only and the panel is off. Prices are global (see Pricing); the old `TOKEN_COST_*` variables and the per-template coins field are gone.
App routes: `POST /api/templates/:id/generate` works for every template (each template's `endpoint` points to it); the older `/api/<feature>` routes still work and use the template whose id equals the feature id.

## Run
```bash
cp .env.example .env     # set AILAB_API_KEY and MONGODB_URI
npm install
npm start                # PORT 3002
npm test                 # fake AILab server + in-memory MongoDB, no credits used
```
Try without AILab: `MOCK_AI=true MOCK_AI_FREE=true npm start`.

## API
Errors: catalog routes `{"error":{"code","message"}}`; generation routes `{"success":false,"error":"...","code"?}`.

### Catalog
- `GET /api/categories` -> `{"data":[{"id":"ai_body_beauty","name":"AI Body & Beauty","subTitle":"...","imageCount":6}]}`
- `GET /api/categories/:id`
- `GET /api/images?category=&page=&limit=` (limit 1-50, default 20) -> `{data:[template...], pagination:{...}}`
- `GET /api/images/:id`

A template: `id, name, preview_url, endpoint, num_inputs, min_people, aspect_ratio, cost_coins, gender, category`.
`endpoint` is the POST route to call; `num_inputs` is the number of image uploads the screen should collect (3 for Try on Clothes Pro, the last one optional).
`preview_url` host is replaced with `CDN_BASE_URL` (or this server). Put the six preview images in `public/templates/<id>.jpg`.

### Tokens
`POST /api/register-device` `{device_id}` -> `{success:true,tokens}`. A new `device_id` gets `WELCOME_TOKENS` once. `/api/check-free-limit` is an alias.

### Generate (multipart/form-data)
```bash
curl -X POST http://localhost:3002/api/waist-slimming \
  -F device_id=abc-123 -F image=@photo.jpg

curl -X POST http://localhost:3002/api/try-on-clothes-pro \
  -F device_id=abc-123 -F person_image=@me.jpg -F top_garment=@shirt.jpg \
  -F bottom_garment=@jeans.jpg -F resolution=1280 -F restore_face=true
```
Success: `{"success":true,"image":"https://...png","task_id":"...","tokens":40}`.

| status | meaning |
|---|---|
| 400 | missing/invalid field, `device_id` missing (`DEVICE_ID_REQUIRED`) |
| 402 | `INSUFFICIENT_TOKENS` (`tokens`, `required` included) |
| 413 / 415 | file too large / not a real JPEG, PNG or WebP (checked by content) |
| 422 | AILab rejected the photo (e.g. no person detected) - message passed through |
| 429 / 502 / 504 | AILab rate limit / upstream failure or bad key / timeout |

Tokens are charged before the call and refunded automatically on any failure. The price is 30 per image and 60 per video (`IMAGE_TOKEN_COST` / `VIDEO_TOKEN_COST`; 0 = free). Without `MONGODB_URI` no charging happens and a warning is logged.

## Adding things
- **New category / template**: `/admin`.
- **New AILab API**: add an entry to `src/ailab/features.js` (id, name, description, `params` for the prompt/options the admin may preset, route, AILab path, files, `options`), restart, then create templates for it in `/admin`.

## Layout
```
data/                 catalog JSON (categories + templates)
src/ailab/            AILab client (upload, polling, errors) + feature definitions
src/controllers/      catalog, generate, device
src/middlewares/      upload (multer, disk), spendTokens, mockAi
src/models/Usage.js   device token balance
test/                 node:test + supertest
```

## Rewarded video ads (10 tokens per ad, 25 ads per day)
Config: `REWARD_TOKENS=10`, `REWARD_DAILY_LIMIT=25`, `REWARD_TZ=UTC` (a "day" ends at midnight in this time zone), `REWARD_MODE=client`.

Flow (default, `REWARD_MODE=client`):
1. App calls `GET /api/rewards/status?device_id=X` -> `{tokens, reward_tokens:10, daily_limit:25, watched_today, remaining, resets_in_seconds}`. Show the "Watch ad" button only while `remaining > 0`.
2. The user watches the ad in the app.
3. The app calls `POST /api/rewards/claim {"device_id":"X"}`. The server adds 10 tokens and uses one of the 25 daily claims -> `{success, granted:true, tokens, remaining, watched_today, ...}`.
4. After the 5th claim of the day: HTTP 429 `{"success":false,"code":"DAILY_REWARD_LIMIT","tokens":N,"remaining":0}`. The counter resets at midnight (`REWARD_TZ`).

The limit is enforced atomically on the server (parallel or repeated calls cannot exceed 25 a day) and the amount (10) is decided by the server, not the app.
In this mode the server trusts the app to call `/claim` only after a finished ad: a modified app could claim its 5 a day without watching. That is bounded (250 tokens per device per day, per `device_id`). For real verification set `REWARD_MODE=admob_ssv`: tokens are then credited only by Google's signed callback `GET /api/rewards/admob-ssv` (set as the ad unit's server-side verification URL, with `ServerSideVerificationOptions.userId = device_id`), and `/claim` returns 403. Optional `ADMOB_AD_UNIT_IDS` restricts which ad units count.
