/** Server-only JWT verification boundary for SLG Coach Desk.
 * The trusted issuer, audience and JWKS URL MUST be configured server-side.
 * Do not substitute the Better Auth session cookie for a signed access JWT.
 * Deployed worker should import jose and call this before resolving coach IDs.
 */
import {createRemoteJWKSet,jwtVerify} from "jose";
import {resolveCoachIdentity,type IdentityLookup,type CoachIdentity} from "./identity-resolver";
export type AuthConfig={issuer:string;audience:string;jwksUrl:string};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cache=new Map<string,ReturnType<typeof createRemoteJWKSet>>();
export function createCoachAuth(config:AuthConfig,lookup:IdentityLookup){
 const base=new URL(config.issuer);
 const jwks=new URL(config.jwksUrl);
 if(base.protocol!=="https:"||jwks.protocol!=="https:"||!config.audience||
  base.username||base.password||jwks.username||jwks.password||jwks.origin!==base.origin||
  !jwks.pathname.endsWith("/.well-known/jwks.json"))throw new Error("Invalid Neon Auth verification configuration");
 const cacheKey=jwks.href;
 let keyset=cache.get(cacheKey);
 if(!keyset){keyset=createRemoteJWKSet(jwks,{timeoutDuration:5000,cooldownDuration:30000,cacheMaxAge:300000});cache.set(cacheKey,keyset);}
 return async function authenticate(request:Request):Promise<CoachIdentity|null>{
  const auth=request.headers.get("authorization")||"";
  const match=/^Bearer ([A-Za-z0-9_\-.]+)$/.exec(auth);
  if(!match||match[1].length>8192)return null;
  try{
   const {payload}=await jwtVerify(match[1],keyset!,{
    issuer:config.issuer,audience:config.audience,clockTolerance:5,
    algorithms:["EdDSA"],requiredClaims:["iss","aud","sub","iat","exp"],maxTokenAge:"16m"
   });
   if(typeof payload.sub!=="string"||!uuid.test(payload.sub)||typeof payload.exp!=="number"||
    typeof payload.iat!=="number"||payload.iat>Date.now()/1000+5)return null;
   return await resolveCoachIdentity(
    {sub:payload.sub,issuer:payload.iss!,audience:payload.aud!},
    lookup,config.issuer,config.audience);
  }catch{return null;}
 };
}
