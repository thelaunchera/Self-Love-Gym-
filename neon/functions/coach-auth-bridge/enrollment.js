// Only invoked after signature, issuer, audience and subject verification.
// Fresh paying coaches receive their own canonical UUID; never adopt a legacy account by email.
export async function enrollCoach(sql, subject) {
  const rows = await sql`
    with eligible as (
      select u.id, lower(btrim(u.email)) as email
      from neon_auth."user" u
      where u.id = ${subject}::uuid and u."emailVerified" is true
        and not exists (select 1 from slg_private.auth_identity_map m where m.neon_auth_user_id=u.id or m.legacy_user_id=u.id)
        and not exists (select 1 from auth.users a where a.id=u.id or lower(btrim(a.email))=lower(btrim(u.email)))
        and exists (
          select 1 from public.coach_subscriptions s
          join public.slg_billing_prices p on p.stripe_price_id=s.price_id and p.status in ('active','legacy')
          where lower(btrim(s.email))=lower(btrim(u.email))
            and s.status in ('active','trialing') and s.checkout_verified is true
            and s.current_period_end>now()
        )
    ), parent as (
      insert into auth.users(id,email,aud,role,email_confirmed_at,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
      select id,email,'authenticated','authenticated',now(),now(),now(),'{"provider":"neon_auth"}'::jsonb,'{}'::jsonb from eligible
      on conflict do nothing returning id
    )
    insert into slg_private.auth_identity_map(legacy_user_id,neon_auth_user_id,mapping_status,verified_at)
    select id,id,'verified',now() from parent
    returning legacy_user_id
  `;
  return rows.length===1;
}
