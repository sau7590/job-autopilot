// Calls the Job Autopilot app for the page script, with the helper key from the extension's options.
const DEFAULT_APP = "https://job-autopilot-sau7590.vercel.app";

async function settings() {
  const s = await chrome.storage.sync.get({ appUrl: DEFAULT_APP, helperKey: "" });
  return { appUrl: String(s.appUrl || DEFAULT_APP).replace(/\/$/, ""), helperKey: String(s.helperKey || "").trim() };
}

async function call({ path, method = "GET", body, binary }) {
  const { appUrl, helperKey } = await settings();
  if (!helperKey) return { ok: false, status: 401, error: "Add your helper key in the extension options (Settings > Applying on LinkedIn in the app)." };
  const res = await fetch(appUrl + path, {
    method,
    headers: { "x-helper-key": helperKey, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) return { ok: false, status: res.status, error: (await res.text()).slice(0, 300) };
  if (binary) {
    const buf = new Uint8Array(await res.arrayBuffer());
    let s = "";
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    const cd = res.headers.get("content-disposition") || "";
    const name = decodeURIComponent((cd.match(/filename\*=UTF-8''([^;]+)/) || [])[1] || "resume.docx");
    return { ok: true, base64: btoa(s), name, type: res.headers.get("content-type") || "application/octet-stream" };
  }
  return { ok: true, data: await res.json() };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type === "api") { call(msg).then(reply, (e) => reply({ ok: false, error: String(e?.message || e) })); return true; }
  if (msg?.type === "auto-task") { autoTaskFor(sender.tab?.id).then(reply); return true; }
  if (msg?.type === "auto-done") { autoDone(msg, sender.tab?.id).then(() => reply(true)); return true; }
  if (msg?.type === "auto-stop") { stopAuto("Stopped by you").then(() => reply(true)); return true; }
  if (msg?.type === "settings") { settings().then((s) => reply({ appUrl: s.appUrl, hasKey: !!s.helperKey })); return true; }
});

// Hourly pace: inside your applying hours, when this hour's batch has room and approved jobs are waiting, a notification
// offers the next job. Clicking it opens the job on LinkedIn; the helper fills the form and you click Submit.
const alarms = () => { chrome.alarms.create("jah-pace", { periodInMinutes: 10 }); chrome.alarms.create("jah-auto", { periodInMinutes: 2 }); };
chrome.runtime.onInstalled.addListener(alarms);
chrome.runtime.onStartup.addListener(alarms);

// ---------- auto-apply ----------
// Runs only while Chrome is open and only when you turned it on in the app. Each attempt opens the job in a background
// tab; the page script fills and submits it, or stops and leaves it for you. Between attempts it waits a random gap.
const store = (o) => chrome.storage.local.set(o);
const get = (o) => chrome.storage.local.get(o);

async function autoTaskFor(tabId) {
  const { autoTask } = await get({ autoTask: null });
  return autoTask && autoTask.tabId === tabId ? autoTask : null;
}

async function stopAuto(reason) {
  const { autoTask } = await get({ autoTask: null });
  if (autoTask?.tabId) chrome.tabs.remove(autoTask.tabId).catch(() => {});
  await store({ autoTask: null });
  await call({ path: "/api/helper/auto", method: "POST", body: { action: "pause", reason } }).catch(() => null);
}

async function autoTick() {
  const { autoTask, autoNextAt } = await get({ autoTask: null, autoNextAt: 0 });
  if (autoTask) {
    if (Date.now() - autoTask.startedAt < 10 * 60e3) return; // still working
    // Took too long: close it and log it, then carry on.
    chrome.tabs.remove(autoTask.tabId).catch(() => {});
    await store({ autoTask: null });
    await call({ path: "/api/helper/auto", method: "POST", body: { action: "result", linkedinId: autoTask.linkedinId, outcome: "error", detail: "Timed out after 10 minutes." } }).catch(() => null);
  }
  // Checks in every 2 minutes (the page shows whether the helper is running); "Apply now" skips the wait.
  const r = await call({ path: "/api/helper/auto" }).catch(() => null);
  if (!r?.ok || !r.data.enabled || r.data.paused) return;
  if (Date.now() < autoNextAt && !(r.data.runNow > 0 && autoNextAt - Date.now() > 5 * 60e3)) return;
  if (!r.data.next) return;
  const linkedinId = r.data.next.id.split(":")[1];
  await call({ path: "/api/helper/auto", method: "POST", body: { action: "start", linkedinId, title: r.data.next.title, company: r.data.next.company } }).catch(() => null);
  const tab = await chrome.tabs.create({ url: r.data.next.url, active: false });
  await store({ autoTask: { tabId: tab.id, linkedinId, title: r.data.next.title, company: r.data.next.company, startedAt: Date.now() } });
}

async function autoDone(msg, tabId) {
  const { autoTask } = await get({ autoTask: null });
  if (!autoTask || autoTask.tabId !== tabId) return;
  await call({ path: "/api/helper/auto", method: "POST", body: { action: "result", linkedinId: msg.linkedinId, outcome: msg.outcome, detail: msg.detail, answers: msg.answers, title: msg.title, company: msg.company } }).catch(() => null);
  await store({ autoTask: null });
  setTimeout(() => chrome.tabs.remove(tabId).catch(() => {}), 3000);
  if (msg.outcome === "paused") {
    chrome.notifications.create("jah-paused", { type: "basic", iconUrl: "icon128.png", title: "Auto-apply paused",
      message: `LinkedIn showed: "${String(msg.detail).slice(0, 120)}". Nothing more will be sent. Check LinkedIn, then resume from the Easy Apply page if all is well.` });
    return;
  }
  // Random gap before the next one: the app spreads today's remaining applications over the hours left.
  const s = await call({ path: "/api/helper/auto" }).catch(() => null);
  const gap = msg.outcome === "submitted" ? (s?.ok && s.data.gapMinutes ? s.data.gapMinutes : 15) : 1 + Math.random() * 2; // skipped jobs: move on soon
  await store({ autoNextAt: Date.now() + gap * 60e3 });
}

chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name === "jah-auto") return autoTick();
  if (a.name !== "jah-pace") return;
  const r = await call({ path: "/api/helper/next" }).catch(() => null);
  const pace = r?.ok ? r.data.pace : null;
  if (!pace || !pace.inWindow || !pace.left || !r.data.next) return;
  const hour = new Date().toISOString().slice(0, 13);
  const { jahNotified } = await chrome.storage.local.get({ jahNotified: "" });
  if (jahNotified === hour) return; // once an hour
  await chrome.storage.local.set({ jahNotified: hour, jahNextUrl: r.data.next.url });
  chrome.notifications.create("jah-batch", {
    type: "basic", iconUrl: "icon128.png", title: `${pace.left} Easy Apply ${pace.left === 1 ? "job" : "jobs"} ready this hour`,
    message: `${pace.message} Click to open ${r.data.next.title} at ${r.data.next.company}. The helper fills it; you click Submit.`,
    priority: 1,
  });
});

chrome.notifications.onClicked.addListener(async (id) => {
  if (id !== "jah-batch") return;
  const { jahNextUrl } = await chrome.storage.local.get({ jahNextUrl: "" });
  if (jahNextUrl) chrome.tabs.create({ url: jahNextUrl });
  chrome.notifications.clear(id);
});
