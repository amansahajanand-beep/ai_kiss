import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";

// PNG signature + padding: passes the magic-byte check.
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);

let fake, fakeUrl, mongod, app;
const received = []; // what the fake AILab got: { path, apiKey, fields, files }
let failNext = false;
let seq = 0;
const dev = (p = "dev") => `${p}-${++seq}`; // a fresh device (25 welcome tokens) per request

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
      res.setHeader("content-type", "application/json");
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
    WELCOME_TOKENS: "25",
    CDN_BASE_URL: "https://cdn.example.com",
    MOCK_AI: "false",
  });
  const { connectDB } = await import("../src/db.js");
  await connectDB();
  const { createApp } = await import("../src/app.js");
  app = createApp();
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
  await new Promise((r) => fake.close(r));
});

// ---- catalog ----

test("category lists the 6 features", async () => {
  const cats = await request(app).get("/api/categories").expect(200);
  assert.deepEqual(cats.body.data, [
    { id: "ai_body_beauty", name: "AI Body & Beauty", subTitle: "Enhance, reshape and restyle your photos", imageCount: 6 },
  ]);

  const list = await request(app).get("/api/images?category=ai_body_beauty").expect(200);
  assert.equal(list.body.pagination.totalCount, 6);
  assert.deepEqual(list.body.data.map((t) => t.name), [
    "AI Butt Enhancement", "Try on Clothes Pro", "AI Breast Expansion",
    "AI Lip Bite Expressions", "AI Red Lip Gloss", "AI Waist Slimming",
  ]);
  assert.match(list.body.data[0].preview_url, /^https:\/\/cdn\.example\.com\/templates\//);
  assert.equal(list.body.data[0].provider_path, undefined); // internal detail stays internal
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
    const price = route === "/api/lip-bite-expressions" ? 15 : 10;
    assert.equal(res.body.tokens, 25 - price);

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
  assert.equal(bal.body.tokens, 25);
});

// ---- tokens ----

test("welcome tokens once, charge per feature, 402 when out", async () => {
  const reg = await request(app).post("/api/register-device").send({ device_id: "d-tok" }).expect(200);
  assert.equal(reg.body.tokens, 25);

  // 10 + 10 = 20 spent, 5 left; the third (10) is refused.
  const a = await request(app).post("/api/waist-slimming").field("device_id", "d-tok").attach("image", PNG, "p.png").expect(200);
  assert.equal(a.body.tokens, 15);
  await request(app).post("/api/red-lip-gloss").field("device_id", "d-tok").attach("image", PNG, "p.png").expect(200);
  const c = await request(app).post("/api/butt-enhancement").field("device_id", "d-tok").attach("image", PNG, "p.png").expect(402);
  assert.equal(c.body.code, "INSUFFICIENT_TOKENS");
  assert.equal(c.body.tokens, 5);
  assert.equal(c.body.required, 10);

  const again = await request(app).post("/api/register-device").send({ device_id: "d-tok" }).expect(200);
  assert.equal(again.body.tokens, 5); // never granted twice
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
