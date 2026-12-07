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

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === "api") { call(msg).then(reply, (e) => reply({ ok: false, error: String(e?.message || e) })); return true; }
  if (msg?.type === "settings") { settings().then((s) => reply({ appUrl: s.appUrl, hasKey: !!s.helperKey })); return true; }
});

// Hourly pace: inside your applying hours, when this hour's batch has room and approved jobs are waiting, a notification
// offers the next job. Clicking it opens the job on LinkedIn; the helper fills the form and you click Submit.
chrome.runtime.onInstalled.addListener(() => chrome.alarms.create("jah-pace", { periodInMinutes: 10 }));
chrome.runtime.onStartup.addListener(() => chrome.alarms.create("jah-pace", { periodInMinutes: 10 }));

chrome.alarms.onAlarm.addListener(async (a) => {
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
