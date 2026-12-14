import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import { computeEntitlement } from "../src/quota/entitlement.js";
import { detectCountry } from "../src/quota/country.js";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
const at = (date) => new Date(`${date}T12:00:00Z`);
let seq = 0;
const dev = () => `q-${++seq}`;

// ======================= pure rule: no database =======================
const rule = (day_limits, after_limit, enabled = true) => ({ enabled, day_limits, ...(after_limit === undefined ? {} : { after_limit }) });
const seen = (date, legacy = false) => ({ first_seen_date: date, legacy });
const ent = (user, policy, today, fb = null, legacy = null) => computeEntitlement(user, policy, today, fb, legacy);

test("rule: US user follows a 6-day schedule, then after_limit", () => {
  const us = rule([6, 5, 4, 3, 2, 1], 8);
  const days = ["2030-01-10", "2030-01-11", "2030-01-12", "2030-01-13", "2030-01-14", "2030-01-15", "2030-01-16"];
  assert.deepEqual(days.map((d) => ent(seen("2030-01-10"), us, d).limit), [6, 5, 4, 3, 2, 1, 8]);
  assert.equal(ent(seen("2030-01-10"), us, "2030-01-12").phase, "onboarding");
  assert.equal(ent(seen("2030-01-10"), us, "2030-01-12").day, 3);
  assert.equal(ent(seen("2030-01-10"), us, "2030-02-20").phase, "ongoing");
});

test("rule: 3-day and 10-day schedules, day numbers are calendar days", () => {
  const three = rule([5, 5, 5], 1);
  assert.equal(ent(seen("2030-01-10"), three, "2030-01-12").limit, 5);
  assert.equal(ent(seen("2030-01-10"), three, "2030-01-13").limit, 1);
  const ten = rule(Array.from({ length: 10 }, (_, i) => 10 - i), 2);
  assert.equal(ent(seen("2030-01-10"), ten, "2030-01-19").limit, 1);
  assert.equal(ent(seen("2030-01-10"), ten, "2030-01-20").limit, 2);
  assert.equal(ent(seen("2030-01-31"), three, "2030-02-02").day, 3); // across a month end
});

test("rule: unlimited on one day only, unlimited after, unset after keeps the last day", () => {
  const r = rule([3, null, 3], null);
  assert.equal(ent(seen("2030-01-10"), r, "2030-01-11").limit, null);
  assert.equal(ent(seen("2030-01-10"), r, "2030-01-11").phase, "unlimited");
  assert.equal(ent(seen("2030-01-10"), r, "2030-01-10").limit, 3);
  assert.equal(ent(seen("2030-01-10"), r, "2030-01-13").limit, null); // after_limit unlimited
  const old = rule([6, 4, 2]); // no after_limit stored
  assert.equal(ent(seen("2030-01-10"), old, "2030-03-01").limit, 2);
});

test("rule: limit 0 blocks, no rule / paused rule use the fallback, legacy users are never scheduled", () => {
  assert.equal(ent(seen("2030-01-10"), rule([0, 3], 3), "2030-01-10").limit, 0);
  assert.deepEqual(ent(seen("2030-01-10"), null, "2030-01-10", 7), { limit: 7, phase: "standard", day: 1 });
  assert.equal(ent(seen("2030-01-10"), null, "2030-01-10", null).limit, null);
  assert.equal(ent(seen("2030-01-10"), rule([1], 1, false), "2030-01-10", 9).limit, 9);
  assert.equal(ent(seen("2030-01-10", true), rule([1], 1), "2030-01-10", 9).limit, null); // legacy: unlimited by default
  assert.equal(ent(seen("2030-01-10", true), rule([1], 1), "2030-01-10", 9, 4).limit, 4); // or the flat legacy limit
});

test("country detection order: CDN header, then IP, then the body", () => {
  const req = (headers, ip, body) => ({ headers, get: (h) => headers[h.toLowerCase()], ip, body });
  assert.equal(detectCountry(req({ "cf-ipcountry": "de" }, "8.8.8.8", { country: "FR" })), "DE");
  assert.equal(detectCountry(req({ "cf-ipcountry": "XX" }, "8.8.8.8", { country: "FR" })), "US"); // XX ignored -> IP
  assert.equal(detectCountry(req({ "cf-ipcountry": "T1" }, "::ffff:8.8.8.8", {})), "US");
  assert.equal(detectCountry(req({}, "127.0.0.1", { country: "fr" })), "FR");
  assert.equal(detectCountry(req({}, "127.0.0.1", { country: "France" })), null);
  assert.equal(detectCountry(req({}, "", {})), null);
});

// ======================= with a database =======================
let mongod, app, quota, Usage, QuotaPolicy, DailyUsage, auth;
const fakeReq = (country, body = {}) => ({ headers: country ? { "cf-ipcountry": country } : {}, get: (h) => (country && h.toLowerCase() === "cf-ipcountry" ? country : undefined), ip: "", body });

before(async () => {
  mongod = await MongoMemoryServer.create();
  Object.assign(process.env, {
    MONGODB_URI: mongod.getUri("quota-test"), WELCOME_TOKENS: "100", MOCK_AI: "false", AILAB_API_KEY: "k",
    ADMIN_PASSWORD: "pw", QUOTA_TZ: "UTC",
  });
  await (await import("../src/db.js")).connectDB();
  await (await import("../src/catalog.js")).seedCatalog();
  quota = await import("../src/quota/service.js");
  Usage = (await import("../src/models/Usage.js")).default;
  QuotaPolicy = (await import("../src/models/QuotaPolicy.js")).default;
  DailyUsage = (await import("../src/models/DailyUsage.js")).default;
  await quota.initQuota();
  app = (await import("../src/app.js")).createApp();
  const { body } = await request(app).post("/admin/api/login").send({ password: "pw" }).expect(200);
  auth = { Authorization: `Bearer ${body.token}` };
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

const putRule = (country, body) => request(app).put(`/admin/api/policies/${country}`).set(auth).send(body);
/** Reserves until refused; returns how many succeeded. */
async function spendAll(device, req, now, max = 50) {
  let ok = 0;
  while (ok < max && (await quota.reserve(device, req, now)).ok) ok++;
  return ok;
}

test("a US user follows the admin's schedule day by day, then after_limit", async () => {
  await putRule("US", { enabled: true, day_limits: [6, 4, 3], after_limit: 2 }).expect(200);
  const d = dev();
  const day = (n) => at(`2030-02-${String(9 + n).padStart(2, "0")}`);
  assert.equal(await spendAll(d, fakeReq("US"), day(1)), 6);
  assert.equal(await spendAll(d, fakeReq("US"), day(2)), 4);
  assert.equal(await spendAll(d, fakeReq("US"), day(3)), 3);
  assert.equal(await spendAll(d, fakeReq("US"), day(4)), 2);
  assert.equal(await spendAll(d, fakeReq("US"), day(9)), 2);
  const v = (await quota.reserve(d, fakeReq("US"), day(4))).view;
  assert.equal(v.phase, "ongoing");
  assert.equal(v.day, 4);
});

test("admin edits apply on the next request; shortening a schedule mid-way works", async () => {
  await putRule("GB", { day_limits: [5, 5, 5, 5, 5], after_limit: 1 }).expect(200);
  const d = dev();
  await quota.reserve(d, fakeReq("GB"), at("2030-03-01"));
  assert.equal(await spendAll(d, fakeReq("GB"), at("2030-03-03")), 5); // day 3 of 5
  await putRule("GB", { day_limits: [5, 5], after_limit: 9 }).expect(200); // now day 3 is "after"
  assert.equal(await spendAll(d, fakeReq("GB"), at("2030-03-04"), 20), 9);
  await putRule("GB", { enabled: false, day_limits: [1], after_limit: 1 }).expect(200); // paused -> fallback (unlimited)
  assert.equal(await spendAll(d, fakeReq("GB"), at("2030-03-05"), 15), 15);
});

test("DEFAULT rule covers other countries; no rule at all falls back to the admin's 'other countries' limit", async () => {
  await putRule("DEFAULT", { day_limits: [2], after_limit: 2 }).expect(200);
  assert.equal(await spendAll(dev(), fakeReq("BR"), at("2030-04-01")), 2);
  await request(app).delete("/admin/api/policies/DEFAULT").set(auth).expect(200);
  assert.equal(await spendAll(dev(), fakeReq("BR"), at("2030-04-01"), 12), 12); // unlimited
  await request(app).put("/admin/api/settings/fallback").set(auth).send({ limit: 3 }).expect(200);
  assert.equal(await spendAll(dev(), fakeReq("BR"), at("2030-04-01")), 3);
  assert.equal((await request(app).get("/admin/api/settings").set(auth)).body.fallback_daily_limit, 3);
  await request(app).put("/admin/api/settings/fallback").set(auth).send({ limit: "unlimited" }).expect(200);
});

test("limit 0 blocks the day and counts nothing", async () => {
  await putRule("JP", { day_limits: [0, 2], after_limit: 2 }).expect(200);
  const d = dev();
  assert.equal((await quota.reserve(d, fakeReq("JP"), at("2030-05-01"))).ok, false);
  assert.equal(await DailyUsage.countDocuments({ device_id: d }), 0); // no counter was created
  assert.equal(await spendAll(d, fakeReq("JP"), at("2030-05-02")), 2);
});

test("country is fixed at first sight and only ever filled in", async () => {
  const d = dev();
  await quota.ensureUser(d, fakeReq("US"), at("2030-06-01"));
  await quota.ensureUser(d, fakeReq("DE"), at("2030-06-02"));
  assert.equal((await Usage.findOne({ device_id: d }).lean()).country, "US");
  const unknown = dev();
  await quota.ensureUser(unknown, fakeReq(null), at("2030-06-01"));
  assert.equal((await Usage.findOne({ device_id: unknown }).lean()).country, undefined);
  await quota.ensureUser(unknown, fakeReq("FR"), at("2030-06-02"));
  assert.equal((await Usage.findOne({ device_id: unknown }).lean()).country, "FR");
  assert.equal((await Usage.findOne({ device_id: unknown }).lean()).first_seen_date, "2030-06-01"); // day 1 never moves
});

test("users that existed before the quota system are legacy: no schedule", async () => {
  await putRule("IT", { day_limits: [1], after_limit: 1 }).expect(200);
  const old = dev();
  await Usage.collection.insertOne({ device_id: old, tokens: 40, welcome_granted_at: new Date("2020-01-01") }); // prior usage record
  assert.equal(await spendAll(old, fakeReq("IT"), at("2030-07-01"), 10), 10); // unlimited
  assert.equal((await Usage.findOne({ device_id: old }).lean()).legacy, true);
  assert.equal(await spendAll(dev(), fakeReq("IT"), at("2030-07-01"), 10), 1); // a new user is limited
  process.env.LEGACY_DAILY_LIMIT = "4";
  try { assert.equal(await spendAll(old, fakeReq("IT"), at("2030-07-02"), 10), 4); } finally { delete process.env.LEGACY_DAILY_LIMIT; }
});

test("40 concurrent requests never exceed the limit", async () => {
  await putRule("NL", { day_limits: [6], after_limit: 6 }).expect(200);
  for (const device of [dev(), dev(), dev()]) {
    const results = await Promise.all(Array.from({ length: 40 }, () => quota.reserve(device, fakeReq("NL"), at("2030-08-01"))));
    assert.equal(results.filter((r) => r.ok).length, 6);
    assert.equal((await DailyUsage.findOne({ device_id: device, date: "2030-08-01" }).lean()).count, 6);
  }
  const free = dev(); // unlimited users are counted exactly too
  await putRule("NL", { enabled: false, day_limits: [6], after_limit: 6 }).expect(200);
  await Promise.all(Array.from({ length: 25 }, () => quota.reserve(free, fakeReq("NL"), at("2030-08-01"))));
  assert.equal((await DailyUsage.findOne({ device_id: free, date: "2030-08-01" }).lean()).count, 25);
});

test("generation: over the limit -> 429 DAILY_QUOTA_EXCEEDED, failures are released", async () => {
  await putRule("CA", { day_limits: [2], after_limit: 2 }).expect(200);
  const d = dev();
  const gen = () => request(app).post("/api/templates/waist_slimming/generate").set("CF-IPCountry", "CA").field("device_id", d);

  // a request that fails validation (no image) costs nothing
  await gen().expect(400);
  await gen().expect(400);
  const st1 = await request(app).get(`/api/quota/status?device_id=${d}`).set("CF-IPCountry", "CA").expect(200);
  assert.equal(st1.body.used, 0);
  assert.equal(st1.body.remaining, 2);

  process.env.MOCK_AI = "true"; // success path without calling AILab
  try {
    const a = await gen().attach("image", PNG, "p.png").expect(200);
    assert.equal(a.body.daily_limit, 2);
    assert.equal(a.body.remaining, 1);
    assert.equal(a.body.phase, "onboarding");
    assert.equal(a.body.day, 1);
    assert.equal(a.body.country, "CA");
    assert.equal(a.body.unlimited, false);
    await gen().attach("image", PNG, "p.png").expect(200);
    const over = await gen().attach("image", PNG, "p.png").expect(429);
    assert.equal(over.body.code, "DAILY_QUOTA_EXCEEDED");
    assert.deepEqual(
      { l: over.body.daily_limit, u: over.body.used, r: over.body.remaining, ph: over.body.phase, d: over.body.day },
      { l: 2, u: 2, r: 0, ph: "onboarding", d: 1 }
    );
    assert.match(over.body.resets_at, /^\d{4}-\d\d-\d\dT00:00:00\.000Z$/);
    assert.ok(Date.parse(over.body.resets_at) > Date.now());
  } finally { process.env.MOCK_AI = "false"; }
  // tokens were only taken for the two successful generations (100 - 60)
  const bal = await request(app).get(`/api/quota/status?device_id=${d}`).expect(200);
  assert.equal(bal.body.tokens, 40);
});

test("not enough tokens releases the quota unit", async () => {
  await putRule("SE", { day_limits: [5], after_limit: 5 }).expect(200);
  const d = dev();
  process.env.MOCK_AI = "true";
  try {
    const gen = () => request(app).post("/api/templates/waist_slimming/generate").set("CF-IPCountry", "SE").field("device_id", d).attach("image", PNG, "p.png");
    await gen().expect(200); await gen().expect(200); await gen().expect(200); // 90 tokens
    const poor = await gen().expect(402);
    assert.equal(poor.body.code, "INSUFFICIENT_TOKENS");
    assert.equal(poor.body.used, 3); // the 4th unit was released
  } finally { process.env.MOCK_AI = "false"; }
});

test("quota status never consumes, registers a first-time device and starts its day 1", async () => {
  const d = dev();
  const a = await request(app).get(`/api/quota/status?device_id=${d}`).set("CF-IPCountry", "SE").expect(200);
  const b = await request(app).get(`/api/quota/status?device_id=${d}`).set("CF-IPCountry", "SE").expect(200);
  assert.equal(a.body.used, 0);
  assert.equal(b.body.used, 0);
  assert.equal(a.body.tokens, 100);
  assert.equal((await Usage.findOne({ device_id: d }).lean()).first_seen_date, quota.todayIn());
  const reg = await request(app).post("/api/register-device").send({ device_id: dev(), country: "SE" }).expect(200);
  assert.equal(reg.body.daily_limit, 5); // SE rule, day 1
  await request(app).get("/api/quota/status").expect(400);
});

test("unlimited users keep numeric fields (999999) for older apps", async () => {
  const d = dev();
  const v = await request(app).get(`/api/quota/status?device_id=${d}`).set("CF-IPCountry", "ZZ").expect(200);
  assert.equal(v.body.unlimited, true);
  assert.equal(v.body.phase, "unlimited");
  assert.equal(v.body.daily_limit, 999999);
  assert.equal(v.body.remaining, 999999);
});

// ---- admin API ----
test("admin: rule validation (1-90 days, 0-1000 or unlimited, country code)", async () => {
  await putRule("FR", { day_limits: [] }).expect(400);
  await putRule("FR", { day_limits: Array(91).fill(1) }).expect(400);
  await putRule("FR", { day_limits: [1001] }).expect(400);
  await putRule("FR", { day_limits: [-1] }).expect(400);
  await putRule("FR", { day_limits: [1.5] }).expect(400);
  await putRule("FR", { day_limits: ["x"] }).expect(400);
  await putRule("FR", { day_limits: [1], after_limit: 5000 }).expect(400);
  await putRule("France", { day_limits: [1] }).expect(400);
  await putRule("FR", { day_limits: Array(90).fill(1000), after_limit: null }).expect(200);
  const one = await request(app).get("/admin/api/policies/fr").set(auth).expect(200);
  assert.equal(one.body.data.day_limits.length, 90);
  assert.equal(one.body.data.after_limit, null);
  await putRule("FR", { day_limits: [1, null, 3] }).expect(200); // after_limit omitted = last day keeps applying
  assert.equal((await request(app).get("/admin/api/policies/FR").set(auth)).body.data.after_limit, undefined);
  await request(app).delete("/admin/api/policies/FR").set(auth).expect(200);
  await request(app).delete("/admin/api/policies/FR").set(auth).expect(404);
});

test("admin: login limits, tampered / missing token", async () => {
  await request(app).get("/admin/api/overview").expect(401);
  await request(app).get("/admin/api/overview").set({ Authorization: `Bearer ${auth.Authorization.slice(7)}x` }).expect(401);
  const [exp] = auth.Authorization.slice(7).split(".");
  await request(app).get("/admin/api/overview").set({ Authorization: `Bearer ${exp}.AAAA` }).expect(401);
  await request(app).get("/admin/api/overview").set({ Authorization: `Bearer ${Date.now() - 1000}.AAAA` }).expect(401);
  await request(app).post("/admin/api/login").send({ password: "nope" }).expect(401);
  process.env.ADMIN_USERNAME = "boss";
  try {
    await request(app).post("/admin/api/login").send({ password: "pw" }).expect(401);
    await request(app).post("/admin/api/login").send({ username: "boss", password: "pw" }).expect(200);
  } finally { delete process.env.ADMIN_USERNAME; }
});

test("admin: overview, users list (search is escaped), delete user restarts at day 1", async () => {
  const ov = (await request(app).get("/admin/api/overview").set(auth).expect(200)).body;
  assert.equal(ov.trend.length, 7);
  assert.ok(ov.active_rules >= 1);
  assert.ok(ov.new_users_today >= 1);
  assert.ok(ov.usage_today >= 0);

  const d = dev();
  await putRule("ES", { day_limits: [3, 2], after_limit: 1 }).expect(200);
  await request(app).get(`/api/quota/status?device_id=${d}`).set("CF-IPCountry", "ES").expect(200);
  await quota.reserve(d, fakeReq("ES"));
  const list = (await request(app).get(`/admin/api/users?search=${d}`).set(auth).expect(200)).body;
  assert.equal(list.total, 1);
  assert.deepEqual(
    { c: list.data[0].country, s: list.data[0].stage.phase, day: list.data[0].stage.day, of: list.data[0].stage.of, used: list.data[0].used_today, lim: list.data[0].stage.limit },
    { c: "ES", s: "onboarding", day: 1, of: 2, used: 1, lim: 3 }
  );
  assert.equal((await request(app).get("/admin/api/users?search=.*").set(auth).expect(200)).body.total, 0); // regex is escaped
  assert.ok((await request(app).get("/admin/api/users?country=ES&type=new").set(auth)).body.total >= 1);
  const existing = (await request(app).get("/admin/api/users?type=existing&search=q-").set(auth)).body; // the legacy user made above
  assert.equal(existing.total, 1);
  assert.equal(existing.data[0].legacy, true);

  await request(app).delete(`/admin/api/users/${d}`).set(auth).expect(200);
  await request(app).delete(`/admin/api/users/${d}`).set(auth).expect(404);
  assert.equal(await DailyUsage.countDocuments({ device_id: d }), 0);
  const back = await request(app).get(`/api/quota/status?device_id=${d}`).set("CF-IPCountry", "ES").expect(200);
  assert.equal(back.body.day, 1);
  assert.equal(back.body.used, 0);
});
