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
