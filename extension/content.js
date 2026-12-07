// Job Autopilot Apply Helper: fills LinkedIn Easy Apply forms from your saved answers and resume.
// It never clicks Next, Review or Submit: you check each page and click those yourself.
(() => {
  if (window.__jah) return;
  window.__jah = true;

  const api = (path, opts = {}) => chrome.runtime.sendMessage({ type: "api", path, ...opts });
  const state = { jobId: "", reported: "", kind: "", saving: false, stop: false, run: null, pace: null, auto: null, autoInfo: null, info: null, sawDialog: false, filledSteps: new WeakSet(), lastStepKey: "", applied: new Set(), busy: false, minimized: false };

  // ---------- panel ----------
  const panel = document.createElement("div");
  panel.id = "jah-panel";
  document.documentElement.appendChild(panel);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  let status = "";
  function render() {
    panel.style.display = state.jobId || dialog() || isSearch() ? "" : "none";
    if (state.minimized) { panel.innerHTML = `<button class="sec" id="jah-max">Apply Helper</button>`; panel.querySelector("#jah-max").onclick = () => { state.minimized = false; render(); }; return; }
    const i = state.info;
    const job = i?.job;
    panel.innerHTML = `
      <button class="min" id="jah-min" title="Minimize">–</button>
      <h4>Job Autopilot Apply Helper</h4>
      ${!state.jobId ? `<div class="muted">Open a job to start.</div>` :
        job ? `<div><b>${esc(job.title)}</b> at ${esc(job.company)}</div><div class="muted">Score ${esc(job.score ?? "–")} ${esc(job.grade ?? "")} · ${esc(job.status)}${job.tailored ? " · tailored resume ready" : ""}</div>`
            : `<div class="muted">This job isn't in your Jobs list yet. The helper can still fill it from your saved answers and resume.</div>`}
      ${state.kind === "easy" ? `<div class="ok">Easy Apply job: click Easy Apply and the helper fills each page.</div>` : state.kind === "applied" ? `<div class="ok">You already applied to this job; it's marked applied in Job Autopilot.</div>` : state.kind === "external" ? `<div class="warn">Not Easy Apply: this job applies on the company's own site, so the helper can't fill it. The app now knows; press Next approved job.</div>` : ""}
      ${state.pace ? `<div class="muted">${esc(state.pace.message)}</div>` : ""}
      ${state.auto ? `<div class="warn">Auto-apply is applying to this job. <button class="sec" id="jah-autostop">Stop auto-apply</button></div>` :
        state.autoInfo?.enabled && !state.autoInfo?.paused ? `<div class="muted">Auto-apply on: ${state.autoInfo.doneToday} of ${state.autoInfo.target} today. <button class="sec" id="jah-autostop">Stop auto-apply</button></div>` :
        state.autoInfo?.paused ? `<div class="warn">Auto-apply paused: ${esc(state.autoInfo.paused)}</div>` : ""}
      ${i ? `<div class="muted">Applied today: ${i.appliedToday} of ${i.dailyCap}${i.savedAnswers < 6 ? ` · <span class="warn">add your saved answers in Settings</span>` : ""}</div>` : ""}
      ${i && i.appliedToday >= i.dailyCap ? `<div class="warn">You've reached your daily cap. You can change it in Settings.</div>` : ""}
      ${isSearch() ? searchBlock() : ""}
      <div id="jah-status" class="muted" style="margin-top:6px">${esc(status)}</div>
      <div>
        ${dialog() ? `<button id="jah-fill">Fill this page</button>` : ""}
        <button class="sec" id="jah-next">Next approved job</button>
      </div>`;
    panel.querySelector("#jah-min").onclick = () => { state.minimized = true; render(); };
    panel.querySelector("#jah-fill")?.addEventListener("click", () => fillStep(true));
    panel.querySelector("#jah-next").onclick = nextJob;
    panel.querySelector("#jah-save")?.addEventListener("click", () => savePages(false));
    panel.querySelector("#jah-saveall")?.addEventListener("click", () => savePages(true));
    panel.querySelector("#jah-stop")?.addEventListener("click", async () => { state.stop = true; await setRun(null); say("Stopping after this page…"); });
    panel.querySelector("#jah-runall")?.addEventListener("click", startRun);
    panel.querySelector("#jah-autostop")?.addEventListener("click", () => chrome.runtime.sendMessage({ type: "auto-stop" }, () => { say("Auto-apply stopped. Turn it back on from the Easy Apply page."); state.autoInfo = { ...(state.autoInfo || {}), paused: "Stopped by you" }; render(); }));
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
    const btns = deepAll("button, a").filter((b) => visible(b) && !b.closest("li, .job-card-container, [data-job-id], [componentkey^=\"job-card\"], #jah-panel"));
    const label = (b) => `${text(b)} ${b.getAttribute("aria-label") || ""}`.trim();
    // Already applied: the job's top card says "Applied 3 days ago" (cards in the results list are skipped).
    const inList = (el) => el.closest("li, .job-card-container, [data-job-id], [componentkey^=\"job-card\"], #jah-panel");
    if (deepAll("span, p, div, a").some((el) => el.childElementCount <= 2 && /^(applied \d+ (second|minute|hour|day|week|month)s? ago|application submitted\b.*)$/i.test(text(el)) && visible(el) && !inList(el))) return "applied";
    if (btns.some((b) => /^easy apply\b/i.test(text(b)) || /^easy apply to\b/i.test(b.getAttribute("aria-label") || ""))) return "easy";
    if (btns.some((b) => /on company website/i.test(b.getAttribute("aria-label") || "") || (/^apply$/i.test(text(b)) && /jobs-apply-button|apply/i.test(b.className + " " + label(b))))) return "external";
    return "";
  }
  const easyButton = () => deepAll("button, a").find((b) => visible(b) && !b.closest("li, .job-card-container, [data-job-id], [componentkey^=\"job-card\"], #jah-panel") &&
    (/^easy apply\b/i.test(text(b)) || /^easy apply to\b/i.test(b.getAttribute("aria-label") || "")));

  // ---------- auto-apply (only in a tab the extension opened for it, only when you turned it on) ----------
  // Words that mean LinkedIn wants automation to stop: a check, a warning, or a limit. Seeing one pauses auto-apply.
  const STOP_SIGNS = /security (check|verification)|verify (you('| a)re|that you are) (a )?human|captcha|unusual activity|automated (activity|behavio)|temporarily (restricted|limited)|you('ve| have) reached the (daily )?(application )?limit|too many (applications|requests)|try again later|account (has been )?restricted/i;
  const stopSign = () => /\/(checkpoint|authwall|login|uas\/login)/.test(location.pathname) ? "LinkedIn asked you to sign in or verify" :
    (STOP_SIGNS.exec(document.body.innerText || "") || [])[0] || "";
  const filledNow = (q) => q.type === "radio" || q.type === "checkbox" ? q.inputs.some((i) => i.checked)
    : q.type === "select" ? !!q.el.value && !/select an option/i.test(q.el.selectedOptions[0]?.text || "") : q.type === "file" ? true : !!String(q.el.value || "").trim();
  const answerOf = (q) => q.type === "radio" || q.type === "checkbox" ? q.options.filter((_, k) => q.inputs[k].checked).join(", ")
    : q.type === "select" ? (q.el.selectedOptions[0]?.text || "").trim() : q.type === "file" ? "(resume)" : String(q.el.value || "");
  const errorsIn = (d) => [...d.querySelectorAll("[role=alert], .artdeco-inline-feedback--error, [data-test-form-element-error-messages]")].map(text).filter(Boolean);
  const waitFor = async (fn, ms) => { for (let t = 0; t < ms; t += 500) { const v = fn(); if (v) return v; await sleep(500); } return null; };

  async function autoApply(task) {
    const done = (outcome, detail = "", answers = []) => {
      const [title, company] = pageJob();
      chrome.runtime.sendMessage({ type: "auto-done", outcome, detail, answers, linkedinId: task.linkedinId, title, company });
    };
    say("Auto-apply: reading the job page…");
    const kind = await waitFor(() => stopSign() ? "stop" : applyButton(), 20000);
    if (kind === "stop" || stopSign()) return done("paused", stopSign());
    if (kind === "applied") return done("applied_before", "LinkedIn shows you already applied.");
    if (kind === "external") return done("external", "Applies on the company's site.");
    const btn = easyButton();
    if (!btn) return done("error", "No Easy Apply button found.");
    await humanPause(1500, 3500);
    btn.click();
    state.sawDialog = true;
    state.applied.add(task.linkedinId); // the submission is recorded here, not by the manual-apply watcher
    const sent = [];
    for (let step = 0; step < 12; step++) {
      const d = await waitFor(() => dialog(), 15000);
      if (stopSign()) return done("paused", stopSign(), sent);
      if (!d) return done("error", "The Easy Apply form didn't open.", sent);
      await waitFor(() => !state.busy, 60000);
      state.lastStepKey = "";
      await fillStep(false);
      await waitFor(() => !state.busy, 60000);
      const qs = readQuestions(d);
      const missing = qs.filter((q) => q.required && !filledNow(q));
      if (missing.length) return done("needs_you", `Couldn't answer: ${missing.map((q) => q.label).join("; ").slice(0, 400)}`, sent);
      for (const q of qs) if (q.type !== "file") sent.push({ question: q.label, answer: answerOf(q) });
      const buttons = [...d.querySelectorAll("button")].filter(visible);
      const submit = buttons.find((b) => /submit application/i.test(text(b) + " " + (b.getAttribute("aria-label") || "")));
      const next = buttons.find((b) => /^(next|review|continue)\b/i.test(text(b)) || /continue to next step|review your application/i.test(b.getAttribute("aria-label") || ""));
      await humanPause(2000, 5000);
      if (submit) {
        submit.click();
        const ok = await waitFor(() => deepAll('dialog, [role="dialog"], [role="alert"], .artdeco-toast-item, h2, h3').some((el) => /your application was sent|application (was )?submitted/i.test(text(el))), 20000);
        return ok ? done("submitted", "", dedupe(sent)) : done(stopSign() ? "paused" : "error", stopSign() || "Submitted, but LinkedIn's confirmation didn't appear.", dedupe(sent));
      }
      if (!next) return done("needs_you", "Couldn't find the Next button.", sent);
      const before = qs.map((q) => q.label).join("|");
      next.click();
      await sleep(1500);
      const errs = errorsIn(d);
      if (errs.length && readQuestions(d).map((q) => q.label).join("|") === before) return done("needs_you", `LinkedIn said: ${errs.join("; ").slice(0, 400)}`, sent);
    }
    return done("error", "Too many form pages.", sent);
  }
  const dedupe = (list) => [...new Map(list.map((a) => [a.question, a])).values()];

  async function checkButton() {
    const id = state.jobId;
    if (!id || state.reported === id) return;
    const kind = applyButton();
    if (!kind) return;
    state.reported = id;
    state.kind = kind;
    render();
    // Wait a moment for the description to render, then send it along (jobs saved from a search have none yet).
    await sleep(1200);
    const desc = text(deepAll(".jobs-description__content, .jobs-description, #job-details, [data-testid='expandable-text-box']")[0]);
    await api("/api/helper/seen", { method: "POST", body: kind === "applied" ? { linkedinId: id, applied: true, description: desc.slice(0, 20000) } : { linkedinId: id, easyApply: kind === "easy", description: desc.slice(0, 20000) } });
    if (kind === "applied") { state.applied.add(id); loadInfo(); }
  }

  // ---------- saving a search's results to the app ----------
  // You run the search on LinkedIn; the helper reads the job cards LinkedIn shows (title, company, place, Easy Apply label)
  // and saves them. "Save all pages" moves through the result pages like you would: one page every few seconds.
  const isSearch = () => /\/jobs\/(search|search-results|collections)\b/.test(location.pathname);
  const searchKey = () => {
    const u = new URL(location.href);
    const keep = [...u.searchParams].filter(([k]) => /^(keywords|location|geoId|distance|f_.+)$/.test(k)).sort();
    return "jah-saved:" + keep.map(([k, v]) => `${k}=${v}`).join("&");
  };
  const savedIds = () => new Set(JSON.parse(sessionStorage.getItem(searchKey()) || "[]"));
  const addSaved = (ids) => { const all = savedIds(); ids.forEach((i) => all.add(i)); sessionStorage.setItem(searchKey(), JSON.stringify([...all])); return all.size; };
  const totalResults = () => { const m = (document.querySelector("main") || document.body).innerText.match(/([\d,]+)(\+?) results?\b/i); return m ? { n: Number(m[1].replace(/,/g, "")), plus: !!m[2] } : null; };

  function searchBlock() {
    const t = totalResults();
    const n = savedIds().size;
    return `<div style="margin:6px 0;padding:6px 0;border-top:1px solid #e5e7eb">
      <div><b>Save this search to Job Autopilot</b></div>
      <div class="muted">${n} saved${t ? ` of ${t.n}${t.plus ? "+" : ""} results` : ""} from this search.</div>
      ${state.run ? `<div class="muted">Saved search ${state.run.i + 1} of ${state.run.searches.length}: ${esc(state.run.searches[state.run.i]?.label)}</div>` : ""}
      ${state.saving ? `<button class="sec" id="jah-stop">Stop</button>` : `<button id="jah-saveall">Save all pages</button> <button class="sec" id="jah-save">Save this page</button>
        <div style="margin-top:4px"><button class="sec" id="jah-runall">Run all my saved searches</button></div>`}
    </div>`;
  }

  /** The job cards on the page: LinkedIn's new search page, the older list, or plain job links. */
  function cardsOnPage() {
    const out = new Map();
    const add = (id, box) => { if (id && /^\d+$/.test(id) && !out.has(id) && box) out.set(id, { id, url: `https://www.linkedin.com/jobs/view/${id}/`, lines: (box.innerText || "").split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 14) }); };
    for (const box of deepAll('[componentkey^="job-card-component-ref-"]')) add((box.getAttribute("componentkey") || "").replace("job-card-component-ref-", ""), box);
    for (const box of deepAll("[data-occludable-job-id], [data-job-id]")) add(box.getAttribute("data-occludable-job-id") || box.getAttribute("data-job-id"), box);
    for (const a of deepAll('a[href*="/jobs/view/"]')) { const m = a.href.match(/jobs\/view\/(?:[^/]*-)?(\d+)/); if (m && !a.closest("#jah-panel")) add(m[1], a.closest("li, article") || a.parentElement); }
    return [...out.values()].filter((c) => c.lines.length >= 2);
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const humanPause = (min, max) => sleep(min + Math.random() * (max - min));

  /** Scrolls the results list slowly to the bottom so LinkedIn loads every card on this page. */
  async function loadWholePage() {
    const first = deepAll('[componentkey^="job-card-component-ref-"], [data-occludable-job-id], [data-job-id]')[0];
    let list = first?.parentElement;
    while (list && !(list.scrollHeight > list.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(list).overflowY))) list = list.parentElement;
    if (!list) return;
    for (let y = 0; y < list.scrollHeight; y += Math.max(300, list.clientHeight * 0.8)) { list.scrollTo({ top: y, behavior: "smooth" }); await humanPause(350, 700); }
    list.scrollTo({ top: list.scrollHeight }); await humanPause(500, 900);
  }

  function nextPageButton() {
    const b = deepAll("button").find((x) => /^(view next page|next)$/i.test((x.getAttribute("aria-label") || x.innerText || "").trim()));
    return b && !b.disabled && b.getAttribute("aria-disabled") !== "true" ? b : null;
  }

  async function saveThisPage() {
    await loadWholePage();
    const cards = cardsOnPage();
    if (!cards.length) { say("No job cards found on this page."); return 0; }
    const r = await api("/api/helper/capture", { method: "POST", body: { page: location.href, cards } });
    if (!r.ok) { say(`Couldn't save: ${r.error}`); return -1; }
    addSaved(r.data.saved);
    return r.data.saved.length;
  }

  // ---------- running every saved search ----------
  // The run's state lives in the extension's storage, so it survives LinkedIn loading each new search page.
  const getRun = () => new Promise((r) => chrome.storage.local.get({ jahRun: null }, (x) => r(x.jahRun)));
  const setRun = (run) => new Promise((r) => chrome.storage.local.set({ jahRun: run }, r));

  async function startRun() {
    const r = await api("/api/helper/searches");
    if (!r.ok) return say(`Couldn't load your saved searches: ${r.error}`);
    if (!r.data.searches.length) return say("No saved searches yet. Add them on the Easy Apply page in Job Autopilot.");
    await setRun({ searches: r.data.searches, i: 0, saved: [], arriving: true, startedAt: Date.now() });
    say(`Running ${r.data.searches.length} saved searches. Opening the first…`);
    location.href = r.data.searches[0].url;
  }

  async function resumeRun() {
    const run = await getRun();
    if (!run || !run.arriving || !isSearch() || state.saving) return;
    if (Date.now() - run.startedAt > 3 * 3600e3) { await setRun(null); return; } // a run left over from hours ago
    run.arriving = false; await setRun(run);
    state.run = run; render();
    await humanPause(2500, 4000);
    await savePages(true);
    const after = await getRun();
    if (!after) { say("Stopped."); state.run = null; render(); return; } // Stop pressed
    after.saved = [...new Set([...after.saved, ...savedIds()])];
    after.i += 1;
    if (after.i >= after.searches.length || state.stop) {
      await setRun(null); state.run = null; render();
      return say(`All ${after.searches.length} searches done: ${after.saved.length} different jobs saved. Score and approve them on the Easy Apply page.`);
    }
    after.arriving = true; await setRun(after);
    say(`Search ${after.i} of ${after.searches.length} done (${after.saved.length} jobs so far). Next search in a few seconds…`);
    await humanPause(4000, 8000);
    location.href = after.searches[after.i].url;
  }

  async function savePages(all) {
    if (state.saving) return;
    state.saving = true; state.stop = false; render();
    try {
      for (let page = 1; page <= 20; page++) {
        say(`Saving page ${page}…`);
        const before = cardsOnPage().map((c) => c.id).join(",");
        const n = await saveThisPage();
        if (n < 0) break;
        render();
        const t = totalResults();
        say(`Saved ${savedIds().size}${t ? ` of ${t.n}${t.plus ? "+" : ""}` : ""} jobs from this search.`);
        const next = all && !state.stop ? nextPageButton() : null;
        if (!next) break;
        await humanPause(2500, 5000);
        next.click();
        // Wait for the next page's cards to replace this page's.
        for (let i = 0; i < 30 && cardsOnPage().map((c) => c.id).join(",") === before; i++) await sleep(500);
        await humanPause(1500, 3000);
      }
      const t = totalResults();
      say(`Done: ${savedIds().size}${t ? ` of ${t.n}${t.plus ? "+" : ""}` : ""} jobs saved. They're on the Easy Apply page in Job Autopilot, waiting to be scored.`);
    } finally { state.saving = false; render(); }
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
    state.pace = r.data.pace;
    if (r.data.hold) { render(); return say(r.data.hold); }
    if (!r.data.next) return say("No approved LinkedIn jobs left. Approve more on the Easy Apply page.");
    location.href = r.data.next.url;
  }

  api("/api/helper/auto").then((r) => { if (r.ok) { state.autoInfo = r.data; render(); } });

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
  setTimeout(resumeRun, 1500);
  chrome.runtime.sendMessage({ type: "auto-task" }, (task) => {
    if (chrome.runtime.lastError || !task) return;
    state.auto = task;
    render();
    setTimeout(() => autoApply(task).catch((e) => chrome.runtime.sendMessage({ type: "auto-done", outcome: "error", detail: String(e?.message || e), linkedinId: task.linkedinId })), 3000);
  });
  // Started from the Easy Apply page's "Run all my saved searches" link.
  if (/[?&#]jah=run-all\b/.test(location.href + document.referrer) && !sessionStorage.getItem("jah-run-started"))
    setTimeout(() => getRun().then((r) => { if (!r) { sessionStorage.setItem("jah-run-started", "1"); startRun(); } }), 2000);
})();
