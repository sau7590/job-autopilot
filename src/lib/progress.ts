/**
 * Live scan progress: which way of finding jobs is running, which are done, and how many jobs each found so far.
 * The scan worker keeps one row per user in scan_live; the portal polls it and shows a progress bar per step.
 */
export type StepKey = "prepare" | "boards" | "career_pages" | "linkedin_jobs" | "indeed" | "linkedin_posts" | "scoring" | "saving";
export type StepStatus = "waiting" | "running" | "done" | "skipped" | "failed";

export interface ProgressStep {
  key: StepKey;
  label: string;
  status: StepStatus;
  /** Searches, companies or jobs handled so far, out of total. */
  done?: number;
  total?: number;
  /** Jobs found by this step so far. */
  jobs?: number;
  /** Why it was skipped, or what failed. */
  note?: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface ScanProgress {
  trigger: string;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  error?: string;
  /** Which source groups this scan ran (empty = all). */
  sources?: string[];
  /** Filled in when the scan is saved. */
  summary?: { fetched: number; newJobs: number; passed: number; scored: number; strong: number; waiting: number };
  steps: ProgressStep[];
}

export const STEP_LABELS: [StepKey, string][] = [
  ["prepare", "Getting ready (network companies, new job boards)"],
  ["boards", "Company job boards (Greenhouse, Lever, Ashby, Workday, SmartRecruiters)"],
  ["career_pages", "Company career sites"],
  ["linkedin_jobs", "LinkedIn job searches (your rules)"],
  ["indeed", "Indeed searches (your rules)"],
  ["linkedin_posts", "LinkedIn hiring posts"],
  ["scoring", "Scoring with Claude"],
  ["saving", "Saving results"],
];

export interface ProgressReporter {
  set(key: StepKey, patch: Partial<Omit<ProgressStep, "key" | "label">>): void;
  /** Adds to a step's done count and job count. */
  add(key: StepKey, done: number, jobs?: number): void;
}

export const noProgress: ProgressReporter = { set() {}, add() {} };

/** Keeps the progress in memory and saves it at most every `everyMs`, plus once at the end. */
export class ProgressTracker implements ProgressReporter {
  state: ScanProgress;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<void> = Promise.resolve();

  constructor(trigger: string, private save: (p: ScanProgress) => Promise<void>, private everyMs = 3000, now = () => new Date(), sources: string[] = []) {
    this.now = now;
    const t = now().toISOString();
    this.state = { trigger, startedAt: t, updatedAt: t, sources, steps: STEP_LABELS.map(([key, label]) => ({ key, label, status: "waiting" })) };
    this.flush();
  }
  private now: () => Date;

  private step(key: StepKey) { return this.state.steps.find((s) => s.key === key)!; }

  set(key: StepKey, patch: Partial<Omit<ProgressStep, "key" | "label">>) {
    const s = this.step(key);
    const t = this.now().toISOString();
    if (patch.status === "running" && s.status !== "running") s.startedAt = t;
    if (patch.status && ["done", "skipped", "failed"].includes(patch.status)) s.finishedAt = t;
    Object.assign(s, patch);
    this.schedule();
  }

  add(key: StepKey, done: number, jobs = 0) {
    const s = this.step(key);
    s.done = (s.done ?? 0) + done;
    s.jobs = (s.jobs ?? 0) + jobs;
    this.schedule();
  }

  private schedule() {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, this.everyMs);
  }

  flush(): Promise<void> {
    this.state.updatedAt = this.now().toISOString();
    const snapshot = JSON.parse(JSON.stringify(this.state)) as ScanProgress;
    this.saving = this.saving.then(() => this.save(snapshot)).catch((e) => console.warn(`Scan progress not saved: ${e?.message ?? e}`));
    return this.saving;
  }

  summarize(summary: NonNullable<ScanProgress["summary"]>) { this.state.summary = summary; this.schedule(); }

  /** Marks the scan finished; any step that never started is shown as skipped. */
  async finish(error?: string) {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    for (const s of this.state.steps) {
      if (s.status === "waiting") { s.status = "skipped"; s.note ??= "did not run in this scan"; }
      if (s.status === "running") { s.status = error ? "failed" : "done"; s.finishedAt = this.now().toISOString(); }
    }
    this.state.finishedAt = this.now().toISOString();
    if (error) this.state.error = error.slice(0, 500);
    await this.flush();
  }
}

/** Share of the scan finished, 0 to 1: finished steps count fully, a running step by its done/total. */
export function overallShare(p: ScanProgress): number {
  if (p.finishedAt) return 1;
  const steps = p.steps;
  let sum = 0;
  for (const s of steps) {
    if (s.status === "done" || s.status === "skipped" || s.status === "failed") sum += 1;
    else if (s.status === "running") sum += s.total ? Math.min(1, (s.done ?? 0) / s.total) * 0.95 : 0.3;
  }
  return Math.min(0.99, sum / steps.length);
}
