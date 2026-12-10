const encoder=new TextEncoder();
const hex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,'0')).join('');
const bytes=s=>Uint8Array.from(s.match(/../g)||[],v=>parseInt(v,16));
export async function refreshStripeOAuth({coachId,env,repository,transport=fetch,mode='test'}){
 if(!['test','live'].includes(mode)||env.STRIPE_APPS_OAUTH_ENABLED!=='true'||env.STRIPE_APPS_LIVE_ENABLED!==(mode==='live'?'true':'false'))return {status:'unavailable'};
 const developerKey=mode==='live'?env.STRIPE_APPS_LIVE_KEY:env.STRIPE_APPS_TEST_KEY;
 if(!new RegExp('^(sk|rk)_'+mode+'_').test(developerKey||''))return {status:'unavailable'};
 let key;
 try{
 const raw=Uint8Array.from(atob(env.STRIPE_APPS_TOKEN_ENCRYPTION_KEY||''),c=>c.charCodeAt(0));
 if(raw.length!==32)return {status:'unavailable'};
 key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
 }catch{return {status:'unavailable'};}
 const claim=crypto.randomUUID();
 let acquired;
 try{acquired=await repository.claimRefresh(coachId,mode,claim);}catch{return {status:'unavailable'};}
 if(!acquired)return {status:'not_claimed'};
 // Never retry after a claim: Stripe may have rotated the token even if the response is lost.
 try{
 const aad=purpose=>encoder.encode(JSON.stringify([coachId,mode,acquired.accountId,purpose]));
 const p=acquired.refresh;
 if(p?.version!==1||! /^[a-f0-9]{24}$/.test(p.iv)||! /^(?:[a-f0-9]{2}){17,}$/.test(p.ciphertext))throw Error('Invalid encrypted token');
 const refresh=new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(p.iv),additionalData:aad('refresh')},key,bytes(p.ciphertext)));
 const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),10000);
 let token;
 try{
 const r=await transport('https://api.stripe.com/v1/oauth/token',{method:'POST',redirect:'error',signal:controller.signal,headers:{Authorization:'Basic '+btoa(developerKey+':'),'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',refresh_token:refresh})});
 if(!r.ok)throw Error('Exchange failed');
 token=await r.json();
 }finally{clearTimeout(timeout);}
 if(token.scope!=='stripe_apps'||token.token_type!=='bearer'||token.livemode!==(mode==='live')||token.stripe_user_id!==acquired.accountId||typeof token.access_token!=='string'||!token.access_token||typeof token.refresh_token!=='string'||!token.refresh_token||token.refresh_token===refresh)throw Error('Invalid token response');
 const encrypt=async(value,purpose)=>{const iv=crypto.getRandomValues(new Uint8Array(12));return {version:1,iv:hex(iv),ciphertext:hex(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(purpose)},key,encoder.encode(value)))};};
 const saved=await repository.finishRefresh(coachId,mode,claim,{accountId:acquired.accountId,access:await encrypt(token.access_token,'access'),refresh:await encrypt(token.refresh_token,'refresh'),expiresAt:new Date(Date.now()+3600000).toISOString()});
 return {status:saved?'refreshed':'reauthorize'};
 }catch{try{await repository.markReauthorizationRequired?.(coachId,claim);}catch{}return {status:'reauthorize'};}
}
