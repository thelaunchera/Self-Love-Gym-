/** Server-only identity resolver for the private Gym API.
 * The caller MUST verify Neon Auth JWT signature (branch JWKS), issuer,
 * audience, expiry and subject before invoking this module.
 * Never accept an identity or coach_id from request JSON or client headers.
 */
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type VerifiedNeonPrincipal={sub:string;issuer:string;audience:string|string[]};
export type CoachIdentity={coachId:string;neonUserId:string;approved:boolean};
export type IdentityLookup={query:(sql:string,values:unknown[])=>Promise<{rows:Array<{historical_coach_id:string}>}>};
export async function resolveCoachIdentity(principal:VerifiedNeonPrincipal|null,db:IdentityLookup,expectedIssuer:string,expectedAudience:string):Promise<CoachIdentity|null>{
 if(!principal||!uuid.test(principal.sub)||principal.issuer!==expectedIssuer||
 !(Array.isArray(principal.audience)?principal.audience.includes(expectedAudience):principal.audience===expectedAudience))return null;
 const {rows}=await db.query(
   `select m.legacy_user_id::text as historical_coach_id
 from slg_private.auth_identity_map m
 join neon_auth."user" u on u.id=m.neon_auth_user_id
 join auth.users a on a.id=m.legacy_user_id
 where m.neon_auth_user_id=$1::uuid and m.mapping_status='verified' and m.verified_at is not null
 and u."emailVerified" is true and coalesce(u.banned,false)=false
 and lower(btrim(a.email))=lower(btrim(u.email))
 and (exists(select 1 from public.app_admins x where x.user_id=m.legacy_user_id)
 or (a.email_confirmed_at is not null and exists(
 select 1 from public.coach_subscriptions s join public.slg_billing_prices p on p.stripe_price_id=s.price_id
 where s.email=lower(btrim(a.email)) and s.status in ('active','trialing') and s.checkout_verified=true
 and s.current_period_end>now() and p.status in ('active','legacy')))) limit 2`,
  [principal.sub.toLowerCase()]);
 if(rows.length!==1||!uuid.test(rows[0].historical_coach_id))return null;
 return {coachId:rows[0].historical_coach_id.toLowerCase(),neonUserId:principal.sub.toLowerCase(),approved:true};
}
