-- Proposed independent migration; not applied. Preserve existing server-only RPC.
create or replace function public.slg_make_freebie_webhook_url()
returns text
language sql
security definer
set search_path = public, vault
as $$ select decrypted_secret from vault.decrypted_secrets where name='slg_make_freebie_webhook' limit 1 $$;
revoke all on function public.slg_make_freebie_webhook_url() from public, anon, authenticated;
grant execute on function public.slg_make_freebie_webhook_url() to service_role;
