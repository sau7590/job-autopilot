/**
 * Job Autopilot Gmail connector.
 * Install in the Gmail account where your job mail arrives (script.google.com, signed in as that account):
 *   1. New project, paste this file, set APP_URL and SECRET (copy both from the portal: Settings > Gmail connector).
 *   2. Run `install` once and approve Google's prompt (it asks to read mail and call the app's URL).
 * Every 10 minutes it sends new JOB mail only (sender, subject, date, text) to the app: job alerts, applicant tracking
 * systems (Greenhouse, Lever, Workday...), and messages whose subject is about an application or interview.
 * Everything else in the inbox stays in Gmail and is never read by the app. Your password never leaves Google,
 * and you can stop it anytime from the script's Triggers page.
 */
const APP_URL = 'https://YOUR-APP.vercel.app/api/inbound-email';
const SECRET = 'PASTE-FROM-PORTAL';
const MAX_BODY = 30000; // job-alert emails list many jobs; keep them all

// Only mail matching this Gmail search is sent to the app.
const JOB_SENDERS = [
  'jobalerts-noreply@linkedin.com', 'jobs-noreply@linkedin.com', 'jobs-listings@linkedin.com', 'inmail-hit-reply@linkedin.com',
  'indeed.com', 'indeedemail.com', 'glassdoor.com', 'ziprecruiter.com', 'dice.com', 'wellfound.com',
  'greenhouse.io', 'greenhouse-mail.io', 'lever.co', 'ashbyhq.com', 'myworkday.com', 'workday.com', 'myworkdayjobs.com',
  'smartrecruiters.com', 'icims.com', 'jobvite.com', 'taleo.net', 'successfactors.com', 'successfactors.eu', 'workablemail.com',
  'bamboohr.com', 'recruitee.com', 'eightfold.ai', 'phenompeople.com', 'avature.net', 'hirevue.com', 'codesignal.com', 'hackerrank.com',
];
const JOB_SUBJECTS = [
  '"your application"', '"application received"', '"thank you for applying"', '"thanks for applying"', '"application was sent"',
  '"application status"', 'interview', '"job alert"', '"next steps"', 'recruiter', 'candidate', 'assessment', '"offer letter"',
];
const JOB_QUERY = '(from:(' + JOB_SENDERS.join(' OR ') + ') OR (subject:(' + JOB_SUBJECTS.join(' OR ') + ') -category:promotions))';

function syncJobMail() {
  const props = PropertiesService.getScriptProperties();
  const since = Number(props.getProperty('since') || Date.now() - 14 * 864e5);
  const startedAt = Date.now();
  const threads = GmailApp.search('after:' + Math.floor(since / 1000) + ' -in:chats -in:sent ' + JOB_QUERY, 0, 100);
  const emails = [];
  threads.forEach(function (t) {
    t.getMessages().forEach(function (m) {
      if (m.getDate().getTime() <= since) return;
      emails.push({
        id: m.getId(),
        threadId: t.getId(),
        from: m.getFrom(),
        subject: m.getSubject(),
        body: m.getPlainBody().slice(0, MAX_BODY),
        receivedAt: m.getDate().toISOString(),
      });
    });
  });
  for (let i = 0; i < emails.length; i += 25) {
    const res = UrlFetchApp.fetch(APP_URL, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({ secret: SECRET, emails: emails.slice(i, i + 25) }),
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 200) throw new Error('App returned ' + res.getResponseCode() + ': ' + res.getContentText());
    Logger.log(res.getContentText());
  }
  props.setProperty('since', String(startedAt));
  Logger.log('Sent ' + emails.length + ' job emails');
}

/** Shows which emails would be sent, without sending anything. Run it to check the filter on your inbox. */
function preview() {
  const threads = GmailApp.search('newer_than:14d -in:chats -in:sent ' + JOB_QUERY, 0, 50);
  threads.forEach(function (t) { Logger.log(t.getMessages()[0].getFrom() + ' | ' + t.getFirstMessageSubject()); });
  Logger.log(threads.length + ' job threads in the last 14 days would be sent');
}

function install() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('syncJobMail').timeBased().everyMinutes(10).create();
  syncJobMail();
}
