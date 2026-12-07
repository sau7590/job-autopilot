-- Why a job is marked Easy Apply: the strongest evidence seen so far (see src/lib/easyApply.ts).
--   helper_button / helper_external  the apply helper saw the job page's button (strongest)
--   search_card                      a captured LinkedIn search card showed the Easy Apply label
--   search_filter                    found by a LinkedIn search limited to Easy Apply
--   search_external_link             the search result linked to the company's site
--   alert_badge                      a LinkedIn alert email labeled it Easy Apply
alter table jobs add column if not exists easy_apply_source text;

-- Before this, the paid LinkedIn search marked every job Easy Apply because the scraper leaves the apply link empty.
-- Those flags carry no evidence, so reset them to unknown; the helper re-checks each job when it is opened.
update jobs set easy_apply = null
where id like 'linkedin_jobs:%' and easy_apply is not null and easy_apply_source is null;
