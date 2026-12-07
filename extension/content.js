// Job Autopilot Apply Helper: fills LinkedIn Easy Apply forms from your saved answers and resume.
// It never clicks Next, Review or Submit: you check each page and click those yourself.
(() => {
  if (window.__jah) return;
  window.__jah = true;

  const api = (path, opts = {}) => chrome.runtime.sendMessage({ type: "api", path, ...opts });
  const state = { jobId: "", reported: "", kind: "", info: null, sawDialog: false, filledSteps: new WeakSet(), lastStepKey: "", applied: new Set(), busy: false, minimized: false };

  // ---------- panel ----------
  const panel = document.createElement("div");
  panel.id = "jah-panel";
  document.documentElement.appendChild(panel);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  let status = "";
  function render() {
    panel.style.display = state.jobId || dialog() ? "" : "none";
    if (state.minimized) { panel.innerHTML = `<button class="sec" id="jah-max">Apply Helper</button>`; panel.querySelector("#jah-max").onclick = () => { state.minimized = false; render(); }; return; }
    const i = state.info;
    const job = i?.job;
    panel.innerHTML = `
      <button class="min" id="jah-min" title="Minimize">–</button>
      <h4>Job Autopilot Apply Helper</h4>
      ${!state.jobId ? `<div class="muted">Open a job to start.</div>` :
        job ? `<div><b>${esc(job.title)}</b> at ${esc(job.company)}</div><div class="muted">Score ${esc(job.score ?? "–")} ${esc(job.grade ?? "")} · ${esc(job.status)}${job.tailored ? " · tailored resume ready" : ""}</div>`
            : `<div class="muted">This job isn't in your Jobs list yet. The helper can still fill it from your saved answers and resume.</div>`}
      ${state.kind === "easy" ? `<div class="ok">Easy Apply job: click Easy Apply and the helper fills each page.</div>` : state.kind === "external" ? `<div class="warn">Not Easy Apply: this job applies on the company's own site, so the helper can't fill it. The app now knows; press Next approved job.</div>` : ""}
      ${i ? `<div class="muted">Applied today: ${i.appliedToday} of ${i.dailyCap}${i.savedAnswers < 6 ? ` · <span class="warn">add your saved answers in Settings</span>` : ""}</div>` : ""}
      ${i && i.appliedToday >= i.dailyCap ? `<div class="warn">You've reached your daily cap. You can change it in Settings.</div>` : ""}
      <div id="jah-status" class="muted" style="margin-top:6px">${esc(status)}</div>
      <div>
        ${dialog() ? `<button id="jah-fill">Fill this page</button>` : ""}
        <button class="sec" id="jah-next">Next approved job</button>
      </div>`;
    panel.querySelector("#jah-min").onclick = () => { state.minimized = true; render(); };
    panel.querySelector("#jah-fill")?.addEventListener("click", () => fillStep(true));
    panel.querySelector("#jah-next").onclick = nextJob;
  }
  const say = (s) => { status = s; const el = panel.querySelector("#jah-status"); if (el) el.textContent = s; };

  // ---------- page helpers ----------
  const currentJobId = () => (location.href.match(/\/jobs\/view\/(\d+)/) || location.href.match(/currentJobId=(\d+)/) || [])[1] || "";
  // LinkedIn's Easy Apply form is a <dialog> (older pages: role="dialog"); some parts of the site render inside shadow roots.
  const deepAll = (sel, root = document, out = []) => {
    out.push(...root.querySelectorAll(sel));
    for (const el of root.querySelectorAll("*")) if (el.shadowRoot) deepAll(sel, el.shadowRoot, out);
    return out;
  };
  const dialog = () => deepAll('dialog[open], dialog, [role="dialog"], [aria-modal="true"], .jobs-easy-apply-modal').find((d) => /apply to|easy apply|contact info|resume|additional questions|review your application|application/i.test(d.innerText || "") && d.querySelector("form, input, select, textarea, button"));
  const text = (el) => (el?.innerText || el?.textContent || "").replace(/\s+/g, " ").trim();
  const visible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);

  function labelFor(el, root) {
    if (el.getAttribute("aria-label")) return el.getAttribute("aria-label");
    if (el.id) { const l = (el.getRootNode().querySelector?.(`label[for="${CSS.escape(el.id)}"]`)) || root.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l && text(l)) return text(l); }
    const lab = el.closest("label"); if (lab && text(lab)) return text(lab);
    const group = el.closest("fieldset, [data-test-form-element], .fb-dash-form-element, .jobs-easy-apply-form-element, .artdeco-text-input--container");
    const leg = group?.querySelector("legend, label, .fb-dash-form-element__label, span[aria-hidden='true']");
    return text(leg) || el.getAttribute("placeholder") || el.name || "";
  }
  const clean = (s) => s.replace(/\s*\*\s*$/, "").replace(/\s*Required\s*$/i, "").replace(/\s*\*\s*$/, "").replace(/(.{8,}?)\s*\1/, "$1").trim();

  /** The smallest ancestor holding all same-named radio buttons (LinkedIn's new forms don't use fieldsets). */
  function groupOf(el) {
    const same = el.name ? [...el.getRootNode().querySelectorAll(`input[name="${CSS.escape(el.name)}"]`)] : [el];
    let g = el.parentElement;
    while (g && !same.every((i) => g.contains(i))) g = g.parentElement;
    return g && g.parentElement && text(g) === same.map((i) => text(i.closest("label") || i.parentElement)).join(" ") ? g.parentElement : g;
  }
  /** An option's visible text: its label, or the nearest wrapper around this one input that has text. */
  function optionLabel(input, group, root) {
    const own = input.id ? text(input.getRootNode().querySelector?.(`label[for="${CSS.escape(input.id)}"]`)) : "";
    if (own) return clean(own);
    let e = input.parentElement;
    while (e && e !== group) {
      if (e.querySelectorAll(`input[type="${input.type}"]`).length > 1) break;
      const t = text(e);
      if (t) return clean(t);
      e = e.parentElement;
    }
    return clean(input.value && input.value !== "on" ? input.value : "");
  }
  /** The question text of a radio group: the group's text minus its option labels. */
  function questionText(group, inputs, root) {
    let t = text(group);
    for (const i of inputs) { const l = clean(labelFor(i, root)); if (l) t = t.replace(l, " "); }
    return t.replace(/\s+/g, " ").trim().slice(0, 300);
  }

  /** Reads every question on the current form page. */
  function readQuestions(root) {
    const qs = [];
    const seenGroups = new Set();
    let n = 0;
    for (const el of root.querySelectorAll("input, select, textarea")) {
      if (!visible(el) || el.disabled || el.type === "hidden" || el.type === "submit" || el.type === "button" || el.type === "search") continue;
      if (el.type === "radio" || el.type === "checkbox") {
        const group = el.closest("fieldset, [role='radiogroup'], [role='group']") || groupOf(el);
        if (!group || seenGroups.has(group)) continue;
        seenGroups.add(group);
        const inputs = [...group.querySelectorAll(`input[type="${el.type}"]`)];
        const options = inputs.map((i) => optionLabel(i, group, root));
        // New LinkedIn forms put the question in every radio's aria-label (or in the text just above the group).
        const arias = [...new Set(inputs.map((i) => (i.getAttribute("aria-label") || "").trim()).filter(Boolean))];
        const legend = clean((arias.length === 1 && arias[0]) || text(group.querySelector("legend, [id$='-title'], .fb-dash-form-element__label")) ||
          text(group.previousElementSibling) || questionText(group, inputs, root) || labelFor(el, root));
        if (el.type === "checkbox" && inputs.length === 1) continue; // single consent boxes are left to you
        if (options.some((o) => /\.(docx?|pdf)\b/i.test(o)) || /upload a resume/i.test(text(group.parentElement))) continue; // resume picker: yours to choose
        qs.push({ id: `q${n++}`, label: legend, type: el.type, options, required: !!group.querySelector("[required], [aria-required='true']"), el: group, inputs, filled: inputs.some((i) => i.checked) });
        continue;
      }
      if (el.type === "file") { qs.push({ id: `q${n++}`, label: "resume upload", type: "file", el }); continue; }
      const label = clean(labelFor(el, root));
      const options = el.tagName === "SELECT" ? [...el.options].map((o) => o.text.trim()).filter(Boolean) : undefined;
      const type = el.tagName === "SELECT" ? "select" : el.tagName === "TEXTAREA" ? "textarea" : el.type === "number" || /numeric/.test(el.id) ? "number" : "text";
      qs.push({ id: `q${n++}`, label, type, options, required: el.required || el.getAttribute("aria-required") === "true", el, filled: el.tagName === "SELECT" ? !!el.value && !/select an option/i.test(el.selectedOptions[0]?.text || "") : !!el.value });
    }
    return qs;
  }

  function setNative(el, value) {
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  }

  function apply(q, value) {
    if (q.type === "radio" || q.type === "checkbox") {
      const i = q.options.findIndex((o) => o.toLowerCase() === value.toLowerCase());
      if (i < 0) return false;
      const input = q.inputs[i];
      if (!input.checked) input.click();
      return true;
    }
    if (q.type === "select") {
      const opt = [...q.el.options].find((o) => o.text.trim().toLowerCase() === value.toLowerCase());
      if (!opt) return false;
      setNative(q.el, opt.value);
      return true;
    }
    setNative(q.el, value);
    return true;
  }

  async function uploadResume(q) {
    if (!state.info?.job?.tailored) return false;
    const r = await api(`/api/resume/tailored?jobIds=${encodeURIComponent(state.info.job.id)}`, { binary: true });
    if (!r.ok) return false;
    const bytes = Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], r.name, { type: r.type }));
    q.el.files = dt.files;
    q.el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  /** Fills the visible form page once; "force" refills even if this page was filled before. */
  async function fillStep(force = false) {
    const d = dialog();
    if (!d || state.busy) return;
    const qs = readQuestions(d);
    const stepKey = qs.map((q) => q.label).join("|");
    if (!force && (stepKey === state.lastStepKey || !qs.length)) { markSubmit(d); return; }
    state.lastStepKey = stepKey;
    state.busy = true;
    try {
      const todo = qs.filter((q) => force || !q.filled);
      let filled = 0, check = 0;
      const files = todo.filter((q) => q.type === "file");
      const ask = todo.filter((q) => q.type !== "file");
      for (const f of files) { if (await uploadResume(f)) { f.el.classList.add("jah-filled"); say("Attached your tailored resume for this job."); } }
      if (ask.length) {
        say(`Filling ${ask.length} question${ask.length > 1 ? "s" : ""}…`);
        const r = await api("/api/helper/answers", { method: "POST", body: { linkedinId: state.jobId, jobText: (pageJob().join(" at ") + "\n" + text(document.querySelector(".jobs-description, .jobs-search__job-details, #job-details, [data-testid='expandable-text-box']"))).slice(0, 3000),
          questions: ask.map(({ id, label, type, options, required }) => ({ id, label, type, options, required })) } });
        if (!r.ok) { say(`Couldn't get answers: ${r.error}`); return; }
        const byId = new Map(r.data.answers.map((a) => [a.id, a]));
        for (const q of ask) {
          const a = byId.get(q.id);
          const box = q.type === "radio" || q.type === "checkbox" ? q.el : (q.el.closest?.("fieldset, [data-test-form-element], .fb-dash-form-element, [data-testid]") || q.el);
          box.classList.remove("jah-filled", "jah-check");
          if (a?.value && apply(q, a.value)) { box.classList.add("jah-filled"); box.title = a.source === "saved" ? "From your saved answers" : `From your resume: ${a.note || ""}`; filled++; }
          else { box.classList.add("jah-check"); box.title = a?.note || "Answer this one yourself"; check++; }
        }
      }
      say(`Filled ${filled}. ${check ? `${check} highlighted in yellow need you. ` : ""}Check the page, then click Next yourself.`);
      markSubmit(d);
    } finally { state.busy = false; }
  }

  function markSubmit(d) {
    const submit = [...d.querySelectorAll("button")].find((b) => /submit application/i.test(text(b)));
    if (submit) { submit.classList.add("jah-submit"); say("Last page. Review your answers, then click Submit application yourself."); }
  }

  /** Title and company of the open job; the tab title reads "Title | Company | LinkedIn". */
  function pageJob() {
    const parts = document.title.replace(/^\(\d+\)\s*/, "").split(" | ");
    const title = text(document.querySelector(".job-details-jobs-unified-top-card__job-title, .jobs-unified-top-card__job-title")) || (parts.length >= 3 ? parts[0] : "");
    const company = text(document.querySelector(".job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name")) || (parts.length >= 3 ? parts[1] : "");
    return [title, company];
  }

  /**
   * Which apply button the job page shows. LinkedIn's top card has either "Easy Apply" (a LinkedIn form) or "Apply"
   * (goes to the company's site, aria-label "... on company website"). Reported once per job so the app's Easy Apply
   * label is checked against the real page.
   */
  function applyButton() {
    const btns = deepAll("button, a").filter((b) => visible(b) && !b.closest("li, .job-card-container, [data-job-id], #jah-panel"));
    const label = (b) => `${text(b)} ${b.getAttribute("aria-label") || ""}`.trim();
    if (btns.some((b) => /^easy apply\b/i.test(text(b)) || /^easy apply to\b/i.test(b.getAttribute("aria-label") || ""))) return "easy";
    if (btns.some((b) => /on company website/i.test(b.getAttribute("aria-label") || "") || (/^apply$/i.test(text(b)) && /jobs-apply-button|apply/i.test(b.className + " " + label(b))))) return "external";
    return "";
  }
  async function checkButton() {
    const id = state.jobId;
    if (!id || state.reported === id) return;
    const kind = applyButton();
    if (!kind) return;
    state.reported = id;
    state.kind = kind;
    render();
    await api("/api/helper/seen", { method: "POST", body: { linkedinId: id, easyApply: kind === "easy" } });
  }

  async function checkSent() {
    const id = state.jobId;
    if (!id || !state.sawDialog || state.applied.has(id)) return;
    const done = deepAll('dialog, [role="dialog"], [role="alert"], .artdeco-toast-item, h2, h3').some((el) => /your application was sent|application (was )?submitted/i.test(text(el)));
    if (!done) return;
    state.applied.add(id);
    const [title, company] = pageJob();
    const r = await api("/api/helper/applied", { method: "POST", body: { linkedinId: id, title, company } });
    say(r.ok ? "Marked as applied in Job Autopilot. Click Next approved job when ready." : `Applied, but not recorded: ${r.error}`);
    loadInfo();
  }

  async function nextJob() {
    const r = await api(`/api/helper/next?skip=${encodeURIComponent([...state.applied].map((i) => `linkedin_jobs:${i}`).join(","))}`);
    if (!r.ok) return say(r.error);
    if (!r.data.next) return say("No approved LinkedIn jobs left. Approve more in Jobs.");
    location.href = r.data.next.url;
  }

  async function loadInfo() {
    if (!state.jobId) { state.info = null; render(); return; }
    const r = await api(`/api/helper/job?linkedinId=${state.jobId}`);
    state.info = r.ok ? r.data : null;
    if (!r.ok) status = r.error;
    render();
  }

  // ---------- watch the page ----------
  let timer = 0;
  const tick = () => {
    const id = currentJobId();
    if (id !== state.jobId) { state.jobId = id; state.lastStepKey = ""; state.sawDialog = false; state.kind = ""; status = ""; loadInfo(); }
    checkButton();
    const d = dialog();
    if (!!d !== !!panel.querySelector("#jah-fill")) render();
    if (d) { state.sawDialog = true; fillStep(false); }
    checkSent();
  };
  new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(tick, 600); }).observe(document.body, { childList: true, subtree: true });
  setInterval(tick, 2500); // shadow-root and dialog changes don't always reach the observer
  tick();
})();
