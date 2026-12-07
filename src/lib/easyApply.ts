/**
 * How the app decides whether a job is a LinkedIn Easy Apply job.
 *
 * Only LinkedIn's own job page can say for sure: it shows either an "Easy Apply" button (the application happens in a
 * LinkedIn form) or an "Apply" button that sends you to the company's own site. Everything else is a hint.
 * Each job keeps the strongest piece of evidence seen so far (easy_apply_source), and a weaker hint never overrides a
 * stronger one. This file is shared by the scans, the API and the portal, so the rule shown in the UI is the rule used.
 */

export type EasyApplyEvidence =
  /** The apply helper saw LinkedIn's "Easy Apply" button on the job page. */
  | "helper_button"
  /** The apply helper saw an "Apply" button that goes to the company's site. */
  | "helper_external"
  /** The job's card on a LinkedIn search page you captured showed the "Easy Apply" label. */
  | "search_card"
  /** The job came from a LinkedIn search filtered to Easy Apply (f_AL=true). */
  | "search_filter"
  /** The search result carried a link to apply on the company's site. */
  | "search_external_link"
  /** A LinkedIn job-alert email showed "Easy Apply" next to the job. */
  | "alert_badge";

export const EVIDENCE_RANK: Record<EasyApplyEvidence, number> = {
  helper_button: 4, helper_external: 4, search_card: 3, search_external_link: 2, search_filter: 2, alert_badge: 1,
};

export const EVIDENCE_TEXT: Record<EasyApplyEvidence, string> = {
  helper_button: "The apply helper saw LinkedIn's Easy Apply button on the job page.",
  helper_external: "The apply helper saw that the job page's Apply button goes to the company's own site.",
  search_card: "Its card on a LinkedIn search page you captured showed the Easy Apply label.",
  search_filter: "It came from a LinkedIn search limited to Easy Apply jobs.",
  search_external_link: "LinkedIn's search result linked to the company's own application site.",
  alert_badge: "A LinkedIn job-alert email showed Easy Apply next to it.",
};

/** What each evidence means for the job. */
export const EVIDENCE_VALUE: Record<EasyApplyEvidence, boolean> = {
  helper_button: true, helper_external: false, search_card: true, search_filter: true, search_external_link: false, alert_badge: true,
};

export type EasyApplyStatus = "confirmed" | "likely" | "external" | "unknown" | "not_linkedin";

export const STATUS_LABEL: Record<EasyApplyStatus, string> = {
  confirmed: "Easy Apply",
  likely: "Likely Easy Apply",
  external: "Company site",
  unknown: "Not checked",
  not_linkedin: "Not on LinkedIn",
};

/** The rule, in words, for the portal. */
export const EASY_APPLY_RULE = [
  "Easy Apply: LinkedIn's Easy Apply button was seen, either by the apply helper on the job page or as the Easy Apply label on a search page you captured.",
  "Likely Easy Apply: the job came from a LinkedIn search limited to Easy Apply, or a LinkedIn alert email labeled it Easy Apply. The helper confirms it when you open the job.",
  "Company site: LinkedIn sends you to the company's own application. The helper can't fill those, so they stay out of the Easy Apply list.",
  "Not checked: a LinkedIn job with no evidence either way yet (for example from an alert email without a label, or a LinkedIn search that wasn't limited to Easy Apply). Opening it with the helper installed checks it.",
  "Stronger evidence always wins: the job page beats a search card, which beats a search filter, which beats an alert email.",
];

export function isLinkedinJob(j: { id: string; source?: string | null }): boolean {
  return j.id.startsWith("linkedin_jobs:");
}

export function easyApplyStatus(j: { id: string; source?: string | null; easy_apply: boolean | null; easy_apply_source?: string | null }): EasyApplyStatus {
  if (!isLinkedinJob(j)) return "not_linkedin";
  const ev = j.easy_apply_source as EasyApplyEvidence | null | undefined;
  if (ev && ev in EVIDENCE_RANK) {
    if (!EVIDENCE_VALUE[ev]) return "external";
    return EVIDENCE_RANK[ev] >= 3 ? "confirmed" : "likely";
  }
  // No recorded evidence: an older row, or a job no source could tell about.
  return j.easy_apply === false ? "external" : "unknown";
}

export function evidenceText(j: { easy_apply_source?: string | null }): string {
  const ev = j.easy_apply_source as EasyApplyEvidence | null | undefined;
  return ev && ev in EVIDENCE_TEXT ? EVIDENCE_TEXT[ev] : "No evidence yet. Open the job with the apply helper installed to check it.";
}

/** Whether new evidence should replace what is stored. Equal strength replaces too, so the latest look wins. */
export function strongerEvidence(next: EasyApplyEvidence, current: string | null | undefined): boolean {
  const cur = current && current in EVIDENCE_RANK ? EVIDENCE_RANK[current as EasyApplyEvidence] : 0;
  return EVIDENCE_RANK[next] >= cur && next !== current;
}
