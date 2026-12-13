// =====================================================================
// Tracky dashboard — installable app (PWA) for your phone
// Talks directly to your own Supabase project. Nothing else.
// =====================================================================

const LS_KEY = "tracky.v1";
const POLL_MS = 15000;
const SUMMARY =
  "id,thread_id,subject,recipients,status,open_count,click_total,doc_view_total,bounced_recipients,sent_at,first_opened_at,last_opened_at,updated_at,created_at";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const $ = (id) => document.getElementById(id);
const state = { emails: [], filter: "all", q: "", openId: null, timer: null };

// ---------------- Storage ----------------
const saved = () => {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || "{}"); } catch { return {}; }
};
const save = (patch) => localStorage.setItem(LS_KEY, JSON.stringify({ ...saved(), ...patch }));

// ---------------- Supabase (plain REST) ----------------
const cleanUrl = (u) => (u || "").trim().replace(/\/+$/, "");

async function signIn(url, anonKey, email, password) {
  url = cleanUrl(url);
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) && !/^http:\/\/127\.0\.0\.1:\d+$/.test(url)) {
    throw new Error("Project URL should look like https://abcd1234.supabase.co");
  }
  const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: anonKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error_description || data.msg || "Sign in failed");
  save({ config: { url, anonKey }, session: toSession(data) });
}

function toSession(d) {
  return {
    access_token: d.access_token,
    refresh_token: d.refresh_token,
    expires_at: d.expires_at || Math.floor(Date.now() / 1000) + (d.expires_in || 3600),
    email: d.user?.email,
  };
}

async function token() {
  const { config, session } = saved();
  if (!config || !session) throw new Error("not_signed_in");
  if (session.expires_at * 1000 - Date.now() > 60000) return session.access_token;
  const res = await fetch(`${config.url}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: { apikey: config.anonKey, "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: session.refresh_token }),
  });
  if (!res.ok) {
    if (res.status === 400 || res.status === 401) {
      save({ session: null });
      showSignIn();
    }
    throw new Error("Session expired — please sign in again.");
  }
  const next = toSession(await res.json());
  save({ session: next });
  return next.access_token;
}

async function rest(path, { method = "GET", body, prefer } = {}) {
  const { config } = saved();
  const headers = { apikey: config.anonKey, Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" };
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(`${config.url}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const t = await res.text();
  return t ? JSON.parse(t) : null;
}

// ---------------- Helpers ----------------
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const SVG = {
  single: '<svg viewBox="0 0 16 12" width="16" height="12" aria-hidden="true"><path d="M2 6.6l3.2 3.1L13.6 2.2" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  double: '<svg viewBox="0 0 20 12" width="19" height="12" aria-hidden="true"><path d="M1.6 6.6l3.2 3.1L13 2.2" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/><path d="M8.2 9.1l.6.6L17.2 2.2" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  clock: '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6 3.4V6l1.8 1.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  x: '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
  link: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 9.5l3-3M7 4.5l1.2-1.2a2.8 2.8 0 014 4L11 8.5M9 11.5l-1.2 1.2a2.8 2.8 0 01-4-4L5 7.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  doc: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.8h5.2L12.5 5v9.2H4z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M9 1.8V5h3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
};
const STATUS = {
  sending:   { icon: SVG.clock,  cls: "t-grey", label: "Sending" },
  sent:      { icon: SVG.single, cls: "t-grey", label: "Sent" },
  delivered: { icon: SVG.double, cls: "t-grey", label: "Delivered" },
  opened:    { icon: SVG.double, cls: "t-blue", label: "Opened" },
  bounced:   { icon: SVG.x,      cls: "t-red",  label: "Not delivered" },
};
const st = (s) => STATUS[s] || STATUS.sent;
const ticks = (s) => `<span class="ticks ${st(s).cls}">${st(s).icon}</span>`;

function ago(iso) {
  if (!iso) return "";
  const s = Math.max(0, (Date.now() - new Date(iso)) / 1000);
  if (s < 45) return "now";
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.round(s / 86400)}d`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}
const fmt = (iso) =>
  iso ? new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", second: "2-digit" }) : "—";
function dur(sec) {
  sec = Math.round(sec || 0);
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  return m < 60 ? `${m}m ${sec % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}
const shortUrl = (u) => {
  try { const x = new URL(u); return (x.host.replace(/^www\./, "") + x.pathname).replace(/\/$/, ""); } catch { return u; }
};

function gmailUrl(e) {
  try {
    if (e.thread_id?.startsWith("thread-")) return `https://mail.google.com/mail/u/0/#all/${BigInt(e.thread_id.split(":")[1]).toString(16)}`;
    if (e.thread_id?.startsWith("legacy:")) return `https://mail.google.com/mail/u/0/#all/${e.thread_id.slice(7)}`;
  } catch { /* ignore */ }
  return `https://mail.google.com/mail/u/0/#search/${encodeURIComponent(`in:sent subject:"${e.subject || ""}"`)}`;
}

function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(t._h);
  t._h = setTimeout(() => (t.hidden = true), 3200);
}

// ---------------- Data ----------------
async function loadEmails(spin) {
  if (spin) $("btn-refresh").classList.add("spin");
  try {
    state.emails = (await rest(`/rest/v1/emails?select=${SUMMARY}&order=created_at.desc&limit=300`)) || [];
    $("list-error").hidden = true;
    render();
    if (state.openId) refreshDetail();
  } catch (e) {
    if (e.message !== "not_signed_in") {
      $("list-error").textContent = e.message;
      $("list-error").hidden = false;
    }
  } finally {
    $("btn-refresh").classList.remove("spin");
  }
}

function schedule() {
  clearTimeout(state.timer);
  state.timer = setTimeout(async () => {
    if (document.visibilityState === "visible" && saved().session) await loadEmails(false);
    schedule();
  }, POLL_MS);
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && saved().session) loadEmails(false);
});

// ---------------- Render list ----------------
function matches(e) {
  if (state.filter === "opened" && e.status !== "opened") return false;
  if (state.filter === "unopened" && !["sent", "delivered", "sending"].includes(e.status)) return false;
  if (state.filter === "bounced" && e.status !== "bounced" && !(e.bounced_recipients || []).length) return false;
  if (state.q) {
    const hay = `${e.subject || ""} ${(e.recipients || []).join(" ")}`.toLowerCase();
    if (!hay.includes(state.q)) return false;
  }
  return true;
}

function dayLabel(iso) {
  const d = new Date(iso || 0);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.floor((today - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff < 7) return "This week";
  return d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

function renderStats() {
  const since = Date.now() - 30 * 864e5;
  const recent = state.emails.filter((e) => new Date(e.sent_at || e.created_at) >= since);
  const opened = recent.filter((e) => e.status === "opened").length;
  const sum = (k) => recent.reduce((a, e) => a + (e[k] || 0), 0);
  $("s-sent").textContent = recent.length;
  $("s-rate").textContent = recent.length ? `${Math.round((opened / recent.length) * 100)}%` : "—";
  $("s-opens").textContent = sum("open_count");
  $("s-clicks").textContent = sum("click_total");
  $("s-docs").textContent = sum("doc_view_total");
}

function itemHtml(e) {
  const last = e.status === "opened" ? e.last_opened_at : e.sent_at || e.created_at;
  const pills = [];
  if (e.open_count > 0) pills.push(`<span class="pill pill-open">${e.open_count}×</span>`);
  if (e.click_total > 0) pills.push(`<span class="pill pill-link">${SVG.link}${e.click_total}</span>`);
  if (e.doc_view_total > 0) pills.push(`<span class="pill pill-doc">${SVG.doc}${e.doc_view_total}</span>`);
  const warn = e.status !== "bounced" && (e.bounced_recipients || []).length ? `<span class="pill t-red">${SVG.x}</span>` : "";
  return `<button class="item" data-id="${esc(e.id)}" aria-label="${esc(`${e.subject || "(no subject)"} — ${st(e.status).label}`)}">
    <span class="item-subject">${esc(e.subject || "(no subject)")}</span>
    <span class="item-time">${esc(ago(last))}</span>
    <span class="item-to">${esc((e.recipients || []).join(", ") || "—")}</span>
    <span class="item-status">${pills.join("")}${warn}${ticks(e.status)}</span>
  </button>`;
}

function render() {
  renderStats();
  const rows = state.emails.filter(matches);
  $("empty").hidden = rows.length > 0;
  const groups = [];
  for (const e of rows) {
    const label = dayLabel(e.sent_at || e.created_at);
    if (!groups.length || groups.at(-1).label !== label) groups.push({ label, items: [] });
    groups.at(-1).items.push(e);
  }
  $("list").innerHTML = groups
    .map((g) => `<div class="group-label">${esc(g.label)}</div><div class="list-card">${g.items.map(itemHtml).join("")}</div>`)
    .join("");
}

$("list").addEventListener("click", (ev) => {
  const item = ev.target.closest(".item");
  if (item) openDetail(item.dataset.id);
});
$("q").addEventListener("input", (e) => {
  state.q = e.target.value.trim().toLowerCase();
  render();
});
document.querySelectorAll(".chip").forEach((c) =>
  c.addEventListener("click", () => {
    document.querySelectorAll(".chip").forEach((x) => {
      x.classList.toggle("is-active", x === c);
      x.setAttribute("aria-selected", String(x === c));
    });
    state.filter = c.dataset.filter;
    render();
  }),
);

// ---------------- Detail sheet ----------------
function openSheet(el) {
  $("scrim").hidden = false;
  el.hidden = false;
  el.querySelector(".icon-btn")?.focus();
}
function closeSheets() {
  $("scrim").hidden = true;
  $("sheet").hidden = true;
  $("account").hidden = true;
  state.openId = null;
  if (new URLSearchParams(location.search).has("email")) history.replaceState(null, "", location.pathname);
}
$("scrim").addEventListener("click", closeSheets);
$("sheet-close").addEventListener("click", closeSheets);
$("account-close").addEventListener("click", closeSheets);
document.addEventListener("keydown", (e) => e.key === "Escape" && closeSheets());

async function openDetail(id) {
  if (!UUID_RE.test(id)) return;
  state.openId = id;
  const e = state.emails.find((x) => x.id === id);
  $("sheet-title").textContent = e?.subject || "Email";
  $("sheet-body").innerHTML = `<p class="muted">Loading…</p>`;
  if (e) $("sheet-gmail").href = gmailUrl(e);
  openSheet($("sheet"));
  await refreshDetail();
}

async function refreshDetail() {
  const id = state.openId;
  if (!id) return;
  try {
    const rows = await rest(
      `/rest/v1/emails?id=eq.${id}&select=${SUMMARY},` +
        `open_events(opened_at,client,is_suspected_bot,bot_reason),links(original_url,click_count),` +
        `documents(file_name,document_views(viewed_at,total_seconds,pages_json,client,is_suspected_bot))` +
        `&open_events.order=opened_at.desc&open_events.limit=100&documents.document_views.order=viewed_at.desc`,
    );
    if (state.openId !== id) return;
    const e = rows?.[0];
    if (!e) {
      $("sheet-body").innerHTML = `<p class="muted">This email isn't available.</p>`;
      return;
    }
    $("sheet-title").textContent = e.subject || "(no subject)";
    $("sheet-gmail").href = gmailUrl(e);
    $("sheet-body").innerHTML = detailHtml(e);
  } catch (err) {
    $("sheet-body").innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
}

function notCountedText(events) {
  const names = {
    double_load: ["double load of the same view", "double loads of the same view"],
    self: ["your own view", "your own views"],
    scanner: ["security scan", "security scans"],
    no_user_agent: ["security scan", "security scans"],
    old_browser: ["security scan", "security scans"],
    google_scan: ["security scan", "security scans"],
    too_fast: ["load while sending", "loads while sending"],
  };
  const counts = {};
  events.filter((o) => o.is_suspected_bot).forEach((o) => {
    const n = names[o.bot_reason] || ["other check", "other checks"];
    counts[n[0]] = counts[n[0]] || { n: 0, names: n };
    counts[n[0]].n++;
  });
  const parts = Object.values(counts).map((c) => `${c.n} ${c.n === 1 ? c.names[0] : c.names[1]}`);
  return parts.length ? `Not counted: ${parts.join(" · ")}` : "";
}

function detailHtml(e) {
  const s = st(e.status);
  const opens = (e.open_events || []).filter((o) => !o.is_suspected_bot);
  const ignored = (e.open_events || []).length - opens.length;
  const label = e.status === "opened" && e.open_count > 0 ? `Opened ${e.open_count}×` : s.label;

  let html = `<div class="d-status"><span class="ticks ${s.cls}">${s.icon}</span>${esc(label)}</div>
    <p class="d-sub">${e.status === "opened" ? `Last activity ${esc(ago(e.last_opened_at))} ago` : `Sent ${esc(ago(e.sent_at || e.created_at))} ago`}</p>`;
  if ((e.bounced_recipients || []).length) {
    html += `<p class="d-bounce">Couldn't deliver to ${esc(e.bounced_recipients.join(", "))}</p>`;
  }
  html += `<dl class="d-meta">
    <dt>To</dt><dd>${esc((e.recipients || []).join(", ") || "—")}</dd>
    <dt>Sent</dt><dd>${esc(fmt(e.sent_at || e.created_at))}</dd>
    ${e.first_opened_at ? `<dt>First open</dt><dd>${esc(fmt(e.first_opened_at))}</dd>` : ""}
  </dl>`;

  html += `<div class="d-h">Opens</div>`;
  html += opens.length
    ? `<ol class="d-list">${opens.map((o, i) => `<li><span class="d-n">${opens.length - i}</span><span>${esc(fmt(o.opened_at))}</span><span class="d-client">${esc(o.client || "")}</span></li>`).join("")}</ol>`
    : `<p class="muted">Not opened yet.</p>`;

  const links = (e.links || []).slice().sort((a, b) => b.click_count - a.click_count);
  if (links.length) {
    html += `<div class="d-h">Links</div>${links
      .map((l) => `<div class="d-link"><a href="${esc(l.original_url)}" target="_blank" rel="noopener">${esc(shortUrl(l.original_url))}</a><span class="d-count ${l.click_count ? "has" : ""}">${l.click_count} ${l.click_count === 1 ? "click" : "clicks"}</span></div>`)
      .join("")}`;
  }

  const docs = e.documents || [];
  if (docs.length) {
    html += `<div class="d-h">Documents</div>${docs.map(docHtml).join("")}`;
  }
  if (ignored > 0) html += `<p class="d-foot">${esc(notCountedText(e.open_events || []))}</p>`;
  return html;
}

function docHtml(d) {
  const views = (d.document_views || []).filter((v) => !v.is_suspected_bot);
  const total = views.reduce((a, v) => a + (v.total_seconds || 0), 0);
  const per = {};
  for (const v of views) for (const [p, sec] of Object.entries(v.pages_json || {})) per[p] = (per[p] || 0) + Number(sec || 0);
  const pages = Object.entries(per).sort((a, b) => Number(a[0]) - Number(b[0]));
  const max = Math.max(1, ...pages.map(([, s]) => s));
  return `<div class="d-doc">
    <div class="d-doc-head"><span class="d-doc-name">📄 ${esc(d.file_name)}</span><span class="d-count ${views.length ? "has" : ""}">${views.length ? `${views.length} ${views.length === 1 ? "view" : "views"} · ${esc(dur(total))}` : "Not opened"}</span></div>
    ${pages.length ? `<div class="bars">${pages.map(([p, s]) => `<div class="bar"><span>p.${esc(p)}</span><span class="bar-track"><span class="bar-fill" style="width:${Math.round((s / max) * 100)}%"></span></span><span>${esc(dur(s))}</span></div>`).join("")}</div>` : ""}
  </div>`;
}

// ---------------- Account ----------------
$("btn-account").addEventListener("click", async () => {
  const { session, config } = saved();
  $("acc-email").textContent = session?.email || "";
  $("acc-project").textContent = config?.url?.replace("https://", "") || "";
  await updatePushUi();
  openSheet($("account"));
});
$("acc-signout").addEventListener("click", async () => {
  await disablePush(true).catch(() => {});
  save({ session: null });
  closeSheets();
  showSignIn();
});

// ---------------- Phone notifications (Web Push) ----------------
const isIos = /iPhone|iPad|iPod/i.test(navigator.userAgent);
const isStandalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const pushSupported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function b64ToBytes(b64) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function currentSub() {
  if (!pushSupported) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

async function enablePush() {
  if (isIos && !isStandalone) {
    toast("On iPhone: tap Share → Add to Home Screen, then open Tracky from there.");
    return;
  }
  if (!pushSupported) {
    toast("This browser can't receive notifications.");
    return;
  }
  const perm = await Notification.requestPermission();
  if (perm !== "granted") {
    toast("Notifications are blocked — allow them in your phone settings.");
    return;
  }
  const { config } = saved();
  const keyRes = await fetch(`${config.url}/functions/v1/push/public-key`);
  const { key, error } = await keyRes.json().catch(() => ({}));
  if (!key) {
    toast(error || "Push isn't set up yet — see PHASE-6.md step 3.");
    return;
  }
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
  const j = sub.toJSON();
  await rest("/rest/v1/push_subscriptions?on_conflict=endpoint", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, device: navigator.userAgent.slice(0, 160) },
  });
  toast("Notifications are on for this device ✓");
  updatePushUi();
}

async function disablePush(silent) {
  const sub = await currentSub();
  if (!sub) return;
  await rest(`/rest/v1/push_subscriptions?endpoint=eq.${encodeURIComponent(sub.endpoint)}`, { method: "DELETE" }).catch(() => {});
  await sub.unsubscribe();
  if (!silent) toast("Notifications are off for this device");
  updatePushUi();
}

async function updatePushUi() {
  const sub = await currentSub().catch(() => null);
  $("bell-dot").hidden = !sub;
  $("acc-push").textContent = sub ? "Turn off" : "Turn on";
  $("acc-push-note").textContent = sub
    ? "This device gets a notification when someone opens your email, clicks a link or views a PDF."
    : isIos && !isStandalone
      ? "On iPhone, add Tracky to your Home Screen first (Share → Add to Home Screen)."
      : "Get a notification on this device when someone opens your email.";
}

$("btn-bell").addEventListener("click", async () => ((await currentSub().catch(() => null)) ? $("btn-account").click() : enablePush().catch((e) => toast(e.message))));
$("acc-push").addEventListener("click", async () => {
  try {
    (await currentSub()) ? await disablePush() : await enablePush();
  } catch (e) {
    toast(e.message);
  }
});

function installHint() {
  const el = $("install-hint");
  if (isStandalone || localStorage.getItem("tracky.hint.closed")) return;
  el.innerHTML = isIos
    ? "<strong>Install Tracky</strong>Tap <b>Share</b> → <b>Add to Home Screen</b> to use it like an app and get notifications."
    : "<strong>Install Tracky</strong>Open your browser menu → <b>Install app</b> / <b>Add to Home screen</b>.";
  el.hidden = false;
  el.addEventListener("click", () => {
    el.hidden = true;
    localStorage.setItem("tracky.hint.closed", "1");
  }, { once: true });
}

// ---------------- Boot ----------------
function showSignIn() {
  $("app").hidden = true;
  $("signin").hidden = false;
  const { config } = saved();
  if (config?.url) $("f-url").value = config.url;
  if (config?.anonKey) $("f-anon").value = config.anonKey;
}

async function showApp() {
  $("signin").hidden = true;
  $("app").hidden = false;
  installHint();
  await loadEmails(true);
  schedule();
  updatePushUi();
  const deep = new URLSearchParams(location.search).get("email");
  if (deep) openDetail(deep);
}

$("signin-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("signin-btn");
  btn.disabled = true;
  btn.textContent = "Signing in…";
  $("signin-error").hidden = true;
  try {
    await signIn($("f-url").value, $("f-anon").value.trim(), $("f-email").value.trim(), $("f-pass").value);
    $("f-pass").value = "";
    showApp();
  } catch (err) {
    $("signin-error").textContent = err.message;
    $("signin-error").hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = "Sign in";
  }
});

$("btn-refresh").addEventListener("click", () => loadEmails(true));

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch((e) => console.warn("SW failed", e));
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data?.type === "open-email" && e.data.id) openDetail(e.data.id);
  });
}

saved().session ? showApp() : showSignIn();
