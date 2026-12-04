begin;
create or replace function public.slg_coach_media_credentials() returns jsonb language sql stable security invoker set search_path = '' as $$
select jsonb_object_agg(name,decrypted_secret) from vault.decrypted_secrets where name in ('SLG_COACH_MAKE_SECRET','SLG_COACH_MAKE_WEBHOOK_URL');
$$;
revoke all on function public.slg_coach_media_credentials() from public, anon, authenticated;
grant execute on function public.slg_coach_media_credentials() to service_role;
commit;