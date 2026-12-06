/**
 * Job Autopilot Gmail connector.
 * Install in the dedicated job-search Gmail account (script.google.com, signed in as that account):
 *   1. New project, paste this file, set APP_URL and SECRET (copy both from the portal: Settings > Gmail).
 *   2. Run `install` once and approve Google's prompt (it asks to read mail and call the app's URL).
 * Every 10 minutes it sends new mail (sender, subject, date, text) to the app. Your password never leaves Google,
 * and you can stop it anytime from the script's Triggers page.
 */
const APP_URL = 'https://YOUR-APP.vercel.app/api/inbound-email';
const SECRET = 'PASTE-FROM-PORTAL';
const MAX_BODY = 30000; // job-alert emails list many jobs; keep them all

function syncJobMail() {
  const props = PropertiesService.getScriptProperties();
  const since = Number(props.getProperty('since') || Date.now() - 14 * 864e5);
  const startedAt = Date.now();
  const threads = GmailApp.search('after:' + Math.floor(since / 1000) + ' -in:chats -in:sent', 0, 100);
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
  Logger.log('Sent ' + emails.length + ' emails');
}

function install() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('syncJobMail').timeBased().everyMinutes(10).create();
  syncJobMail();
}
