"use strict";
/* AI Effects admin: vanilla JS, no build step. DOM is built with element creation / textContent only. */
const app = document.getElementById("app");
let token = sessionStorage.getItem("admin_token") || "";
let tab = "overview";
let meta = { features: [], categories: [], templates: [], storage: "local" };

const CODES = "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(" ");
const regionNames = (() => { try { return new Intl.DisplayNames(["en"], { type: "region" }); } catch { return null; } })();
const countryName = (c) => (c === "DEFAULT" ? "All other countries" : (regionNames && c ? regionNames.of(c) : c) || c || "Unknown");

// ---------- helpers ----------
const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else if (v !== undefined && v !== null && v !== false) { try { el[k] = v; } catch { el.setAttribute(k, v); } } // e.g. input.list is read-only
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
  return el;
};
const realPreview = (u) => (u && !/^https?:\/\/YOUR-CDN\//i.test(u) ? u : "");
// Preview thumbnail; a missing file shows "no image" instead of a broken icon.
const thumb = (url, cls) => {
  const u = realPreview(url);
  if (!u) return h("span", { class: "hint" }, "no image");
  const img = h("img", { src: u, alt: "", class: cls || "" });
  img.addEventListener("error", () => img.replaceWith(h("span", { class: "hint" }, "no image")));
  return img;
};
// replaceChildren that skips false/null (conditional elements)
const fill = (root, ...kids) => root.replaceChildren(...kids.flat().filter(Boolean));
const fmt = (n) => (n === null || n === undefined ? "-" : Number(n).toLocaleString());

const toasts = h("div", { class: "toasts" });
document.body.append(toasts);
function toast(text, kind = "ok") {
  const t = h("div", { class: "toast " + kind }, text);
  toasts.append(t);
  setTimeout(() => t.remove(), kind === "err" ? 6000 : 3000);
}

async function api(method, url, body) {
  const isForm = body instanceof FormData;
  const res = await fetch("/admin/api" + url, {
    method,
    headers: { ...(token ? { Authorization: "Bearer " + token } : {}), ...(body && !isForm ? { "Content-Type": "application/json" } : {}) },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && token) { logout(); throw new Error("Session expired, please log in again"); }
  if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : data.error?.message || "Request failed");
  return data;
}
const guard = async (fn, okMsg) => { try { const r = await fn(); if (okMsg) toast(okMsg); return r; } catch (e) { toast(e.message, "err"); return undefined; } };

function logout() { token = ""; sessionStorage.removeItem("admin_token"); render(); }

function skeleton(rows = 4) {
  return h("div", { class: "grid" }, Array.from({ length: rows }, () => h("div", { class: "skel", style: "height:64px" })));
}
const empty = (title, text) => h("div", { class: "empty card" }, h("b", {}, title), text);

function confirmBox(title, text, okLabel = "Delete") {
  return new Promise((resolve) => {
    const dlg = h("dialog", {});
    const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
    dlg.append(h("div", { class: "dlg" }, h("h3", {}, title), h("div", { class: "muted" }, text),
      h("div", { class: "foot" }, h("button", { onclick: () => done(false) }, "Cancel"), h("button", { class: "primary", style: "background:#dc2626;border-color:#dc2626", onclick: () => done(true) }, okLabel))));
    dlg.addEventListener("cancel", () => done(false));
    document.body.append(dlg);
    dlg.showModal();
  });
}

// ---------- shell ----------
const TABS = [["overview", "Overview"], ["limits", "Country limits"], ["users", "Users"], ["templates", "Templates"], ["categories", "Categories"]];
const views = { overview: overviewView, limits: limitsView, users: usersView, templates: templatesView, categories: categoriesView };

function render() {
  if (!token) { app.replaceChildren(loginView()); return; }
  const content = h("div", { class: "main" });
  app.replaceChildren(h("div", { class: "layout" },
    h("aside", { class: "side" }, h("div", { class: "brand" }, "AI Effects Admin"),
      ...TABS.map(([id, label]) => h("button", { class: "nav" + (tab === id ? " on" : ""), onclick: () => { tab = id; render(); } }, label)),
      h("div", { class: "grow" }), h("button", { class: "nav", onclick: logout }, "Log out")),
    content));
  content.append(skeleton());
  views[tab](content).catch((e) => { content.replaceChildren(h("div", { class: "banner err" }, e.message)); });
}

function loginView() {
  const user = h("input", { placeholder: "Username (if set)", autocomplete: "username" });
  const pw = h("input", { type: "password", placeholder: "Password", autocomplete: "current-password" });
  const err = h("div", { class: "err" });
  const go = async () => {
    err.textContent = "";
    try {
      token = (await api("POST", "/login", { username: user.value || undefined, password: pw.value })).token;
      sessionStorage.setItem("admin_token", token);
      render();
    } catch (e) { err.textContent = e.message; }
  };
  pw.addEventListener("keydown", (e) => e.key === "Enter" && go());
  return h("div", { class: "login card" }, h("h1", {}, "AI Effects Admin"), h("div", { class: "muted" }, "Log in to manage limits, templates and users."), user, pw, err, h("button", { class: "primary", onclick: go }, "Log in"));
}

const head = (title, ...actions) => h("div", { class: "head" }, h("h2", {}, title), ...actions);

// ---------- overview ----------
async function overviewView(root) {
  const o = await api("GET", "/overview");
  const max = Math.max(1, ...o.trend.map((t) => t.count));
  const stat = (label, n, sub) => h("div", { class: "card stat" }, h("div", { class: "l" }, label), h("div", { class: "n" }, fmt(n)), sub && h("div", { class: "s" }, sub));
  fill(root, 
    head("Overview", h("span", { class: "hint" }, `Today: ${o.today} (${o.timezone})`), h("button", { onclick: render }, "Refresh")),
    o.active_rules === 0 && h("div", { class: "banner warn" }, "No country limits are active yet, so new users are only limited by the “other countries” limit. ",
      h("button", { class: "sm", onclick: () => { tab = "limits"; render(); } }, "Set up limits")),
    h("div", { class: "grid g4", style: "margin-bottom:14px" },
      stat("New users today", o.new_users_today), stat("Still in their schedule", o.users_in_schedule, "inside their first days"),
      stat("Generations today", o.usage_today, `${fmt(o.active_users_today)} active users`), stat("Active rules", o.active_rules, `${o.total_rules} in total`)),
    h("div", { class: "grid g2" },
      h("div", { class: "card" }, h("h3", { style: "margin-bottom:10px" }, "Generations, last 7 days"),
        h("div", { class: "bars" }, o.trend.map((t) => h("div", { class: "bar", title: `${t.date}: ${t.count}` }, h("em", {}, fmt(t.count)), h("i", { style: `height:${Math.round((t.count / max) * 100)}%` }), h("span", {}, t.date.slice(5)))))),
      h("div", { class: "card" }, h("h3", { style: "margin-bottom:10px" }, "Top countries by new users (7 days)"),
        o.top_countries.length
          ? h("table", {}, h("tbody", {}, o.top_countries.map((c) => h("tr", {}, h("td", {}, h("span", { class: "cc" }, c.country || "?")), h("td", {}, countryName(c.country)), h("td", { style: "text-align:right" }, fmt(c.new_users))))))
          : h("div", { class: "muted" }, "No new users yet."))));
}

// ---------- country limits ----------
const bigLimit = (v) => (v === null ? "Unlimited" : String(v));

async function limitsView(root) {
  const [{ data: rules }, settings] = await Promise.all([api("GET", "/policies"), api("GET", "/settings")]);
  const reload = () => limitsView(root).catch((e) => toast(e.message, "err"));

  // "other countries" fallback limit
  const fbUnl = h("input", { type: "checkbox", checked: settings.fallback_daily_limit === null });
  const fbNum = h("input", { type: "number", min: 0, max: 1000, value: settings.fallback_daily_limit ?? "", style: "width:90px", disabled: fbUnl.checked });
  fbUnl.addEventListener("change", () => { fbNum.disabled = fbUnl.checked; });
  const fbErr = h("div", { class: "err" });
  const saveFb = () => {
    const v = fbUnl.checked ? "unlimited" : fbNum.value.trim();
    if (!fbUnl.checked && !/^\d{1,4}$/.test(v)) { fbErr.textContent = "Enter a whole number 0-1000, or tick Unlimited."; return; }
    fbErr.textContent = "";
    guard(() => api("PUT", "/settings/fallback", { limit: fbUnl.checked ? "unlimited" : Number(v) }), "Saved").then(reload);
  };
  const fallback = h("div", { class: "card", style: "margin-bottom:14px" },
    h("div", { class: "row sp" }, h("div", {}, h("b", {}, "Other countries: daily limit for new users"),
      h("div", { class: "hint" }, "Used when a new user's country has no active rule and there is no “All other countries” rule.")),
      h("div", { class: "row" }, fbNum, h("label", { class: "chk" }, fbUnl, "Unlimited"), h("button", { class: "primary", onclick: saveFb }, "Save"))), fbErr);

  const cards = rules.map((r) => {
    const days = r.day_limits;
    const top = Math.max(1, ...days.filter((d) => d !== null));
    const after = r.after_limit === undefined ? `${bigLimit(days[days.length - 1])} (last day continues)` : bigLimit(r.after_limit);
    return h("div", { class: "card" + (r.enabled ? "" : " off") },
      h("div", { class: "row sp", style: "margin-bottom:10px" },
        h("div", { class: "row" }, h("span", { class: "cc" }, r.country === "DEFAULT" ? "ALL" : r.country), h("b", {}, countryName(r.country))),
        h("span", { class: "pill " + (r.enabled ? "ok" : "off") }, r.enabled ? "Active" : "Paused")),
      h("div", { class: "mini", title: "Limit per day" }, days.map((d, i) => h("i", { class: d === null ? "inf" : d === 0 ? "zero" : "", style: `height:${d === null ? 100 : Math.max(6, Math.round((d / top) * 100))}%`, title: `Day ${i + 1}: ${bigLimit(d)}` }))),
      h("div", { class: "hint", style: "margin:6px 0 10px" }, `${days.length} day${days.length > 1 ? "s" : ""}: ${days.map(bigLimit).join(", ")}`),
      h("div", { class: "row sp" }, h("span", {}, "After the schedule: ", h("b", {}, after)),
        h("span", { class: "row" }, h("button", { class: "sm", onclick: () => openRuleDialog(r, reload) }, "Edit"),
          h("button", { class: "sm danger", onclick: async () => { if (await confirmBox(`Delete the rule for ${countryName(r.country)}?`, "New users from there will fall back to the other-countries limit. Existing users keep their history.")) guard(() => api("DELETE", "/policies/" + r.country), "Rule deleted").then(reload); } }, "Delete"))));
  });

  fill(root, 
    head("Country limits", h("button", { class: "primary", onclick: () => openRuleDialog(null, reload) }, "+ Add country")),
    h("div", { class: "hint", style: "margin-bottom:14px" }, "How many generations a NEW user may make on each of their first days, per country. Day 1 starts the first time the app contacts the server. Existing users are not affected."),
    fallback,
    cards.length ? h("div", { class: "grid g2" }, cards) : empty("No country rules yet", "Click “Add country” to set a day-by-day limit, for example United States: day 1 = 6, day 2 = 4, day 3 = 3."));
}

function stepper(input, { min = 0, max = 1000 } = {}) {
  const clamp = (v) => Math.min(max, Math.max(min, v));
  const bump = (d) => () => { input.value = clamp((Number(input.value) || 0) + d); input.dispatchEvent(new Event("input")); input.dispatchEvent(new Event("change")); };
  return h("span", { class: "step" }, h("button", { type: "button", onclick: bump(-1) }, "−"), input, h("button", { type: "button", onclick: bump(1) }, "+"));
}

function openRuleDialog(rule, onSaved) {
  const isNew = !rule;
  const state = {
    days: rule ? rule.day_limits.slice() : [6, 4, 3], // numbers, null = unlimited
    afterUnl: rule ? rule.after_limit === null : false,
    after: rule ? (rule.after_limit === undefined ? rule.day_limits[rule.day_limits.length - 1] : rule.after_limit) : 2,
    enabled: rule ? rule.enabled : true,
  };
  if (state.after === null) state.after = 2;

  const dlg = h("dialog", {});
  const close = () => { dlg.close(); dlg.remove(); };
  const err = h("div", { class: "err" });

  // country: searchable text input + datalist
  const list = h("datalist", { id: "country-list" },
    h("option", { value: "All other countries (DEFAULT)" }),
    CODES.map((c) => h("option", { value: `${countryName(c)} (${c})` })));
  const country = h("input", {
    list: "country-list", placeholder: "Type a country, e.g. United States", disabled: !isNew, style: "width:100%",
    value: rule ? (rule.country === "DEFAULT" ? "All other countries (DEFAULT)" : `${countryName(rule.country)} (${rule.country})`) : "",
  });
  const parseCountry = () => {
    const v = country.value.trim();
    const m = /\(([A-Z]{2}|DEFAULT)\)\s*$/.exec(v) || (/^[A-Za-z]{2}$/.test(v) ? [0, v.toUpperCase()] : null);
    if (m && (m[1] === "DEFAULT" || CODES.includes(m[1]))) return m[1];
    const byName = CODES.find((c) => countryName(c).toLowerCase() === v.toLowerCase());
    return byName || (/^default$/i.test(v) ? "DEFAULT" : null);
  };

  const count = h("input", { type: "number", min: 1, max: 90, value: state.days.length });
  const grid = h("div", { class: "days" });
  const fill = h("input", { type: "number", min: 0, max: 1000, value: 3 });

  function drawDays() {
    grid.replaceChildren(...state.days.map((d, i) => {
      const unl = h("input", { type: "checkbox", checked: d === null });
      const num = h("input", { type: "number", min: 0, max: 1000, value: d === null ? 0 : d, disabled: d === null });
      num.addEventListener("input", () => { state.days[i] = num.value === "" ? 0 : Number(num.value); });
      unl.addEventListener("change", () => { state.days[i] = unl.checked ? null : Number(num.value) || 0; num.disabled = unl.checked; });
      return h("div", { class: "day" }, h("b", {}, "Day " + (i + 1)), stepper(num), h("label", { class: "chk" }, unl, "Unlimited"));
    }));
  }
  function resize() {
    const n = Math.min(90, Math.max(1, parseInt(count.value, 10) || 1));
    count.value = n;
    while (state.days.length < n) state.days.push(state.days[state.days.length - 1] ?? 3); // new days copy the last value
    state.days.length = n;
    drawDays();
  }
  count.addEventListener("change", resize);

  const afterUnl = h("input", { type: "checkbox", checked: state.afterUnl });
  const afterNum = h("input", { type: "number", min: 0, max: 1000, value: state.after, disabled: state.afterUnl });
  afterUnl.addEventListener("change", () => { state.afterUnl = afterUnl.checked; afterNum.disabled = afterUnl.checked; });
  const enabled = h("input", { type: "checkbox", checked: state.enabled });

  const save = async () => {
    err.textContent = "";
    const code = parseCountry();
    if (!code) { err.textContent = "Pick a country from the list (or “All other countries”)."; return; }
    const days = state.days.map((d) => (d === null ? null : Number(d)));
    if (days.some((d) => d !== null && (!Number.isInteger(d) || d < 0 || d > 1000))) { err.textContent = "Every day must be a whole number between 0 and 1000, or Unlimited."; return; }
    const after = afterUnl.checked ? null : Number(afterNum.value);
    if (!afterUnl.checked && (afterNum.value === "" || !Number.isInteger(after) || after < 0 || after > 1000)) { err.textContent = "“After the last day” must be a whole number 0-1000, or Unlimited."; return; }
    try {
      await api("PUT", "/policies/" + code, { enabled: enabled.checked, day_limits: days, after_limit: after });
      toast("Rule saved");
      close(); onSaved();
    } catch (e) { err.textContent = e.message; }
  };

  drawDays();
  dlg.append(h("div", { class: "dlg" },
    h("h3", {}, isNew ? "Add a country rule" : `Edit ${countryName(rule.country)}`),
    h("label", { class: "f" }, "Country", country, list),
    h("div", { class: "row" },
      h("label", { class: "f" }, "How many days (1-90)", stepper(count, { min: 1, max: 90 })),
      h("label", { class: "f" }, "Fill all days with", h("span", { class: "row" }, fill, h("button", { type: "button", onclick: () => { const v = Math.min(1000, Math.max(0, Number(fill.value) || 0)); state.days = state.days.map(() => v); drawDays(); } }, "Apply")))),
    h("div", { class: "hint" }, "Limit for each day since the user first opened the app. 0 blocks that day."),
    grid,
    h("div", { class: "row" }, h("label", { class: "f" }, "After the last day", h("span", { class: "row" }, stepper(afterNum), h("label", { class: "chk" }, afterUnl, "Unlimited")))),
    h("label", { class: "chk" }, enabled, "Active (untick to pause this rule: those users fall back to the default limit)"),
    err,
    h("div", { class: "foot" }, h("button", { onclick: close }, "Cancel"), h("button", { class: "primary", onclick: save }, "Save rule"))));
  dlg.addEventListener("cancel", close);
  document.body.append(dlg);
  dlg.showModal();
}

// ---------- users ----------
const usersState = { page: 1, search: "", country: "", type: "" };

async function usersView(root) {
  const qs = new URLSearchParams({ page: usersState.page, limit: 25 });
  for (const k of ["search", "country", "type"]) if (usersState[k]) qs.set(k, usersState[k]);
  const r = await api("GET", "/users?" + qs);

  const search = h("input", { placeholder: "Search device id", value: usersState.search, style: "min-width:200px" });
  const country = h("input", { placeholder: "Country (US, unknown)", value: usersState.country, style: "width:150px" });
  const type = h("select", {}, [["", "All users"], ["new", "New users"], ["existing", "Existing users"]].map(([v, l]) => h("option", { value: v, selected: usersState.type === v }, l)));
  const apply = () => { Object.assign(usersState, { search: search.value.trim(), country: country.value.trim(), type: type.value, page: 1 }); usersView(root).catch((e) => toast(e.message, "err")); };
  search.addEventListener("keydown", (e) => e.key === "Enter" && apply());
  country.addEventListener("keydown", (e) => e.key === "Enter" && apply());
  type.addEventListener("change", apply);

  const stage = (u) => {
    if (u.legacy) return h("span", { class: "pill off" }, "Existing user");
    if (!u.stage) return h("span", { class: "pill off" }, "-");
    if (u.stage.phase === "onboarding") return h("span", { class: "pill" }, `Day ${u.stage.day} of ${u.stage.of}`);
    if (u.stage.phase === "unlimited") return h("span", { class: "pill ok" }, u.stage.of && u.stage.day <= u.stage.of ? `Unlimited · day ${u.stage.day}` : "Unlimited");
    if (u.stage.phase === "ongoing") return h("span", { class: "pill warn" }, "After schedule");
    return h("span", { class: "pill warn" }, "Standard limit");
  };
  const usage = (u) => {
    const lim = u.stage?.limit;
    if (lim === null || lim === undefined) return h("span", {}, fmt(u.used_today), " / ∞");
    return h("span", {}, h("span", { class: "meter" }, h("b", { class: u.used_today >= lim ? "full" : "", style: `width:${lim ? Math.min(100, (u.used_today / lim) * 100) : 100}%` })), `${u.used_today} / ${lim}`);
  };

  const table = r.data.length
    ? h("div", { class: "tablewrap" }, h("table", {},
      h("thead", {}, h("tr", {}, ...["Device", "Country", "Joined", "Stage", "Today", "Tokens", ""].map((t) => h("th", {}, t)))),
      h("tbody", {}, r.data.map((u) => h("tr", {},
        h("td", {}, u.device_id.length > 26 ? u.device_id.slice(0, 24) + "…" : u.device_id), h("td", {}, h("span", { class: "cc", title: countryName(u.country) }, u.country || "?")),
        h("td", {}, u.joined || "-"), h("td", {}, stage(u)), h("td", {}, usage(u)), h("td", {}, fmt(u.tokens)),
        h("td", {}, h("button", { class: "sm danger", onclick: async () => { if (await confirmBox("Delete this user?", "Their tokens, usage and history are removed. If they return they start again at day 1 with the welcome tokens.")) guard(() => api("DELETE", "/users/" + encodeURIComponent(u.device_id)), "User deleted").then(() => usersView(root)); } }, "Delete")))))))
    : empty("No users found", "Try a different search or filter.");

  fill(root, 
    head(`Users (${fmt(r.total)})`, search, country, type, h("button", { onclick: apply }, "Search")),
    table,
    h("div", { class: "row sp", style: "margin-top:12px" }, h("span", { class: "hint" }, `Page ${r.page} of ${r.total_pages}`),
      h("span", { class: "row" },
        h("button", { disabled: r.page <= 1, onclick: () => { usersState.page--; usersView(root); } }, "← Prev"),
        h("button", { disabled: r.page >= r.total_pages, onclick: () => { usersState.page++; usersView(root); } }, "Next →"))));
}

// ---------- templates ----------
let editing = null;

async function loadMeta() {
  const [f, c, t] = await Promise.all([api("GET", "/features"), api("GET", "/categories"), api("GET", "/templates")]);
  meta = { features: f.data, storage: f.storage, categories: c.data, templates: t.data };
}

async function templatesView(root) {
  await loadMeta();
  const again = () => templatesView(root).catch((e) => toast(e.message, "err"));
  if (editing) { fill(root, ...templateForm(again)); return; }
  const catName = (id) => meta.categories.find((c) => c.id === id)?.name || id;
  const feat = (id) => meta.features.find((f) => f.id === id)?.name || id;
  fill(root, 
    meta.storage === "local" && h("div", { class: "banner warn" }, "Preview images are saved on this server (public/templates). Set DO_SPACES_* in .env to store them in DigitalOcean Spaces."),
    head(`Templates (${meta.templates.length})`, h("button", { class: "primary", onclick: () => { editing = { isNew: true, feature: meta.features[0]?.id, category: meta.categories[0]?.id, options: {}, active: true, is_paid: false, gender: "all", aspect_ratio: "9:16", min_people: 1 }; again(); } }, "+ New template")),
    meta.templates.length
      ? h("div", { class: "tablewrap" }, h("table", {},
        h("thead", {}, h("tr", {}, ...["", "Name", "Category", "AILab API", "Preset / prompt", "Paid", "Active", ""].map((t) => h("th", {}, t)))),
        h("tbody", {}, meta.templates.map((t) => h("tr", { class: t.active ? "" : "off" },
          h("td", {}, thumb(t.preview_url)),
          h("td", {}, h("b", {}, t.name), h("div", { class: "hint" }, t.id + (t.tagline ? " · " + t.tagline : ""))),
          h("td", {}, catName(t.category)), h("td", {}, feat(t.feature)),
          h("td", { class: "wrap hint" }, Object.entries(t.options || {}).map(([k, v]) => `${k}=${String(v).slice(0, 40)}`).join(", ") || "-"),
          h("td", {}, t.is_paid ? h("span", { class: "pill ok" }, "Paid") : h("span", { class: "hint" }, "Unpaid")),
          h("td", {}, h("span", { class: "pill " + (t.active ? "ok" : "off") }, t.active ? "Yes" : "No")),
          h("td", {}, h("button", { class: "sm", onclick: () => { editing = structuredClone(t); again(); } }, "Edit"), " ",
            h("button", { class: "sm danger", onclick: async () => { if (await confirmBox(`Delete “${t.name}”?`, "The template and its preview image are removed.")) guard(() => api("DELETE", "/templates/" + t.id), "Deleted").then(again); } }, "Delete")))))))
      : empty("No templates yet", "Create a category first, then add a template."));
}

function templateForm(again) {
  const t = editing;
  const f = {};
  const input = (name, label, props = {}) => (f[name] = h("input", { value: t[name] ?? "", ...props })) && h("label", { class: "f" }, label, f[name]);
  f.category = h("select", {}, meta.categories.map((c) => h("option", { value: c.id, selected: c.id === t.category }, c.name)));
  const active = h("input", { type: "checkbox", checked: t.active !== false });
  const paid = h("input", { type: "checkbox", checked: t.is_paid === true });
  f.feature = h("select", {
    onchange: () => { for (const k of Object.keys(f)) if (k !== "feature") t[k] = f[k].value; t.active = active.checked; t.is_paid = paid.checked; t.feature = f.feature.value; t.options = {}; again(); },
  }, meta.features.map((x) => h("option", { value: x.id, selected: x.id === t.feature }, x.name)));
  const feature = meta.features.find((x) => x.id === t.feature) || meta.features[0];

  const preset = {};
  const presetFields = (feature?.params || []).map((p) => {
    const cur = t.options?.[p.name] ?? "";
    if (p.type === "select") preset[p.name] = h("select", {}, h("option", { value: "" }, "— app / default —"), p.options.map((o) => h("option", { value: o, selected: String(cur) === o }, o)));
    else if (p.type === "textarea") preset[p.name] = h("textarea", { value: cur, maxLength: p.max, placeholder: "Leave empty = the user types it in the app" });
    else if (p.type === "text") preset[p.name] = h("input", { value: cur, maxLength: p.max, placeholder: "Leave empty = the user types it in the app" });
    else preset[p.name] = h("input", { type: "number", min: p.min, max: p.max, value: cur });
    return h("label", { class: "f" + (p.type === "textarea" || p.type === "text" ? " wide" : "") }, p.label + (p.hint ? ` (${p.hint})` : "") + (p.max ? ` — max ${p.max} chars` : ""), preset[p.name]);
  });
  const file = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp" });

  const save = async () => {
    const body = {
      id: f.id?.value, name: f.name.value, tagline: f.tagline.value, category: f.category.value, feature: f.feature.value,
      gender: f.gender.value, aspect_ratio: f.aspect_ratio.value, min_people: f.min_people.value, order: f.order.value, active: active.checked, is_paid: paid.checked,
      options: Object.fromEntries(Object.entries(preset).map(([k, el]) => [k, el.value])),
    };
    const id = t.isNew ? body.id : t.id;
    const ok = await guard(async () => {
      if (t.isNew) await api("POST", "/templates", body); else await api("PUT", "/templates/" + id, body);
      if (file.files[0]) { const fd = new FormData(); fd.append("image", file.files[0]); await api("POST", `/templates/${id}/preview`, fd); }
      return true;
    }, "Saved");
    if (ok) { editing = null; again(); }
  };

  return [
    head(t.isNew ? "New template" : "Edit " + t.name),
    h("div", { class: "card" }, h("div", { class: "form" },
      t.isNew ? input("id", "ID (a-z, 0-9, _ — cannot change later)", { placeholder: "retro_portrait" }) : h("label", { class: "f" }, "ID", h("input", { value: t.id, disabled: true })),
      input("name", "Name"), input("tagline", "Tagline"),
      h("label", { class: "f" }, "Category", f.category),
      h("label", { class: "f" }, "AILab API", f.feature, h("span", { class: "hint" }, feature?.description || "")),
      h("fieldset", {}, h("legend", {}, `Prompt / preset values for “${feature?.name}” (fixed for this template; empty = the app sends it)`),
        presetFields.length ? presetFields : h("span", { class: "hint" }, "This API has no prompt or options.")),
      input("order", "Sort order", { type: "number" }), input("gender", "Gender"), input("aspect_ratio", "Aspect ratio"), input("min_people", "Min people", { type: "number" }),
      h("label", { class: "f" }, `Preview image (JPEG/PNG/WebP, max 3 MB) → ${meta.storage === "spaces" ? "DigitalOcean Spaces" : "this server"}`, file, t.preview_url && thumb(t.preview_url, "prev")),
      h("label", { class: "chk" }, active, "Active (visible in the app)"),
      h("label", { class: "chk" }, paid, "Paid (listed under “paid” in the app)"),
      h("div", { class: "row", style: "grid-column:1/-1" }, h("button", { class: "primary", onclick: save }, "Save"), h("button", { onclick: () => { editing = null; again(); } }, "Cancel")))),
  ];
}

// ---------- categories ----------
async function categoriesView(root) {
  await loadMeta();
  const again = () => categoriesView(root).catch((e) => toast(e.message, "err"));
  const id = h("input", { placeholder: "id (e.g. portrait)" });
  const name = h("input", { placeholder: "Name" });
  const sub = h("input", { placeholder: "Subtitle" });
  const add = () => guard(() => api("POST", "/categories", { id: id.value, name: name.value, subTitle: sub.value, order: meta.categories.length }), "Category added").then(again);
  fill(root, 
    head("Categories"),
    h("div", { class: "card row", style: "margin-bottom:14px" }, id, name, sub, h("button", { class: "primary", onclick: add }, "+ Add category")),
    meta.categories.length
      ? h("div", { class: "tablewrap" }, h("table", {},
        h("thead", {}, h("tr", {}, ...["ID", "Name", "Subtitle", "Order", "Active", ""].map((x) => h("th", {}, x)))),
        h("tbody", {}, meta.categories.map((c) => {
          const n = h("input", { value: c.name }), s = h("input", { value: c.subTitle }), o = h("input", { type: "number", value: c.order, style: "width:70px" });
          const a = h("input", { type: "checkbox", checked: c.active });
          return h("tr", {}, h("td", {}, c.id), h("td", {}, n), h("td", {}, s), h("td", {}, o), h("td", {}, a),
            h("td", {}, h("button", { class: "sm", onclick: () => guard(() => api("PUT", "/categories/" + c.id, { name: n.value, subTitle: s.value, order: o.value, active: a.checked }), "Saved").then(again) }, "Save"), " ",
              h("button", { class: "sm danger", onclick: async () => { if (await confirmBox(`Delete “${c.name}”?`, "Only possible when it has no templates.")) guard(() => api("DELETE", "/categories/" + c.id), "Deleted").then(again); } }, "Delete")));
        }))))
      : empty("No categories", "Add your first category above."));
}

render();
