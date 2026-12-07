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
  'select historical_coach_id::text from public.slg_coach_identity_map where neon_user_id=$1::uuid limit 2',
  [principal.sub.toLowerCase()]);
 if(rows.length!==1||!uuid.test(rows[0].historical_coach_id))return null;
 return {coachId:rows[0].historical_coach_id.toLowerCase(),neonUserId:principal.sub.toLowerCase(),approved:true};
}
