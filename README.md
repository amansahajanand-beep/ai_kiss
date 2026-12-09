# AI Effects Backend

Node.js + Express 5 + MongoDB (tokens only). Same conventions as `../backend` (ESM, `{success,image}` responses, device tokens with refund-on-failure, `MOCK_AI` test mode), but for six [AILabTools](https://www.ailabtools.com/docs) features, grouped in one category.

## Category

`ai_body_beauty` - **AI Body & Beauty** (defined in `data/ai_body_beauty_templates.json`, same format as `../New Json/*.json`; read at startup, nothing to seed).

| template id | name | route | AILab endpoint | files | extra fields | coins |
|---|---|---|---|---|---|---|
| `butt_enhancement` | AI Butt Enhancement | `POST /api/butt-enhancement` | `/api/portrait/editing/ai-butt-enhancement` | `image` (<=5 MB) | - | 10 |
| `try_on_clothes_pro` | Try on Clothes Pro | `POST /api/try-on-clothes-pro` | `/api/portrait/editing/try-on-clothes-pro` | `person_image`, `top_garment`, `bottom_garment`? (<=5 MB each) | `resolution` (-1/1024/1280), `restore_face` | 20 |
| `breast_expansion` | AI Breast Expansion | `POST /api/breast-expansion` | `/api/portrait/editing/ai-big-tits` | `image` (<=3 MB) | - | 10 |
| `lip_bite_expressions` | AI Lip Bite Expressions | `POST /api/lip-bite-expressions` | `/api/portrait/effects/ai-lip-bite-expressions` | `image` (<=10 MB, jpeg/png/webp) | `grid_count` (1/4/6/9), `aspect_ratio` (auto,1:1,3:4,4:3,9:16,16:9) | 15 |
| `red_lip_gloss` | AI Red Lip Gloss | `POST /api/red-lip-gloss` | `/api/portrait/effects/ai-red-lip-gloss` | `image` (<=5 MB) | - | 10 |
| `waist_slimming` | AI Waist Slimming | `POST /api/waist-slimming` | `/api/portrait/editing/ai-waist-slimming` | `image` (<=5 MB) | - | 10 |

All AILab endpoints here are asynchronous: the backend submits, polls `/api/common/query-async-task-result` (every `AILAB_POLL_MS`, up to `AILAB_MAX_WAIT_MS`) and answers once, so the app makes one request and gets the result URL.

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

Tokens are charged before the call and refunded automatically on any failure. The price is the template's `cost_coins`, overridable per feature with `TOKEN_COST_*` (0 = free). Without `MONGODB_URI` no charging happens and a warning is logged.

## Adding another AILab feature
1. Add an entry to `src/ailab/features.js` (route, AILab path, files, options).
2. Add the template to `data/ai_body_beauty_templates.json` (or a new category in that file). The server refuses to boot if the two disagree.

## Layout
```
data/                 catalog JSON (categories + templates)
src/ailab/            AILab client (upload, polling, errors) + feature definitions
src/controllers/      catalog, generate, device
src/middlewares/      upload (multer, disk), spendTokens, mockAi
src/models/Usage.js   device token balance
test/                 node:test + supertest
```
