-- Proof of submission: set when a confirmation email ("Thanks for applying", "Your application was sent to ...")
-- reaches the job inbox and is matched to the application.
alter table applications add column if not exists confirmed_at timestamptz;
alter table applications add column if not exists confirmation_subject text;
alter table applications add column if not exists confirmation_email_id text;
alter table applications drop constraint if exists applications_method_check;
alter table applications add constraint applications_method_check
  check (method in ('assisted','helper_fill','auto_submit','manual','email_detected'));
create index if not exists applications_job on applications (user_id, job_id);
