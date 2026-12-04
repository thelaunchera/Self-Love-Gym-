-- slg-coach-automation-every-2-minutes; preserve existing schedule and enabled state.
select cron.alter_job(jobid := (select jobid from cron.job where jobname = 'slg-coach-automation-every-2-minutes'), command := $worker$
    select net.http_post(
      url := 'https://atrkarecooxkzmpkxrdu.supabase.co/functions/v1/slg-coach-automation-worker',
      headers := jsonb_build_object(
        'Content-Type','application/json',
        'x-slg-automation-token',(select decrypted_secret from vault.decrypted_secrets where name='slg_coach_automation_token')
      ),
      body := jsonb_build_object('trigger','pg_cron'),
      timeout_milliseconds := 20000
    ) where (exists(select 1 from public.coach_email_accounts where grant_status='valid') or exists(select 1 from public.coach_email_queue where status in ('pending','failed') and next_attempt_at<=now() and attempt_count<3) or exists(select 1 from public.coach_email_queue where status='sending' and locked_at<now()-interval '15 minutes'));$worker$);

-- slg-app-email-automation-every-2-minutes; preserve existing schedule and enabled state.
select cron.alter_job(jobid := (select jobid from cron.job where jobname = 'slg-app-email-automation-every-2-minutes'), command := $worker$
      select net.http_post(
        url := 'https://atrkarecooxkzmpkxrdu.supabase.co/functions/v1/slg-app-email-worker',
        headers := jsonb_build_object(
          'Content-Type','application/json',
          'x-slg-app-email-token',(select decrypted_secret from vault.decrypted_secrets where name='slg_app_email_worker_token')
        ),
        body := jsonb_build_object('trigger','pg_cron'),
        timeout_milliseconds := 20000
      ) where (exists(select 1 from public.slg_app_email_events where status in ('queued','failed') and next_attempt_at<=now() and attempt_count<3) or exists(select 1 from public.slg_app_email_events where status='sending' and locked_at<now()-interval '15 minutes'));$worker$);