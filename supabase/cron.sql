-- Run in the Supabase SQL editor. Safe to run more than once: it replaces the old secret and the old job.
-- It calls the protected tick endpoint every 10 minutes, around the clock (mail is checked outside market hours too).
-- The tick secret lives in Vault. Never put the real value in this file or in git.
-- For a ready-to-paste copy with the secret filled in, see supabase/cron.local.sql (gitignored, created on your machine).

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 1. Store the secret (replace the placeholder with the TICK_SECRET value from .env.local).
delete from vault.secrets where name = 'anchorline_tick_secret';
select vault.create_secret('<TICK_SECRET value>', 'anchorline_tick_secret');

-- 2. Remove any earlier version of the job, then schedule it again.
select cron.unschedule(jobid) from cron.job where jobname = 'anchorline-tick';
select cron.schedule('anchorline-tick', '*/10 * * * *', $$
  select net.http_post(
    url := 'https://anchorline-agent.vercel.app/api/tick',
    headers := jsonb_build_object('x-tick-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'anchorline_tick_secret'), 'content-type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
$$);

-- 3. Check it. After the next ten-minute mark, run these two queries.
--    The job should be listed and active:
--      select jobid, jobname, schedule, active from cron.job where jobname = 'anchorline-tick';
--    Each response should show status_code 200 (401 means the secret does not match):
--      select id, status_code, left(content, 120) as body, created from net._http_response order by created desc limit 5;
