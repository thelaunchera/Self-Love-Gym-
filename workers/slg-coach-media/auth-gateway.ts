import {decodeProtectedHeader, importJWK, jwtVerify} from "jose";
import {resolveCoachIdentity,type IdentityLookup,type CoachIdentity} from "./identity-resolver";
export type AuthConfig={issuer:string;audience:string;jwksUrl:string};
const issuer="https://ep-soft-rice-beei6dq0.neonauth.c-9.us-east-2.aws.neon.tech";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export class MediaAuthUnavailable extends Error {constructor(readonly stage:"verification_key"|"identity_lookup"){super("Media authorization unavailable");}}
export function createCoachAuth(config:AuthConfig,lookup:IdentityLookup){
 // Production issuer and audience are fixed below. Legacy remote JWKS configuration is not used.
 // The database repository independently pins the production branch and scoped role.
 return async function authenticate(request:Request):Promise<CoachIdentity|null>{
  const match=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(request.headers.get("authorization")||"");
  if(!match||match[1].length>8192)return null;
  let header;try{header=decodeProtectedHeader(match[1]);}catch{return null;}
  if(header.alg!=="EdDSA"||typeof header.kid!=="string"||!uuid.test(header.kid)||header.crit!==undefined)return null;
  // Match existing production Gym verifier: resolve only current public key from pinned Neon.
  let rows;try{rows=(await lookup.query("select public_key from slg_media_api.verification_key($1::uuid)",[header.kid])).rows as unknown as {public_key:{kty:string;crv:string;x:string}}[];}catch{throw new MediaAuthUnavailable("verification_key");}
  if(rows.length!==1)return null;
  const key=rows[0].public_key;
  if(!key||key.kty!=="OKP"||key.crv!=="Ed25519"||!/^[A-Za-z0-9_-]{43}$/.test(key.x))throw new MediaAuthUnavailable("verification_key");
  let payload;try{({payload}=await jwtVerify(match[1],await importJWK({kty:"OKP",crv:"Ed25519",x:key.x},"EdDSA"),{issuer,audience:issuer,algorithms:["EdDSA"],requiredClaims:["iss","aud","sub","exp"]}));}catch{return null;}
  if(typeof payload.sub!=="string"||!uuid.test(payload.sub))return null;
  try{return await resolveCoachIdentity({sub:payload.sub,issuer:payload.iss!,audience:payload.aud!},lookup,issuer,issuer);}catch{throw new MediaAuthUnavailable("identity_lookup");}
 };
}
