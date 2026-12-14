-- Run ONCE in the Supabase SQL editor after deploying. Replace the two placeholders. Not applied automatically.
-- Calls the protected tick endpoint every 10 minutes, around the clock (mail is checked outside market hours too).
-- Keep the secret in Vault, never in this file or in git.
--   select vault.create_secret('<TICK_SECRET value>', 'anchorline_tick_secret');
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('anchorline-tick', '*/10 * * * *', $$
  select net.http_post(
    url := 'https://<YOUR-VERCEL-DOMAIN>/api/tick',
    headers := jsonb_build_object('x-tick-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'anchorline_tick_secret'), 'content-type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
$$);
