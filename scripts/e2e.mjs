// End-to-end walkthrough of the built app in headless Chrome at phone size.
//
//   npm run build && npx vite preview --port 4173   (in one terminal)
//   npm run e2e                                      (in another)
//
// Set CHROME=/path/to/chrome if Chrome isn't in a standard location, and
// E2E_URL to test a different server. Screenshots of failures go to e2e-out/.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = process.env.E2E_URL ?? "http://localhost:4173";
const OUT = "e2e-out";
const CHROME =
  process.env.CHROME ??
  [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].find((p) => existsSync(p));
if (!CHROME) throw new Error("Chrome not found — set CHROME=/path/to/chrome");
mkdirSync(OUT, { recursive: true });

const PORT = 9339;
const chrome = spawn(CHROME, [
  "--headless=new",
  `--remote-debugging-port=${PORT}`,
  "--no-proxy-server",
  "--hide-scrollbars",
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "bh-e2e-"))}`,
  "about:blank",
]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ws;
for (let i = 0; i < 60 && !ws; i++) {
  await sleep(200);
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
    const url = list.find((t) => t.type === "page")?.webSocketDebuggerUrl;
    if (url) ws = new WebSocket(url);
  } catch {
    // Chrome still starting
  }
}
await new Promise((r) => ws.addEventListener("open", r));

let id = 0;
const pending = new Map();
const errors = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m);
    pending.delete(m.id);
  } else if (m.method === "Runtime.exceptionThrown") {
    errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  } else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
    errors.push("console.error: " + m.params.args.map((a) => a.value ?? a.description).join(" "));
  }
});
const send = (method, params = {}) =>
  new Promise((r) => {
    const i = ++id;
    pending.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
  });

// Helpers injected into every page as window.__t.
const HELPERS = `
window.__t = {
  qa: (s) => [...document.querySelectorAll(s)],
  byText: (s, t) => [...document.querySelectorAll(s)].find((e) => e.textContent.replace(/\\s+/g, " ").trim().includes(t)),
  exact: (s, t) => [...document.querySelectorAll(s)].find((e) => e.textContent.replace(/\\s+/g, " ").trim() === t),
  type: (el, v) => {
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  },
  focus: (el) => { el.focus(); el.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); },
  blur: (el) => { el.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); el.blur(); },
  wait: (fn, ms = 6000) => new Promise((res, rej) => {
    const t0 = Date.now();
    const iv = setInterval(() => {
      let v; try { v = fn(); } catch {}
      if (v) { clearInterval(iv); res(v); }
      else if (Date.now() - t0 > ms) { clearInterval(iv); rej(new Error("timeout waiting: " + fn.toString().slice(0, 120))); }
    }, 80);
  }),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  toast: () => [...document.querySelectorAll("[aria-live] div")].map((d) => d.textContent).join(" | "),
  count: () => parseInt((([...document.querySelectorAll("main p")].find((p) => /\\bplaces?$/.test(p.textContent.trim())) || {}).textContent || "0").replace(/,/g, "")),
};`;

await send("Runtime.enable");
await send("Page.enable");
await send("Page.addScriptToEvaluateOnNewDocument", { source: HELPERS });
// The welcome/sign-in overlay is skipped for the walkthrough; one test turns it back on.
await send("Page.addScriptToEvaluateOnNewDocument", {
  source: `try { if (!sessionStorage.getItem("e2e-onboard")) localStorage.setItem("barhudking:onboard:signin", String(Date.now())); } catch {}`,
});
// Anything the Content-Security-Policy blocks is collected (across page loads) and fails the run.
await send("Page.addScriptToEvaluateOnNewDocument", {
  source: `document.addEventListener("securitypolicyviolation", (e) => { try { const k = "e2e-csp"; const v = JSON.parse(sessionStorage.getItem(k) || "[]"); v.push(e.violatedDirective + " " + (e.blockedURI || "inline") + " @" + location.pathname); sessionStorage.setItem(k, JSON.stringify(v.slice(-20))); } catch {} });`,
});
await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send("Emulation.setTouchEmulationEnabled", { enabled: true });
await send("Browser.grantPermissions", { permissions: ["geolocation"], origin: BASE }).catch(() => {});
await send("Emulation.setGeolocationOverride", { latitude: 12.9716, longitude: 77.6412, accuracy: 50 });

async function ev(js) {
  const r = await send("Runtime.evaluate", { expression: `(async () => { const t = window.__t; ${js} })()`, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? "eval error");
  return r.result?.result?.value;
}
async function go(path, wait = 1800) {
  await send("Page.navigate", { url: BASE + path });
  await sleep(wait);
}
async function shot(name) {
  const s = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.result.data, "base64"));
}

const results = [];
async function test(name, fn) {
  const before = errors.length;
  try {
    const detail = await fn();
    const fresh = errors.slice(before);
    if (fresh.length) throw new Error("page errors: " + fresh.join(" || ").slice(0, 400));
    results.push({ name, ok: true });
    console.log(`PASS  ${name}${detail !== undefined ? `  — ${JSON.stringify(detail)}` : ""}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`FAIL  ${name}  — ${e.message.slice(0, 300)}`);
    await shot(name.replace(/\W+/g, "-")).catch(() => {});
  }
}
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

/** Fails if any visible image on the page is broken. */
const NO_BROKEN_IMAGES = `
  window.scrollTo(0, 0); await t.sleep(200);
  for (let y = 0; y < Math.min(document.body.scrollHeight, 6000); y += 700) { window.scrollTo(0, y); await t.sleep(250); }
  window.scrollTo(0, 0);
  await t.sleep(1200);
  const imgs = t.qa("img").filter((i) => i.complete && i.getAttribute("src"));
  const broken = imgs.filter((i) => i.naturalWidth === 0).map((i) => i.getAttribute("src"));
  return { checked: imgs.length, broken: broken.slice(0, 5), brokenCount: broken.length };`;

const TOIT = "/place/osm%3An1923665125";

// ---------------------------------------------------------------------------

await go("/", 300);
await ev(`sessionStorage.setItem("barhudking:splashSeen","1"); localStorage.setItem("barhudking:theme","dark"); return 1`);

await test("splash shows then hides", async () => {
  await ev(`sessionStorage.clear(); return 1`);
  await go("/", 900);
  const visible = await ev(`return !!document.getElementById("splash")`);
  await sleep(5200);
  const gone = await ev(`return !document.getElementById("splash")`);
  expect(visible && gone, `visible=${visible} gone=${gone}`);
  await ev(`sessionStorage.setItem("barhudking:splashSeen","1"); return 1`);
});

await test("Discover loads with a moment row, collections and places", async () => {
  await go("/");
  const r = await ev(`await t.wait(() => t.qa('main a[href^="/place/"]').length >= 20); return t.qa("main h2").map((h) => h.textContent)`);
  expect(r.includes("Top picks") && r.includes("Collections"), JSON.stringify(r));
  return r;
});

await test("no broken images on Discover", async () => {
  const r = await ev(NO_BROKEN_IMAGES);
  expect(r.brokenCount === 0 && r.checked > 10, JSON.stringify(r));
  return r.checked + " images";
});

await test("collections include the new ones", async () => {
  const r = await ev(`return t.qa('main a[href^="/collection/"]').map((a) => a.getAttribute("href").split("/").pop())`);
  expect(r.includes("great-value") && r.includes("breakfast"), JSON.stringify(r));
  return r.length + " collections";
});

await test("search tolerates typos", async () => {
  const r = await ev(`
    t.type(document.querySelector('input[type=search]'), "koramangla");
    await t.sleep(900);
    const first = t.qa('main a[href^="/place/"] p').map((p) => p.textContent).find((x) => x.includes("·"));
    return { count: t.count(), first };`);
  expect(r.first?.includes("Koramangala"), JSON.stringify(r));
  return r.count;
});

await test("search understands 'beer' and handles no results", async () => {
  const r = await ev(`
    const input = document.querySelector('input[type=search]');
    t.type(input, "beer"); await t.sleep(800);
    const beer = t.count();
    t.type(input, "zzqqxx"); await t.sleep(700);
    const none = !!t.byText("main h2", "Nothing matches");
    t.type(input, ""); await t.sleep(400);
    return { beer, none };`);
  expect(r.beer > 10 && r.none, JSON.stringify(r));
  return r.beer;
});

await test("search suggestions and recent searches", async () => {
  const r = await ev(`
    const input = document.querySelector('input[type=search]');
    t.focus(input);
    await t.wait(() => t.byText("p", "Try"));
    t.exact("button", "Rooftop").click(); await t.sleep(800);
    const count = t.count();
    t.blur(input); await t.sleep(300);
    t.type(input, ""); await t.sleep(200);
    t.focus(input); await t.sleep(300);
    const recent = !!t.byText("p", "Recent searches");
    t.blur(input); await t.sleep(200);
    return { count, recent };`);
  expect(r.count > 0 && r.recent, JSON.stringify(r));
});

await test("Tonight filter", async () => {
  const r = await ev(`
    t.exact("button", "Tonight").click();
    await t.wait(() => t.byText("main p", "Open now and for at least"));
    await t.sleep(900);
    const n = t.count();
    t.exact("button", "Tonight").click(); await t.sleep(300);
    return n;`);
  expect(r > 0, String(r));
  return r;
});

await test("budget filter keeps places within budget", async () => {
  const r = await ev(`
    t.byText("button", "Filters").click();
    await t.wait(() => t.byText("button", "Under ₹800"));
    t.byText("button", "Under ₹800").click();
    await t.sleep(300);
    t.byText("[role=dialog] button", "Show ").click();
    await t.sleep(900);
    const mids = t.qa('main a[href^="/place/"] span').map((s) => s.textContent).filter((x) => x.includes("for two"))
      .map((p) => { const n = p.match(/[\\d,]+/g).map((v) => +v.replace(/,/g, "")); return (n[0] + (n[1] ?? n[0])) / 2; });
    t.byText("button", "Clear filters")?.click(); await t.sleep(300);
    return { max: Math.max(...mids), n: mids.length };`);
  expect(r.n > 0 && r.max <= 800, JSON.stringify(r));
});

await test("sort by most reviewed", async () => {
  const r = await ev(`
    t.byText("button", "Recommended").click();
    await t.wait(() => t.exact("button", "Most reviewed"));
    t.exact("button", "Most reviewed").click();
    await t.sleep(900);
    const counts = t.qa('main a[href^="/place/"] .tabular').map((s) => s.textContent).filter((x) => x.includes("·")).slice(0, 3);
    t.byText("button", "Most reviewed").click();
    await t.wait(() => t.exact("button", "Recommended"));
    t.exact("button", "Recommended").click(); await t.sleep(400);
    return counts;`);
  expect(r.length >= 3, JSON.stringify(r));
  return r;
});

await test("Super Suggest filters to the zone", async () => {
  const r = await ev(`
    t.exact("button", "Super Suggest").click();
    await t.wait(() => t.byText("main p", "Within 10 km of"));
    await t.sleep(2500);
    const n = t.count();
    t.exact("button", "Super Suggest").click(); await t.sleep(400);
    return n;`);
  expect(r > 50, String(r));
  return r;
});

await test("Surprise me opens a place", async () => {
  const r = await ev(`
    t.byText("header button", "Surprise me").click();
    const h = await t.wait(() => document.querySelector('[role=dialog] h3'), 4000);
    const name = h.textContent;
    t.byText("[role=dialog] button", "Let's go").click();
    await t.sleep(800);
    return { name, url: location.pathname };`);
  expect(r.url.startsWith("/place/"), JSON.stringify(r));
  return r.name;
});

await test("place page: facts, booking, similar places, no broken images", async () => {
  await go(TOIT);
  const r = await ev(`
    await t.wait(() => t.byText("h1", "Toit"));
    const h2 = t.qa("h2").map((h) => h.textContent);
    ${NO_BROKEN_IMAGES.replace("return {", "const img = {")}
    return { book: !!t.byText("a", "Book a table"), similar: h2.includes("You might also like"), around: h2.includes("Also around here"), img };`);
  expect(r.book && r.similar && r.img.brokenCount === 0, JSON.stringify(r));
});

await test("log a visit", async () => {
  const r = await ev(`
    t.byText("button", "I've been here").click();
    await t.wait(() => document.querySelector('#visit-cost'));
    document.querySelectorAll('[role=radio]')[3].click();
    t.type(document.querySelector('#visit-cost'), "1500");
    await t.sleep(200);
    t.byText("[role=dialog] button", "Save visit").click();
    await t.wait(() => t.byText("li", "₹1,500 for two"));
    return true;`);
  expect(r, "visit not shown");
});

await test("notes autosave", async () => {
  const r = await ev(`
    const ta = t.qa("textarea").find((x) => x.placeholder.includes("Private notes"));
    t.type(ta, "Ask for the terrace"); await t.sleep(1000);
    return JSON.parse(localStorage.getItem("barhudking:user:v1")).notes["osm:n1923665125"]?.text;`);
  expect(r === "Ask for the terrace", r);
});

await test("save to a new list and favourite", async () => {
  const r = await ev(`
    t.byText("button", "Save to list").click();
    const input = await t.wait(() => document.querySelector('[role=dialog] input[placeholder^="e.g."]'));
    t.type(input, "Weekend"); await t.sleep(100);
    t.exact("[role=dialog] button", "Create").click(); await t.sleep(500);
    document.querySelector('[aria-label=Close]')?.click(); await t.sleep(400);
    document.querySelector('[aria-label="Save to favorites"]').click(); await t.sleep(300);
    const d = JSON.parse(localStorage.getItem("barhudking:user:v1"));
    return { list: Object.values(d.lists)[0]?.name, fav: !!d.favorites["osm:n1923665125"] };`);
  expect(r.list === "Weekend" && r.fav, JSON.stringify(r));
});

await test("share card renders an image", async () => {
  const r = await ev(`
    let made = null;
    const orig = URL.createObjectURL;
    URL.createObjectURL = (b) => { made = { size: b.size, type: b.type }; return orig.call(URL, b); };
    navigator.canShare = undefined;
    HTMLAnchorElement.prototype.click = function () {};
    t.byText("button", "Share card").click();
    await t.wait(() => made, 10000);
    return made;`);
  expect(r.size > 10000 && r.type === "image/jpeg", JSON.stringify(r));
});

await test("hide a place and unhide it", async () => {
  await ev(`
    window.scrollTo(0, document.body.scrollHeight); await t.sleep(300);
    t.byText("button", "Something wrong").click();
    await t.wait(() => t.byText("label", "It's closed down"));
    t.byText("label", "It's closed down").querySelector("input").click(); await t.sleep(100);
    t.byText("[role=dialog] button", "Hide this place").click();
    await t.wait(() => t.byText("span", "You've hidden this place"));
    return 1;`);
  await go("/");
  const gone = await ev(`
    t.type(document.querySelector('input[type=search]'), "toit"); await t.sleep(800);
    const names = t.qa('main a[href^="/place/"] h3').map((h) => h.textContent);
    t.type(document.querySelector('input[type=search]'), ""); await t.sleep(300);
    return !names.includes("Toit");`);
  await go("/me#hidden");
  const unhid = await ev(`await t.wait(() => t.byText("h2", "Hidden places")); t.byText("button", "Unhide").click(); await t.sleep(300); return !t.byText("h2", "Hidden places");`);
  expect(gone && unhid, JSON.stringify({ gone, unhid }));
});

await test("swipe left on a card saves it", async () => {
  await go("/");
  const r = await ev(`
    await t.wait(() => t.qa(".swipe-track").length > 3);
    const card = t.qa(".swipe-track")[2];
    const target = card.lastElementChild;
    const pid = decodeURIComponent(card.querySelector("a").getAttribute("href").split("/place/")[1]);
    const rect = target.getBoundingClientRect(); const y = rect.top + rect.height / 2;
    const fire = (type, x) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 7, pointerType: "touch", isPrimary: true }));
    fire("pointerdown", 300);
    for (let x = 290; x >= 160; x -= 10) { fire("pointermove", x); await t.sleep(10); }
    fire("pointerup", 160); await t.sleep(400);
    const d = JSON.parse(localStorage.getItem("barhudking:user:v1"));
    return { saved: !!d.favorites[pid] && !d.favorites[pid].deleted, path: location.pathname };`);
  expect(r.saved && r.path === "/", JSON.stringify(r));
});

await test("For you and Recently viewed appear", async () => {
  await go("/");
  const r = await ev(`await t.wait(() => t.qa("main h2").length > 2); return t.qa("main h2").map((h) => h.textContent)`);
  expect(r.includes("For you") && r.includes("Recently viewed"), JSON.stringify(r));
});

let planId = null;
await test("create a plan and vote", async () => {
  await go("/saved?tab=plans");
  planId = await ev(`
    t.byText("button", "New plan with friends").click();
    await t.wait(() => t.qa('[role=dialog] li button').length >= 2);
    t.type(document.querySelector('[role=dialog] input[placeholder="Friday dinner?"]'), "Friday drinks");
    const btns = t.qa('[role=dialog] li button'); btns[0].click(); btns[1].click();
    const nameInput = document.querySelector('[role=dialog] input[placeholder^="Your name"]');
    if (nameInput) t.type(nameInput, "Nikhil");
    await t.sleep(200);
    t.byText("[role=dialog] button", "Create plan").click();
    await t.wait(() => location.pathname.startsWith("/plans/"));
    await t.wait(() => t.byText("button", "Vote for this"));
    t.byText("button", "Vote for this").click(); await t.sleep(300);
    return location.pathname.split("/").pop();`);
  const sub = await ev(`return document.querySelector("header p")?.textContent`);
  expect(planId && sub.includes("1 vote"), sub);
});

await test("friend's reply link is counted", async () => {
  const plan = await ev(`return JSON.parse(localStorage.getItem("barhudking:user:v1")).plans["${planId}"]`);
  await go(`/vote?id=${planId}&t=x&r=${encodeURIComponent(plan.placeIds[1])}&from=Meera`, 2500);
  const r = await ev(`await t.wait(() => location.pathname.startsWith("/plans/")); await t.sleep(300); return { sub: document.querySelector("header p")?.textContent, meera: !!t.byText("p", "Meera") };`);
  expect(r.meera && r.sub.includes("2 votes"), JSON.stringify(r));
});

await test("journal and lists tabs", async () => {
  await go("/saved?tab=journal");
  const j = await ev(`await t.wait(() => t.byText("li", "Toit")); return t.byText("li", "Toit").textContent.includes("₹1,500")`);
  await go("/saved?tab=lists");
  const l = await ev(`await t.wait(() => t.byText("a", "Weekend")); return true`);
  expect(j && l, JSON.stringify({ j, l }));
});

await test("shared list can be saved", async () => {
  await go(`/shared?n=Brew%20crawl&e=x&p=${encodeURIComponent("osm:n1923665125,osm:n2641818345")}&f=Asha`);
  const r = await ev(`await t.wait(() => t.byText("button", "Save to my lists")); t.byText("button", "Save to my lists").click(); await t.wait(() => location.pathname.startsWith("/lists/")); return true`);
  expect(r, "not saved");
});

await test("collection pages work, including Great value", async () => {
  await go("/collection/great-value");
  const r = await ev(`await t.wait(() => t.qa('a[href^="/place/"]').length > 3); return t.qa('a[href^="/place/"]').length`);
  return r;
});

await test("area link opens Discover for that area", async () => {
  await go(TOIT);
  const r = await ev(`
    await t.wait(() => t.byText("h1", "Toit"));
    t.exact("a", "Indiranagar").click();
    await t.wait(() => location.pathname === "/" && t.count() > 0);
    await t.sleep(900);
    const areas = t.qa('main a[href^="/place/"] p').map((p) => p.textContent).filter((x) => x.includes("·")).slice(0, 6);
    const ok = areas.length > 0 && areas.every((a) => a.includes("Indiranagar"));
    t.byText("button", "Clear filters")?.click();
    return ok;`);
  expect(r, "not filtered");
});

await test("map renders and opens a preview", async () => {
  await go("/map", 3500);
  const r = await ev(`
    await t.wait(() => t.qa(".marker-cluster-custom, .place-pin").length > 3, 8000);
    for (let i = 0; i < 6 && !document.querySelector(".place-pin"); i++) { t.qa(".marker-cluster-custom")[0]?.click(); await t.sleep(1200); }
    document.querySelector(".place-pin")?.parentElement?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await t.sleep(600);
    return !!document.querySelector('a[href^="/place/"]');`);
  expect(r, "no preview");
});

await test("Me: theme, Super Suggest radius, export", async () => {
  await go("/me");
  const r = await ev(`
    await t.wait(() => t.exact("button", "Light"));
    t.exact("button", "Light").click(); await t.sleep(200);
    const light = document.documentElement.classList.contains("light");
    t.exact("button", "Dark").click(); await t.sleep(200);
    const before = t.byText("p", "great places in your zone")?.textContent;
    t.qa("button").filter((b) => b.textContent.trim() === "5 km").pop().click(); await t.sleep(600);
    const after = t.byText("p", "great places in your zone")?.textContent;
    t.byText("button", "Reset to defaults")?.click(); await t.sleep(200);
    let exported = 0;
    const orig = URL.createObjectURL;
    URL.createObjectURL = (b) => { exported = b.size; return orig.call(URL, b); };
    HTMLAnchorElement.prototype.click = function () {};
    t.exact("button", "Export").click(); await t.sleep(300);
    return { light, changed: before !== after, exported };`);
  expect(r.light && r.changed && r.exported > 100, JSON.stringify(r));
});

await test("offline bar toggles", async () => {
  const r = await ev(`
    window.dispatchEvent(new Event("offline")); await t.sleep(200);
    const shown = !!t.byText("[role=status]", "You're offline");
    window.dispatchEvent(new Event("online")); await t.sleep(200);
    return shown && !t.byText("[role=status]", "You're offline");`);
  expect(r, "did not toggle");
});

// Without VITE_FIREBASE_* it explains it's off; with it, Firebase must boot to the sign-in screen.
await test("Parties tab (Firebase off or signed out)", async () => {
  await go("/parties", 3000);
  const r = await ev(`
    await t.wait(() => t.byText("h2", "Parties are almost here") || t.byText("h2", "Plan nights out with your crew"), 10000);
    const nav = t.qa("nav a").map((a) => a.textContent.trim());
    const active = !!t.qa("nav a").find((a) => a.textContent.trim() === "Parties" && a.className.includes("text-ink"));
    return { nav: nav.length, active };`);
  expect(r.nav === 5 && r.active, JSON.stringify(r));
});

await test("social links open cleanly when signed out", async () => {
  const seen = {};
  for (const [path, texts] of [
    ["/friends/places", ["Add friends first"]],
    ["/party/abc123", ["Sign in to open this plan", "Parties aren't set up"]],
    ["/add/someone", ["@someone wants to plan nights out with you", "Friends aren't set up"]],
    ["/chat/someone", ["Friends only"]],
    ["/bill/nosuchbill", ["Bill not found"]],
  ]) {
    await go(path, 2500);
    seen[path] = await ev(`
      await t.wait(() => ${JSON.stringify(texts)}.some((x) => t.byText("h2", x)), 10000).catch(() => null);
      return ${JSON.stringify(texts)}.some((x) => !!t.byText("h2", x));`);
  }
  expect(Object.values(seen).every(Boolean), JSON.stringify(seen));
});

await test("bill splitter: roles, fixed share, who paid, saved", async () => {
  await go("/split", 2500);
  const r = await ev(`
    await t.wait(() => t.byText("h2", "Who was there"));
    const names = () => t.qa('input[aria-label="Name"]');
    t.type(names()[0], "Asha");
    for (const n of ["Ravi", "Meera"]) {
      t.type(t.qa('input[placeholder="Add someone by name"]')[0], n);
      await t.sleep(50);
      t.exact("button", "Add").click();
      await t.wait(() => names().some((i) => i.value === n));
    }
    const card = (n) => names().find((i) => i.value === n).closest(".card");
    const role = (n, label) => [...card(n).querySelectorAll("button")].find((b) => b.textContent.trim() === label).click();
    role("Asha", "Veg"); role("Asha", "Drinks"); role("Ravi", "Non-veg"); role("Ravi", "Drinks"); role("Meera", "Veg");
    await t.sleep(100);
    t.type(t.qa('input[aria-label="Veg food amount"]')[0], "1200");
    t.type(t.qa('input[aria-label="Non-veg food amount"]')[0], "900");
    t.type(t.qa('input[aria-label="Drinks amount"]')[0], "2000");
    await t.sleep(200);
    const shares = () => t.qa("p.font-display.tabular.text-xl").map((p) => p.textContent.trim());
    const byRole = shares();
    [...card("Asha").querySelectorAll("button")].find((b) => b.textContent.trim() === "Fixed ₹").click();
    await t.sleep(100);
    t.type(t.qa('input[aria-label="Asha pays exactly"]')[0], "2000");
    await t.sleep(200);
    const withFixed = shares();
    t.exact("button", "Ravi paid it all").click();
    await t.sleep(200);
    const settle = t.qa("label").map((l) => l.textContent.replace(/\\s+/g, " ").trim()).filter((s) => s.includes(" pays "));
    await t.sleep(500);
    return { byRole, withFixed, settle, url: location.pathname };`);
  expect(JSON.stringify(r.byRole) === JSON.stringify(["₹1,600", "₹1,900", "₹600"]), "by role " + JSON.stringify(r.byRole));
  expect(JSON.stringify(r.withFixed) === JSON.stringify(["₹2,000", "₹1,596", "₹504"]), "fixed " + JSON.stringify(r.withFixed));
  expect(r.settle.some((s) => s.startsWith("Asha pays Ravi") && s.endsWith("₹2,000")) && r.settle.some((s) => s.startsWith("Meera pays Ravi") && s.endsWith("₹504")), "settle " + JSON.stringify(r.settle));
  expect(/^\/split\/me\/\w+$/.test(r.url), r.url);
  // Saved on the device: reload and it's all still there.
  await go(r.url, 2500);
  const after = await ev(`await t.wait(() => t.qa("p.font-display.tabular.text-xl").length === 3); return t.qa("p.font-display.tabular.text-xl").map((p) => p.textContent.trim())`);
  expect(JSON.stringify(after) === JSON.stringify(["₹2,000", "₹1,596", "₹504"]), "after reload " + JSON.stringify(after));
  return r.withFixed;
});

await test("bill splitter keeps the bill amount and shows the discount", async () => {
  await go("/split", 2500);
  const r = await ev(`
    await t.wait(() => t.byText("h2", "Who was there"));
    t.type(t.qa('input[aria-label="Veg food amount"]')[0], "8300");
    t.type(t.qa('input[aria-label="Bill amount"]')[0], "9450");
    t.type(t.qa('input[aria-label="Discount"]')[0], "950");
    await t.sleep(200);
    const youPay = t.byText("div", "You pay")?.textContent.replace(/\\s+/g, " ");
    const header = t.byText("span", "off")?.closest("span.text-right")?.textContent.replace(/\\s+/g, " ");
    return { youPay, header, taxes: !!t.byText("p", "includes ₹1,150 taxes"), pct: !!t.byText("p", "10.1% off") };`);
  expect(r.youPay?.includes("₹9,450") && r.youPay?.includes("₹8,500"), "you pay " + r.youPay);
  expect(r.header?.includes("₹8,500") && r.header?.includes("₹950 off"), "header " + r.header);
  expect(r.taxes && r.pct, JSON.stringify(r));
});

await test("welcome sign-in shows on first open and can be skipped", async () => {
  await ev(`localStorage.removeItem("barhudking:onboard:signin"); sessionStorage.setItem("e2e-onboard", "1"); return true`);
  await go("/", 4000);
  const r = await ev(`
    // Firebase reports "signed out" before the overlay shows; give it time on a cold start.
    const shown = await t.wait(() => t.byText("h1", "best nights"), 20000).then(() => true, () => false);
    const google = !!t.byText("button", "Continue with Google");
    const email = !!t.qa('input[type="email"]').length && !!t.qa('input[type="password"]').length && !!t.byText("button", "Sign in with email");
    t.byText("button", "Not now")?.click();
    await t.sleep(300);
    const gone = !t.byText("h1", "best nights");
    sessionStorage.removeItem("e2e-onboard");
    return { shown, google, email, gone };`);
  expect(r.shown && r.google && r.email && r.gone, JSON.stringify(r));
});

await test("shared link: page first, then a closable sign-in sheet", async () => {
  await ev(`localStorage.removeItem("barhudking:onboard:signin"); localStorage.removeItem("barhudking:onboard:install"); sessionStorage.setItem("e2e-onboard", "1"); return true`);
  await go("/collection/top-rated", 2500);
  const r = await ev(`
    const pageFirst = !!t.byText("h1", "Bangalore's best") && !t.byText("h1", "best nights");
    const sheet = await t.wait(() => document.querySelector('[aria-labelledby="link-sheet-title"]'), 20000).then(() => true, () => false);
    const fullScreen = !!t.byText("h1", "best nights");
    const pageStillVisible = !!t.byText("h1", "Bangalore's best");
    document.querySelector('[aria-labelledby="link-sheet-title"] button[aria-label="Close"]')?.click();
    await t.sleep(500);
    const closed = !document.querySelector('[aria-labelledby="link-sheet-title"]');
    sessionStorage.removeItem("e2e-onboard");
    return { pageFirst, sheet, fullScreen, pageStillVisible, closed };`);
  expect(r.pageFirst && r.sheet && !r.fullScreen && r.pageStillVisible && r.closed, JSON.stringify(r));
});

await test("search: symbols match nothing, swapped letters still match, long text wraps", async () => {
  await go("/");
  const r = await ev(`
    await t.wait(() => t.qa('main a[href^="/place/"]').length >= 5);
    const input = t.qa('input[placeholder*="Search" i]')[0];
    const results = async (q) => {
      t.type(input, q);
      await t.sleep(700);
      return t.qa('main a[href^="/place/"] h3').map((h) => h.textContent);
    };
    const symbols = (await results("&")).length;
    const emoji = (await results("🍺")).length;
    const swapped = (await results("tiot")).some((n) => /toit/i.test(n));
    await results("x".repeat(400));
    const overflow = document.documentElement.scrollWidth > innerWidth + 1;
    t.type(input, "");
    return { symbols, emoji, swapped, overflow };`);
  expect(r.symbols === 0 && r.emoji === 0 && r.swapped && !r.overflow, JSON.stringify(r));
});

await test("search stays in the URL: shared link, reload, back, clear", async () => {
  await go("/?q=toit");
  const linked = await ev(`
    await t.wait(() => t.qa('main a[href^="/place/"] h3').some((h) => /toit/i.test(h.textContent)));
    return t.qa('input[type=search]')[0].value`);
  await ev(`t.type(t.qa('input[type=search]')[0], "rooftop"); await t.sleep(900); return 1`);
  const url = await ev(`return location.search`);
  await go(`/${url}`);
  const reloaded = await ev(`await t.wait(() => t.qa('main a[href^="/place/"]').length >= 1); return t.qa('input[type=search]')[0].value`);
  await ev(`t.qa('main a[href^="/place/"]')[0].click(); await t.wait(() => location.pathname.startsWith("/place/")); history.back(); await t.wait(() => location.pathname === "/"); await t.sleep(600); return 1`);
  const back = await ev(`return t.qa('input[type=search]')[0].value + " " + location.search`);
  await ev(`t.type(t.qa('input[type=search]')[0], ""); await t.sleep(900); return 1`);
  const cleared = await ev(`return location.search`);
  const r = { linked, url, reloaded, back, cleared };
  expect(linked === "toit" && url === "?q=rooftop" && reloaded === "rooftop" && back === "rooftop ?q=rooftop" && cleared === "", JSON.stringify(r));
  return r;
});

await test("link previews: default card, and a place's own card for preview bots", async () => {
  const { handleOg } = await import("../server/og.ts");
  const card = async (path, ua = "WhatsApp/2.24.1 A") => {
    const html = await (await handleOg(new URL(path, BASE), ua)).text();
    const tag = (p) => html.match(new RegExp(`property="og:${p}" content="([^"]*)"`))?.[1];
    return { title: tag("title"), image: tag("image"), tags: (html.match(/og:title/g) ?? []).length };
  };
  const place = await card(TOIT);
  const collection = await card("/collection/rooftops");
  const person = await card(TOIT, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)");
  const image = place.image && (await fetch(place.image.replace(/^https?:\/\/[^/]+/, BASE))).headers.get("content-type");
  const fallback = await ev(`return document.querySelector('meta[property="og:image"]')?.content`);
  const r = { place, collection, person: person.title, image, fallback };
  expect(
    place.title === "Toit" && place.tags === 1 && /image/.test(image ?? "") &&
      collection.title === "Rooftops · Bangalore" && /^BarHudking/.test(person.title ?? "") && /\/og\.png$/.test(fallback ?? ""),
    JSON.stringify(r),
  );
  return { place: place.title, collection: collection.title, image };
});

await test("bad links and site files", async () => {
  await go("/wrapped/abc", 2500);
  const wrapped = await ev(`return !!t.byText("h2", "Page not found")`);
  const robots = await ev(`const r = await fetch("/robots.txt"); const text = await r.text(); return text.startsWith("User-agent") && !text.includes("<html")`);
  expect(wrapped && robots, JSON.stringify({ wrapped, robots }));
});

await test("admin page is closed to everyone else", async () => {
  await go("/admin", 3000);
  const path = await ev(`await t.sleep(500); return location.pathname`);
  expect(path === "/me", path);
});

await test("privacy page, security.txt and security headers", async () => {
  await go("/privacy", 2500);
  const privacy = await ev(`await t.wait(() => t.byText("h2", "Your rights")); return !!t.byText("h2", "Your rights")`);
  const txt = await ev(`const r = await fetch("/.well-known/security.txt"); const text = await r.text(); return /^Contact: https:/m.test(text) && /^Expires: /m.test(text)`);
  const res = await fetch(BASE + "/");
  const csp = res.headers.get("content-security-policy") ?? "";
  const r = { privacy, txt, csp: /script-src 'self' 'sha256-/.test(csp), frame: res.headers.get("x-frame-options") };
  expect(privacy && txt && r.csp && r.frame === "DENY", JSON.stringify(r));
  return r;
});

await test("nothing was blocked by the Content-Security-Policy", async () => {
  const v = await ev(`return sessionStorage.getItem("e2e-csp") || "[]"`);
  expect(v === "[]", v);
});

await test("unknown route shows not-found", async () => {
  await go("/nope");
  expect(await ev(`return !!t.byText("h2", "Page not found")`), "no not-found");
});

const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} passed`);
ws.close();
chrome.kill();
process.exit(passed === results.length ? 0 : 1);
