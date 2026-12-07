import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('./worker.js',import.meta.url),'utf8');
const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const origin='https://gym.thelaunchera.com',name='__Secure-neon-auth.session_token',id='11111111-1111-4111-8111-111111111111';
const env={ENABLE_STAGING_SESSION:'true',NEON_SESSION_COOKIE_NAME:name,NEON_AUTH_URL:'https://example.neon.tech/neondb/auth'};
const req=(cookie='',o=origin,method='POST')=>new Request('https://worker.example/session',{method,headers:{Origin:o,Cookie:cookie}});
test('session route rejects missing, duplicate, foreign origin and disabled requests',async()=>{assert.equal((await worker.fetch(req(),env)).status,401);assert.equal((await worker.fetch(req(name+'=a; '+name+'=b'),env)).status,401);assert.equal((await worker.fetch(req(name+'=a','https://evil.example'),env)).status,403);assert.equal((await worker.fetch(req(),{})).status,404);assert.equal((await worker.fetch(req('',origin,'OPTIONS'),env)).status,204)});
test('only session cookie forwarded; verified identity required; outage fails closed',async()=>{const original=globalThis.fetch;try{let data={user:{id,emailVerified:true},session:{userId:id,expiresAt:new Date(Date.now()+60000).toISOString()}};globalThis.fetch=async(url,opts)=>{assert.equal(url,env.NEON_AUTH_URL+'/get-session');assert.equal(opts.headers.Cookie,name+'=fixture');return Response.json(data)};assert.equal((await worker.fetch(req('unrelated=secret; '+name+'=fixture'),env)).status,200);data.user.emailVerified=false;assert.equal((await worker.fetch(req(name+'=fixture'),env)).status,401);globalThis.fetch=async()=>{throw Error('offline')};assert.equal((await worker.fetch(req(name+'=fixture'),env)).status,503)}finally{globalThis.fetch=original}});

test('JWT signature, issuer, audience, expiry and verified identity',async()=>{
 const original=globalThis.fetch;
 const keys=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
 const jwk=await crypto.subtle.exportKey('jwk',keys.publicKey);jwk.kid='fixture';
 const e={...env,NEON_JWT_ISSUER:'https://example.neon.tech',NEON_JWT_AUDIENCE:'fixture-audience',STAGING_DATABASE_URL:'postgresql://fixture:fixture@ep-sweet-dream-be6npets.c-9.us-east-2.aws.neon.tech/neondb'};
 const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const claims={iss:e.NEON_JWT_ISSUER,aud:e.NEON_JWT_AUDIENCE,sub:id,exp:Math.floor(Date.now()/1000)+60};
 async function token(c=claims){const data=enc({alg:'EdDSA',kid:'fixture'})+'.'+enc(c);return data+'.'+Buffer.from(await crypto.subtle.sign('Ed25519',keys.privateKey,new TextEncoder().encode(data))).toString('base64url')}
 const call=t=>worker.fetch(new Request('https://worker.example/session',{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+t}}),e);
 try{
 globalThis.fetch=async(url,opts)=>{if(String(url).endsWith('/.well-known/jwks.json'))return Response.json({keys:[jwk]});assert.equal(String(url),'https://ep-sweet-dream-be6npets.c-9.us-east-2.aws.neon.tech/sql');const q=JSON.parse(opts.body);assert.match(q.query,/emailVerified/);return Response.json({rows:q.params[0]===id?[{id}]:[]})};
 const valid=await token();assert.equal((await call(valid)).status,200);
 assert.equal((await call(await token({...claims,sub:'22222222-2222-4222-8222-222222222222'}))).status,401);
 assert.equal((await call(await token({...claims,iss:'wrong'}))).status,401);
 assert.equal((await call(await token({...claims,aud:'wrong'}))).status,401);
 assert.equal((await call(await token({...claims,exp:1}))).status,401);
 const parts=valid.split('.');parts[1]=enc({...claims,sub:'22222222-2222-4222-8222-222222222222'});assert.equal((await call(parts.join('.'))).status,401);
 }finally{globalThis.fetch=original}
});
