const $ = (id) => document.getElementById(id);
chrome.storage.sync.get({ appUrl: "https://job-autopilot-sau7590.vercel.app", helperKey: "" }, (s) => { $("appUrl").value = s.appUrl; $("helperKey").value = s.helperKey; });
$("save").onclick = async () => {
  await chrome.storage.sync.set({ appUrl: $("appUrl").value.trim().replace(/\/$/, ""), helperKey: $("helperKey").value.trim() });
  const r = await chrome.runtime.sendMessage({ type: "api", path: "/api/helper/next" });
  $("msg").textContent = r.ok ? `Connected. ${r.data.remaining} approved LinkedIn jobs are waiting.` : `Not connected: ${r.error}`;
  $("msg").style.color = r.ok ? "green" : "crimson";
};
