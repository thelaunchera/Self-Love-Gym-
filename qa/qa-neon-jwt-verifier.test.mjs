import assert from 'node:assert/strict';
import { test } from 'node:test';
import { webcrypto } from 'node:crypto';
import { checkJwtLocally } from '../public/auth-staging/jwt-verifier.js';

const AUTH = 'https://ep-sweet-dream-be6npets.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth';
const user = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const keys = await webcrypto.subtle.generateKey('Ed25519',true,['sign','verify']);
const publicKey = await webcrypto.subtle.exportKey('jwk',keys.publicKey);
publicKey.kid = 'fixture-key';
const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
const now = Math.floor(Date.now()/1000);
const claims = {iss:new URL(AUTH).origin,aud:'test-audience',sub:user,iat:now-10,exp:now+240};
async function token(overrides={},keyPair=keys) {
 const input=encode({alg:'EdDSA',kid:'fixture-key'})+'.'+encode({...claims,...overrides});
 const signature=await webcrypto.subtle.sign('Ed25519',keyPair.privateKey,new TextEncoder().encode(input));
 return input+'.'+Buffer.from(signature).toString('base64url');
}
const jwksFetcher=async url=>{
 assert.equal(url,AUTH+'/.well-known/jwks.json');
 return Response.json({keys:[publicKey]});
};

test('valid Ed25519 signature and verified session identity pass',async()=>{
 const result=await checkJwtLocally(await token(),user,AUTH,jwksFetcher);
 assert.equal(result.audience,'test-audience');
 assert.ok(result.expires.startsWith(new Date(claims.exp*1000).toISOString().slice(0,10)));
});
test('different signed subject fails despite valid signature',async()=>{
 await assert.rejects(checkJwtLocally(await token({sub:other}),user,AUTH,jwksFetcher),/subject differs/);
});
test('wrong issuer and expired JWT fail closed',async()=>{
 await assert.rejects(checkJwtLocally(await token({iss:'https://untrusted.example'}),user,AUTH,jwksFetcher),/issuer/);
 await assert.rejects(checkJwtLocally(await token({exp:now-1}),user,AUTH,jwksFetcher),/expired/);
});
test('modified payload cannot pass signature verification',async()=>{
 const original=(await token()).split('.');
 original[1]=encode({...claims,sub:user,aud:'malicious'});
 await assert.rejects(checkJwtLocally(original.join('.'),user,AUTH,jwksFetcher),/signature is invalid/);
});
test('token signed with foreign private key does not verify',async()=>{
 const foreign=await webcrypto.subtle.generateKey('Ed25519',true,['sign','verify']);
 await assert.rejects(checkJwtLocally(await token({},foreign),user,AUTH,jwksFetcher),/signature is invalid/);
});
test('missing audience and missing issued-at claim fail closed',async()=>{
 await assert.rejects(checkJwtLocally(await token({aud:''}),user,AUTH,jwksFetcher),/audience/);
 await assert.rejects(checkJwtLocally(await token({iat:null}),user,AUTH,jwksFetcher),/issued-at/);
});
