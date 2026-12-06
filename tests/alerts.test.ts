import { describe, expect, it } from "vitest";
import { isJobAlert, jobsFromAlert } from "@/agents/alerts";

const linkedin = {
  id: "m1", from: "LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>", subject: "\"forward deployed engineer\": Databricks - AI Engineer and more", receivedAt: "2026-12-06T13:00:00Z",
  body: `Your job alert for forward deployed engineer in United States
New jobs match your preferences.

AI Engineer – Forward Deployed Engineering (AI FDE)
Databricks
United States
3 connections
View job: https://www.linkedin.com/comm/jobs/view/4434848440/?trackingId=abc%3D%3D&refId=x

---------------------------------------------------------

Forward-Deployed Engineer (FDE/GTM)
NTT DATA North America
Plano, TX (Remote)
Easy Apply
View job: https://www.linkedin.com/comm/jobs/view/4400000001/?trackingId=def

---------------------------------------------------------
See all jobs: https://www.linkedin.com/comm/jobs/search?keywords=forward
Unsubscribe: https://www.linkedin.com/comm/psettings/email-unsubscribe`,
};

const indeed = {
  id: "m2", from: "Indeed <alert@indeed.com>", subject: "15 new Applied AI Manager jobs in Dallas, TX", receivedAt: "2026-12-06T13:00:00Z",
  body: `Applied AI Manager jobs in Dallas, TX

Manager, Applied AI
Toyota Connected - Plano, TX
$180,000 - $220,000 a year
Just posted
https://www.indeed.com/rc/clk?jk=0123456789abcdef&from=ja

Senior Manager, Machine Learning
Capital One - Plano, TX
https://cts.indeed.com/v3/H4s?url=https%3A%2F%2Fwww.indeed.com%2Fviewjob%3Fjk%3Dfedcba9876543210 https://www.indeed.com/viewjob?jk=fedcba9876543210`,
};

describe("job alert emails", () => {
  it("recognizes alert emails", () => {
    expect(isJobAlert(linkedin)).toBe(true);
    expect(isJobAlert(indeed)).toBe(true);
    expect(isJobAlert({ from: "recruiter@acme.com", subject: "Hello", body: "Let's talk" })).toBe(false);
  });
  it("reads LinkedIn jobs with title, company and place", () => {
    const jobs = jobsFromAlert(linkedin);
    expect(jobs.map((j) => [j.id, j.title, j.company, j.location])).toEqual([
      ["linkedin_jobs:4434848440", "AI Engineer – Forward Deployed Engineering (AI FDE)", "Databricks", "United States"],
      ["linkedin_jobs:4400000001", "Forward-Deployed Engineer (FDE/GTM)", "NTT DATA North America", "Plano, TX (Remote)"],
    ]);
    expect(jobs[1].remote).toBe(true);
    expect(jobs[0].url).toBe("https://www.linkedin.com/jobs/view/4434848440");
  });
  it("reads Indeed jobs where company and place share a line", () => {
    const jobs = jobsFromAlert(indeed);
    expect(jobs.map((j) => [j.title, j.company, j.location])).toEqual([
      ["Manager, Applied AI", "Toyota Connected", "Plano, TX"],
      ["Senior Manager, Machine Learning", "Capital One", "Plano, TX"],
    ]);
  });
});
