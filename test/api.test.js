import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";

// PNG signature + padding: passes the magic-byte check.
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);

const ec = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }); // plays "Google" for AdMob SSV
const spacesCalls = []; // PUT/DELETE the fake "DigitalOcean Space" received
let fake, fakeUrl, mongod, app;
const received = []; // what the fake AILab got: { path, apiKey, fields, files }
let failNext = false;
let seq = 0;
const dev = (p = "dev") => `${p}-${++seq}`; // a fresh device (100 welcome tokens) per request

// ---- minimal multipart parser for the fake AILab ----
function parseMultipart(buf, contentType) {
  const boundary = "--" + /boundary=(.+)$/.exec(contentType)[1];
  const fields = {};
  const files = [];
  for (const part of buf.toString("latin1").split(boundary).slice(1, -1)) {
    const [head, ...rest] = part.split("\r\n\r\n");
    const name = /name="([^"]+)"/.exec(head)[1];
    if (/filename=/.test(head)) files.push(name);
    else fields[name] = rest.join("\r\n\r\n").replace(/\r\n$/, "");
  }
  return { fields, files };
}

before(async () => {
  fake = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      if (req.method === "PUT" || req.method === "DELETE") { // S3 / DigitalOcean Spaces
        spacesCalls.push({ method: req.method, url: req.url.split("?")[0], acl: req.headers["x-amz-acl"], type: req.headers["content-type"] });
        res.statusCode = 200;
        return res.end();
      }
      res.setHeader("content-type", "application/json");
      if (req.url === "/admob-keys.json") {
        return res.end(JSON.stringify({ keys: [{ keyId: 1, pem: ec.publicKey.export({ type: "spki", format: "pem" }) }] }));
      }
      if (req.url.startsWith("/api/common/query-async-task-result")) {
        return res.end(JSON.stringify({ error_code: 0, task_status: 2, data: { image: "https://cdn.ailab/result.png" } }));
      }
      if (failNext) {
        failNext = false;
        res.statusCode = 400;
        return res.end(JSON.stringify({ error_code: 400, error_msg: "no body detected", error_detail: { code: "NO_BODY" } }));
      }
      const { fields, files } = parseMultipart(Buffer.concat(chunks), req.headers["content-type"]);
      received.push({ path: req.url, apiKey: req.headers["ailabapi-api-key"], fields, files });
      res.end(JSON.stringify({ error_code: 0, task_id: "task-1" }));
    });
  });
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;

  mongod = await MongoMemoryServer.create();

  Object.assign(process.env, {
    AILAB_BASE_URL: fakeUrl,
    AILAB_API_KEY: "test-key",
    AILAB_POLL_MS: "10",
    MONGODB_URI: mongod.getUri("effects-test"),
    WELCOME_TOKENS: "100",
    CDN_BASE_URL: "https://cdn.example.com",
    MOCK_AI: "false",
    ADMIN_PASSWORD: "secret-pw",
    ADMOB_KEYS_URL: `${fakeUrl}/admob-keys.json`,
    REWARD_DAILY_LIMIT: "5",
    REWARD_MODE: "admob_ssv",
  });
  const { connectDB } = await import("../src/db.js");
  await connectDB();
  const { seedCatalog } = await import("../src/catalog.js");
  await seedCatalog();
  const { createApp } = await import("../src/app.js");
  app = createApp();
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
  await new Promise((r) => fake.close(r));
});

// ---- catalog ----

test("categories list the 7 features", async () => {
  const cats = await request(app).get("/api/categories").expect(200);
  assert.deepEqual(cats.body.data, [
    { id: "ai_body_beauty", name: "AI Body & Beauty", subTitle: "Enhance, reshape and restyle your photos", imageCount: 6 },
    { id: "ai_photography", name: "AI Photography", subTitle: "Turn your photos into a styled photoshoot", imageCount: 1 },
  ]);

  const list = await request(app).get("/api/images?category=ai_body_beauty").expect(200);
  assert.equal(list.body.pagination.totalCount, 6);
  assert.deepEqual(list.body.unpaid.map((t) => t.name), [ // nothing is paid in the seed
    "AI Butt Enhancement", "Try on Clothes Pro", "AI Breast Expansion",
    "AI Lip Bite Expressions", "AI Red Lip Gloss", "AI Waist Slimming",
  ]);
  assert.match(list.body.unpaid[0].preview_url, /^https:\/\/cdn\.example\.com\/templates\//);
  assert.equal(list.body.unpaid[0].provider_path, undefined); // internal detail stays internal
});

test("unknown category / image -> 404", async () => {
  await request(app).get("/api/images?category=nope").expect(404);
  await request(app).get("/api/images/nope").expect(404);
  await request(app).get("/api/images/waist_slimming").expect(200);
});

// ---- generation: each feature hits the right AILab path with the right fields ----

const single = [
  ["/api/butt-enhancement", "/api/portrait/editing/ai-butt-enhancement", "image"],
  ["/api/breast-expansion", "/api/portrait/editing/ai-big-tits", "person_image"],
  ["/api/red-lip-gloss", "/api/portrait/effects/ai-red-lip-gloss", "image"],
  ["/api/waist-slimming", "/api/portrait/editing/ai-waist-slimming", "image"],
  ["/api/lip-bite-expressions", "/api/portrait/effects/ai-lip-bite-expressions", "image"],
];

for (const [route, providerPath, upstreamField] of single) {
  test(`POST ${route} -> ${providerPath}`, async () => {
    received.length = 0;
    const res = await request(app)
      .post(route)
      .field("device_id", dev())
      .attach("image", PNG, "photo.png")
      .expect(200);

    assert.equal(res.body.success, true);
    assert.equal(res.body.image, "https://cdn.ailab/result.png");
    assert.equal(res.body.task_id, "task-1");
    assert.equal(res.body.tokens, 100 - 30); // every image generation costs 30

    assert.equal(received.length, 1);
    assert.equal(received[0].path, providerPath);
    assert.equal(received[0].apiKey, "test-key");
    assert.deepEqual(received[0].files, [upstreamField]);
  });
}

test("breast expansion sends task_type=async", async () => {
  received.length = 0;
  await request(app).post("/api/breast-expansion").field("device_id", dev()).attach("image", PNG, "p.png").expect(200);
  assert.equal(received[0].fields.task_type, "async");
});

test("lip bite forwards grid_count / aspect_ratio and validates them", async () => {
  received.length = 0;
  await request(app).post("/api/lip-bite-expressions").field("device_id", dev())
    .field("grid_count", "4").field("aspect_ratio", "1:1").attach("image", PNG, "p.png").expect(200);
  assert.equal(received[0].fields.grid_count, "4");
  assert.equal(received[0].fields.aspect_ratio, "1:1");

  const bad = await request(app).post("/api/lip-bite-expressions").field("device_id", dev())
    .field("grid_count", "5").attach("image", PNG, "p.png").expect(400);
  assert.match(bad.body.error, /grid_count/);
  assert.equal(received.length, 1); // nothing reached AILab
});

test("try-on pro sends person + top (+ optional bottom) and options", async () => {
  received.length = 0;
  await request(app).post("/api/try-on-clothes-pro").field("device_id", dev())
    .field("resolution", "1280").field("restore_face", "true")
    .attach("person_image", PNG, "a.png").attach("top_garment", PNG, "b.png").expect(200);
  assert.equal(received[0].path, "/api/portrait/editing/try-on-clothes-pro");
  assert.deepEqual(received[0].files.sort(), ["person_image", "top_garment"]);
  assert.equal(received[0].fields.task_type, "async");
  assert.equal(received[0].fields.resolution, "1280");
  assert.equal(received[0].fields.restore_face, "true");

  received.length = 0;
  await request(app).post("/api/try-on-clothes-pro").field("device_id", dev())
    .attach("person_image", PNG, "a.png").attach("top_garment", PNG, "b.png").attach("bottom_garment", PNG, "c.png").expect(200);
  assert.deepEqual(received[0].files.sort(), ["bottom_garment", "person_image", "top_garment"]);
});

test("try-on pro requires the garment", async () => {
  const res = await request(app).post("/api/try-on-clothes-pro").field("device_id", dev())
    .attach("person_image", PNG, "a.png").expect(400);
  assert.equal(res.body.code, "IMAGE_REQUIRED");
});

// ---- validation ----

test("rejects a non-image by content, not by mimetype", async () => {
  const res = await request(app).post("/api/red-lip-gloss").field("device_id", dev())
    .attach("image", Buffer.from("not an image at all"), { filename: "x.png", contentType: "image/png" }).expect(415);
  assert.equal(res.body.success, false);
});

test("missing image -> 400, and the charge is refunded", async () => {
  const before = await request(app).post("/api/register-device").send({ device_id: "d-refund" }).expect(200);
  const res = await request(app).post("/api/waist-slimming").field("device_id", "d-refund").expect(400);
  assert.equal(res.body.tokens, before.body.tokens); // balance unchanged in the response
  const after = await request(app).post("/api/register-device").send({ device_id: "d-refund" }).expect(200);
  assert.equal(after.body.tokens, before.body.tokens);
});

test("AILab 400 -> 422 with its message, tokens refunded", async () => {
  failNext = true;
  const res = await request(app).post("/api/waist-slimming").field("device_id", "d-422").attach("image", PNG, "p.png").expect(422);
  assert.equal(res.body.error, "no body detected");
  assert.equal(res.body.code, "NO_BODY");
  const bal = await request(app).post("/api/register-device").send({ device_id: "d-422" }).expect(200);
  assert.equal(bal.body.tokens, 100);
});

// ---- tokens ----

test("welcome tokens once, 30 per image, 402 when out", async () => {
  const reg = await request(app).post("/api/register-device").send({ device_id: "d-tok" }).expect(200);
  assert.equal(reg.body.tokens, 100);

  // 30 + 30 + 30 = 90 spent, 10 left; the fourth (30) is refused.
  const a = await request(app).post("/api/waist-slimming").field("device_id", "d-tok").attach("image", PNG, "p.png").expect(200);
  assert.equal(a.body.tokens, 70);
  await request(app).post("/api/red-lip-gloss").field("device_id", "d-tok").attach("image", PNG, "p.png").expect(200);
  await request(app).post("/api/lip-bite-expressions").field("device_id", "d-tok").attach("image", PNG, "p.png").expect(200);
  const c = await request(app).post("/api/butt-enhancement").field("device_id", "d-tok").attach("image", PNG, "p.png").expect(402);
  assert.equal(c.body.code, "INSUFFICIENT_TOKENS");
  assert.equal(c.body.tokens, 10);
  assert.equal(c.body.required, 30);

  const again = await request(app).post("/api/register-device").send({ device_id: "d-tok" }).expect(200);
  assert.equal(again.body.tokens, 10); // never granted twice
});

test("video costs 60 tokens, refunded when it cannot start", async () => {
  Object.assign(process.env, { MYTREND_API_URL: `${fakeUrl}/mytrend`, MYTREND_PARTNER_KEY: "k" });
  const d = dev("vid");
  const consent = { age_confirmed: "true", rights_confirmed: "true" };
  const ok = await request(app).post("/api/mytrend/generate").field("device_id", d).field(consent).attach("image", PNG, "p.png").expect(200);
  assert.equal(ok.body.task_id, "task-1");
  assert.equal(ok.body.tokens, 100 - 60);

  // 40 left: a second video is refused
  const poor = await request(app).post("/api/mytrend/generate").field("device_id", d).field(consent).attach("image", PNG, "p.png").expect(402);
  assert.equal(poor.body.required, 60);

  // invalid request (no consent) -> charged then refunded
  const d2 = dev("vid");
  const bad = await request(app).post("/api/mytrend/generate").field("device_id", d2).attach("image", PNG, "p.png").expect(400);
  assert.equal(bad.body.tokens, 100);
  const bal = await request(app).post("/api/register-device").send({ device_id: d2 }).expect(200);
  assert.equal(bal.body.tokens, 100);
});

test("device_id is required for charged routes", async () => {
  const res = await request(app).post("/api/waist-slimming").attach("image", PNG, "p.png").expect(400);
  assert.equal(res.body.code, "DEVICE_ID_REQUIRED");
});

// ---- mock mode ----

test("MOCK_AI_FREE answers with the mockup and charges nothing", async () => {
  Object.assign(process.env, { MOCK_AI: "true", MOCK_AI_FREE: "true" });
  received.length = 0;
  try {
    const res = await request(app).post("/api/red-lip-gloss").attach("image", PNG, "p.png").expect(200);
    assert.equal(res.body.mock, true);
    assert.equal(res.body.image, "https://cdn.example.com/templates/mockup.png");
    assert.equal(received.length, 0);
  } finally {
    Object.assign(process.env, { MOCK_AI: "false" });
    delete process.env.MOCK_AI_FREE;
  }
});

// ---- rewarded ads ----

const ssvUrl = (deviceId, transactionId, { sign = true } = {}) => {
  const q = new URLSearchParams({
    ad_network: "5450213213286189855", ad_unit: "1234", reward_amount: "1", reward_item: "coin",
    timestamp: String(Date.now()), transaction_id: transactionId, user_id: deviceId,
  }).toString();
  const sig = crypto.sign("sha256", Buffer.from(q), ec.privateKey).toString("base64url");
  return `/api/rewards/admob-ssv?${q}&signature=${sign ? sig : "AAAA"}&key_id=1`;
};

test("rewards: status for a new device", async () => {
  const d = dev("rw");
  const res = await request(app).get(`/api/rewards/status?device_id=${d}`).expect(200);
  assert.deepEqual(
    { t: res.body.tokens, r: res.body.reward_tokens, l: res.body.daily_limit, w: res.body.watched_today, rem: res.body.remaining },
    { t: 100, r: 10, l: 5, w: 0, rem: 5 }
  );
  await request(app).get("/api/rewards/status").expect(400);
});

test("rewards: signed callback pays 10, a replay is not paid twice", async () => {
  const d = dev("rw");
  const a = await request(app).get(ssvUrl(d, "tx-1")).expect(200);
  assert.equal(a.body.granted, true);
  assert.equal(a.body.tokens, 110);
  assert.equal(a.body.remaining, 4);
  const replay = await request(app).get(ssvUrl(d, "tx-1")).expect(200);
  assert.equal(replay.body.granted, false);
  assert.equal(replay.body.reason, "DUPLICATE");
  assert.equal(replay.body.tokens, 110);
  assert.equal(replay.body.watched_today, 1);
});

test("rewards: max 5 ads a day, the 6th is not paid", async () => {
  const d = dev("rw");
  await Promise.all([1, 2, 3, 4, 5, 6, 7].map((i) => request(app).get(ssvUrl(d, `lim-${d}-${i}`)).expect(200))); // concurrent
  const st = await request(app).get(`/api/rewards/status?device_id=${d}`).expect(200);
  assert.equal(st.body.watched_today, 5);
  assert.equal(st.body.remaining, 0);
  assert.equal(st.body.tokens, 100 + 50); // exactly 5 x 10
  const late = await request(app).get(ssvUrl(d, `lim-${d}-late`)).expect(200);
  assert.equal(late.body.granted, false);
  assert.equal(late.body.reason, "LIMIT");
  assert.equal(late.body.tokens, 150);
});

test("rewards: forged / unsigned callbacks are refused", async () => {
  const d = dev("rw");
  await request(app).get(ssvUrl(d, "forged", { sign: false })).expect(403);
  await request(app).get(`/api/rewards/admob-ssv?user_id=${d}&transaction_id=x`).expect(403);
  const tampered = ssvUrl(d, "tamper").replace(`user_id=${d}`, "user_id=someone-else");
  await request(app).get(tampered).expect(403);
  const st = await request(app).get(`/api/rewards/status?device_id=${d}`).expect(200);
  assert.equal(st.body.tokens, 100);
});

test("rewards: client claim works only in REWARD_MODE=client, max 5 a day", async () => {
  const d = dev("rw");
  await request(app).post("/api/rewards/claim").send({ device_id: d }).expect(403);
  process.env.REWARD_MODE = "client";
  const first = await request(app).post("/api/rewards/claim").send({ device_id: d }).expect(200);
  assert.equal(first.body.tokens, 110); // +10
  assert.equal(first.body.remaining, 4);
  await request(app).post("/api/rewards/claim").send({}).expect(400);
  try {
    for (let i = 0; i < 4; i++) await request(app).post("/api/rewards/claim").send({ device_id: d }).expect(200);
    const sixth = await request(app).post("/api/rewards/claim").send({ device_id: d }).expect(429);
    assert.equal(sixth.body.code, "DAILY_REWARD_LIMIT");
    assert.equal(sixth.body.tokens, 150);
    const st = await request(app).get(`/api/rewards/status?device_id=${d}`).expect(200);
    assert.equal(st.body.remaining, 0);
  } finally {
    process.env.REWARD_MODE = "admob_ssv";
  }
});

// ---- AI Photography (prime): 1-2 photos + style text ----

test("ai-photography-prime sends both photos and the style text", async () => {
  received.length = 0;
  const res = await request(app).post("/api/ai-photography-prime").field("device_id", dev())
    .field("style_title", "Classic Monochrome Portrait").field("style_desc", "A timeless black-and-white portrait")
    .attach("image", PNG, "a.png").attach("image", PNG, "b.png").expect(200);
  assert.equal(res.body.tokens, 100 - 30);
  assert.equal(received[0].path, "/api/image/effects/ai-photography-prime");
  assert.deepEqual(received[0].files, ["image", "image"]);
  assert.equal(received[0].fields.style_title, "Classic Monochrome Portrait");
  assert.equal(received[0].fields.style_desc, "A timeless black-and-white portrait");
});

test("ai-photography-prime: one photo ok, style required, max 2 photos, long text truncated", async () => {
  received.length = 0;
  await request(app).post("/api/ai-photography-prime").field("device_id", dev())
    .field("style_title", "x".repeat(600)).field("style_desc", "y")
    .attach("image", PNG, "a.png").expect(200);
  assert.equal(received[0].fields.style_title.length, 500);

  const noStyle = await request(app).post("/api/ai-photography-prime").field("device_id", dev())
    .field("style_title", "only title").attach("image", PNG, "a.png").expect(400);
  assert.match(noStyle.body.error, /style_desc/);
  await request(app).post("/api/ai-photography-prime").field("device_id", dev()).field("style_title", "t").field("style_desc", "d")
    .attach("image", PNG, "a.png").attach("image", PNG, "b.png").attach("image", PNG, "c.png").expect(400);
});

// ---- admin panel ----

const adminLogin = async () => {
  const { body } = await request(app).post("/admin/api/login").send({ password: "secret-pw" }).expect(200);
  return { Authorization: `Bearer ${body.token}` };
};

test("admin needs a login", async () => {
  await request(app).get("/admin/api/templates").expect(401);
  await request(app).post("/admin/api/login").send({ password: "wrong" }).expect(401);
  await request(app).get("/admin/index.html").expect(200);
});

test("images: the page is split into paid / unpaid by is_paid, no data array", async () => {
  const auth = await adminLogin();
  const list = await request(app).get("/api/images?category=ai_body_beauty").expect(200);
  assert.deepEqual(Object.keys(list.body).sort(), ["pagination", "paid", "unpaid"]);
  assert.equal(list.body.data, undefined);
  assert.deepEqual(list.body.paid, []);
  assert.equal(list.body.unpaid.length, 6);
  assert.ok(list.body.unpaid.every((t) => t.is_paid === false)); // everything starts unpaid

  await request(app).put("/admin/api/templates/red_lip_gloss").set(auth).send({ is_paid: true }).expect(200);
  try {
    const after = await request(app).get("/api/images?category=ai_body_beauty").expect(200);
    assert.deepEqual(after.body.paid.map((t) => t.id), ["red_lip_gloss"]);
    assert.equal(after.body.unpaid.length, 5);
    assert.ok(!after.body.unpaid.some((t) => t.id === "red_lip_gloss"));
    const one = await request(app).get("/api/images/red_lip_gloss").expect(200);
    assert.equal(one.body.data.is_paid, true);

    // the split follows the page: limit=2 -> 2 templates in total, split across paid + unpaid
    const page = await request(app).get("/api/images?category=ai_body_beauty&limit=2").expect(200);
    assert.equal(page.body.paid.length + page.body.unpaid.length, 2);
    assert.equal(page.body.pagination.limit, 2);
  } finally {
    await request(app).put("/admin/api/templates/red_lip_gloss").set(auth).send({ is_paid: false }).expect(200);
  }
});

test("admin: prompt fields exist only for the APIs that take them", async () => {
  const auth = await adminLogin();
  const { body } = await request(app).get("/admin/api/features").set(auth).expect(200);
  const photography = body.data.find((f) => f.id === "ai_photography_prime");
  assert.deepEqual(photography.params.map((p) => [p.name, p.type]), [["style_title", "text"], ["style_desc", "textarea"]]);
  assert.equal(photography.num_inputs, 2);
  assert.deepEqual(body.data.find((f) => f.id === "waist_slimming").params, []);
});

test("admin: category + prompt template with the preview stored in DigitalOcean Spaces", async () => {
  Object.assign(process.env, {
    DO_SPACES_KEY: "key", DO_SPACES_SECRET: "secret", DO_SPACES_ENDPOINT: fakeUrl,
    DO_SPACES_BUCKET: "bkt", DO_SPACES_PATH_STYLE: "true",
  });
  try {
    const auth = await adminLogin();
    await request(app).post("/admin/api/categories").set(auth).send({ id: "retro", name: "Retro", subTitle: "Old school" }).expect(201);
    await request(app).post("/admin/api/categories").set(auth).send({ id: "retro", name: "dup" }).expect(409);

    await request(app).post("/admin/api/templates").set(auth).send({
      id: "retro_portrait", name: "Retro Portrait", category: "retro", feature: "ai_photography_prime", 
      options: { style_title: "Retro Portrait", style_desc: "1970s film look, warm grain" },
    }).expect(201);
    // prompt fields are validated against the API; an API without prompt fields refuses them
    await request(app).post("/admin/api/templates").set(auth).send({ id: "x1", name: "x", category: "retro", feature: "waist_slimming", options: { style_title: "nope" } }).expect(400);
    await request(app).post("/admin/api/templates").set(auth).send({ id: "x2", name: "x", category: "retro", feature: "ai_photography_prime", options: { style_title: "t".repeat(501) } }).expect(400);
    await request(app).post("/admin/api/templates").set(auth).send({ id: "x3", name: "x", category: "nope", feature: "waist_slimming" }).expect(400);

    spacesCalls.length = 0;
    const up = await request(app).post("/admin/api/templates/retro_portrait/preview").set(auth).attach("image", PNG, "x.png").expect(200);
    assert.equal(spacesCalls.length, 1);
    assert.equal(spacesCalls[0].method, "PUT");
    assert.match(spacesCalls[0].url, /^\/bkt\/templates\/retro_portrait-[a-z0-9]+\.png$/);
    assert.equal(spacesCalls[0].acl, "public-read");
    assert.equal(up.body.preview_url, `${fakeUrl}${spacesCalls[0].url}`);

    // the app gets the Spaces URL untouched, the preset prompt stays server-side, no prompt is asked from the app
    const one = await request(app).get("/api/images/retro_portrait").expect(200);
    assert.equal(one.body.data.preview_url, up.body.preview_url);
    assert.equal(one.body.data.options, undefined);
    assert.deepEqual(one.body.data.fields, []);
    assert.equal(one.body.data.num_inputs, 2);
    const cats = await request(app).get("/api/categories").expect(200);
    assert.equal(cats.body.data.find((c) => c.id === "retro").imageCount, 1);

    // generating uses the preset prompt and the image price (30)
    received.length = 0;
    const res = await request(app).post("/api/templates/retro_portrait/generate").field("device_id", dev()).attach("image", PNG, "p.png").expect(200);
    assert.equal(received[0].path, "/api/image/effects/ai-photography-prime");
    assert.equal(received[0].fields.style_title, "Retro Portrait");
    assert.equal(received[0].fields.style_desc, "1970s film look, warm grain");
    assert.equal(res.body.tokens, 100 - 30);

    // replacing the preview deletes the old file from the Space; deleting the template deletes the last one
    spacesCalls.length = 0;
    await request(app).post("/admin/api/templates/retro_portrait/preview").set(auth).attach("image", PNG, "y.png").expect(200);
    assert.deepEqual(spacesCalls.map((c) => c.method), ["PUT", "DELETE"]);
    spacesCalls.length = 0;
    await request(app).delete("/admin/api/templates/retro_portrait").set(auth).expect(200);
    assert.deepEqual(spacesCalls.map((c) => c.method), ["DELETE"]);
    await request(app).delete("/admin/api/categories/retro").set(auth).expect(200);
  } finally {
    for (const k of ["DO_SPACES_KEY", "DO_SPACES_SECRET", "DO_SPACES_ENDPOINT", "DO_SPACES_BUCKET", "DO_SPACES_PATH_STYLE"]) delete process.env[k];
  }
});

test("admin: a prompt left empty is asked from the app; hidden templates disappear", async () => {
  const auth = await adminLogin();
  await request(app).post("/admin/api/templates").set(auth).send({
    id: "custom_style", name: "Custom Style", category: "ai_photography", feature: "ai_photography_prime", options: { style_title: "" },
  }).expect(201);
  const one = await request(app).get("/api/images/custom_style").expect(200);
  assert.deepEqual(one.body.data.fields, ["style_title", "style_desc"]);

  received.length = 0;
  await request(app).post("/api/templates/custom_style/generate").field("device_id", dev())
    .field("style_title", "Mine").field("style_desc", "Typed in the app").attach("image", PNG, "p.png").expect(200);
  assert.equal(received[0].fields.style_title, "Mine");
  await request(app).post("/api/templates/custom_style/generate").field("device_id", dev()).attach("image", PNG, "p.png").expect(400); // prompt missing

  await request(app).put("/admin/api/templates/custom_style").set(auth).send({ active: false }).expect(200);
  await request(app).get("/api/images/custom_style").expect(404);
  await request(app).post("/api/templates/custom_style/generate").field("device_id", dev()).attach("image", PNG, "p.png").expect(404);
  await request(app).delete("/admin/api/templates/custom_style").set(auth).expect(200);
});
