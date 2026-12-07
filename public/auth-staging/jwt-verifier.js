// Local-only verification: never send, print, persist, or log a bearer token.
export async function checkJwtLocally(token,sessionUserId,authBase,fetcher=fetch){
 if(typeof token!=='string'||token.split('.').length!==3||token.length>8192)throw Error('JWT is not a valid compact token');
 const [h,p,s]=token.split('.');
 function decode(segment){
  const normalized=segment.replace(/-/g,'+').replace(/_/g,'/');
  const bytes=atob(normalized.padEnd(Math.ceil(normalized.length/4)*4,'='));
  return Uint8Array.from(bytes,c=>c.charCodeAt(0));
 }
 const header=JSON.parse(new TextDecoder().decode(decode(h)));
 const payload=JSON.parse(new TextDecoder().decode(decode(p)));
 if(header?.alg!=='EdDSA'||typeof header.kid!=='string'||header.crit!==undefined)throw Error('Unexpected signing algorithm or key');
 const issuer=new URL(authBase).origin;
 const now=Date.now()/1000;
 if(payload?.iss!==issuer)throw Error('JWT issuer does not match the Neon Auth staging issuer');
 if(payload?.sub!==sessionUserId)throw Error('JWT subject differs from the verified Neon Auth session');
 if(!Number.isFinite(payload?.exp)||payload.exp<=now)throw Error('JWT has expired');
 if(payload?.nbf!==undefined&&(!Number.isFinite(payload.nbf)||payload.nbf>now+5))throw Error('JWT is not yet valid');
 if(!Number.isFinite(payload?.iat)||payload.iat>now+5)throw Error('JWT issued-at claim is missing or invalid');
 const aud=payload?.aud;
 if(!(typeof aud==='string'&&aud.length>0)&&!(Array.isArray(aud)&&aud.some(x=>typeof x==='string'&&x.length>0)))throw Error('JWT audience claim is missing');
 const keyResponse=await fetcher(authBase+'/.well-known/jwks.json',{cache:'no-store',credentials:'omit'});
 if(!keyResponse.ok)throw Error('Neon signing keys unavailable');
 const jwks=await keyResponse.json();
 const candidates=Array.isArray(jwks?.keys)?jwks.keys:[];
 const publicKey=candidates.find(k=>k.kid===header.kid&&k.kty==='OKP'&&k.crv==='Ed25519'&&(!k.use||k.use==='sig'));
 if(!publicKey)throw Error('Signing key not found in Neon staging JWKS');
 const key=await crypto.subtle.importKey('jwk',publicKey,{name:'Ed25519'},false,['verify']);
 const verified=await crypto.subtle.verify({name:'Ed25519'},key,decode(s),new TextEncoder().encode(h+'.'+p));
 if(!verified)throw Error('JWT signature is invalid');
 // The issuer, subject, expiry and signature are proven; the Worker must independently pin its own audience.
 return {audience:Array.isArray(aud)?aud.join(', '):aud, expires:new Date(payload.exp*1000).toISOString()};
}

