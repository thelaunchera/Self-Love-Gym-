// Isolated Studio Web Push sender. RFC 8291 (aes128gcm) and RFC 8292 (VAPID).
// All crypto uses WebCrypto, supported by the existing Cloudflare Worker runtime.
// No provider requests occur except from the signed, owner-only test_push action.
const enc=new TextEncoder();
const concat=(...items)=>{const out=new Uint8Array(items.reduce((n,x)=>n+x.length,0));let offset=0;for(const item of items){out.set(item,offset);offset+=item.length}return out};
const b64url=bytes=>{let s="";for(let i=0;i<bytes.length;i++)s+=String.fromCharCode(bytes[i]);return btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"")};
const fromB64url=text=>{if(typeof text!=="string"||!/^[A-Za-z0-9_-]+$/.test(text))throw Error("Invalid encoded key");return Uint8Array.from(atob(text.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(text.length/4)*4,"=")),c=>c.charCodeAt(0))};
async function hmac(key,message){
 const imported=await crypto.subtle.importKey("raw",key,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 return new Uint8Array(await crypto.subtle.sign("HMAC",imported,message));
}
async function expand(prk,info,length){return (await hmac(prk,concat(info,new Uint8Array([1])))).slice(0,length)}
function assertEndpoint(value){
 if(typeof value!=="string"||value.length>2048)throw Error("Invalid push endpoint");
 const url=new URL(value);
 if(url.protocol!=="https:"||url.username||url.password||url.port||url.hash||url.search)throw Error("Invalid push endpoint");
 const host=url.hostname;
 if(!(["web.push.apple.com","fcm.googleapis.com","updates.push.services.mozilla.com"].includes(host)||host.endsWith(".push.apple.com")))throw Error("Push provider not permitted");
 return url;
}
export async function prepareStudioPush({endpoint,p256dh,authKey,vapidPublic,vapidPrivate,vapidSubject,body}){
 const url=assertEndpoint(endpoint);
 const receiver=fromB64url(p256dh),auth=fromB64url(authKey),publicRaw=fromB64url(vapidPublic),privateRaw=fromB64url(vapidPrivate);
 if(receiver.length!==65||receiver[0]!==4||auth.length!==16||publicRaw.length!==65||publicRaw[0]!==4||privateRaw.length!==32)throw Error("Invalid push key lengths");
 const subject=new URL(vapidSubject);
 if(!((subject.protocol==="mailto:"&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(subject.pathname)&&!subject.search&&!subject.hash)||(subject.protocol==="https:"&&subject.hostname&&!subject.username&&!subject.password)))throw Error("Invalid VAPID subject");
 const receiverKey=await crypto.subtle.importKey("raw",receiver,{name:"ECDH",namedCurve:"P-256"},false,[]);
 const ephemeral=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
 const senderPublic=new Uint8Array(await crypto.subtle.exportKey("raw",ephemeral.publicKey));
 const shared=new Uint8Array(await crypto.subtle.deriveBits({name:"ECDH",public:receiverKey},ephemeral.privateKey,256));
 const prkKey=await hmac(auth,shared);
 const ikm=await expand(prkKey,concat(enc.encode("WebPush: info"),new Uint8Array([0]),receiver,senderPublic),32);
 const salt=crypto.getRandomValues(new Uint8Array(16));
 const prk=await hmac(salt,ikm);
 const cek=await expand(prk,enc.encode("Content-Encoding: aes128gcm\0"),16);
 const nonce=await expand(prk,enc.encode("Content-Encoding: nonce\0"),12);
 const plaintext=enc.encode(JSON.stringify({body,tag:"slg-studio-test"}));
 if(plaintext.length>1000)throw Error("Push payload too large");
 const key=await crypto.subtle.importKey("raw",cek,{name:"AES-GCM"},false,["encrypt"]);
 const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv:nonce,tagLength:128},key,concat(plaintext,new Uint8Array([2]))));
 const header=concat(salt,new Uint8Array([0,0,16,0,65]),senderPublic);
 const payload=concat(header,ciphertext);
 if(payload.length>4096)throw Error("Push record too large");

 const publicJwk={kty:"EC",crv:"P-256",x:b64url(publicRaw.slice(1,33)),y:b64url(publicRaw.slice(33)),ext:true};
 const signing=await crypto.subtle.importKey("jwk",{...publicJwk,d:b64url(privateRaw)}, {name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
 const now=Math.floor(Date.now()/1000);
 const jwtHeader=b64url(enc.encode(JSON.stringify({typ:"JWT",alg:"ES256"})));
 const jwtClaims=b64url(enc.encode(JSON.stringify({aud:url.origin,exp:now+3600,sub:vapidSubject})));
 const signingInput=jwtHeader+"."+jwtClaims;
 const sig=new Uint8Array(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},signing,enc.encode(signingInput)));
 if(sig.length!==64)throw Error("Invalid VAPID signature");
 const jwt=signingInput+"."+b64url(sig);
 return {url:url.href,headers:{"Authorization":"vapid t="+jwt+", k="+vapidPublic,"Content-Encoding":"aes128gcm","Content-Type":"application/octet-stream","TTL":"60"},payload};
}
export async function sendStudioTestPush(env,device,{fetchProvider=fetch}={}){
 const request=await prepareStudioPush({endpoint:device.endpoint,p256dh:device.p256dh,authKey:device.auth_key,vapidPublic:env.WEB_PUSH_VAPID_PUBLIC_KEY,vapidPrivate:env.WEB_PUSH_VAPID_PRIVATE_KEY,vapidSubject:env.WEB_PUSH_VAPID_SUBJECT,body:"Self Love Gym Studio: push test / Prueba de notificación."});
 const res=await fetchProvider(request.url,{method:"POST",headers:request.headers,body:request.payload,redirect:"error",signal:AbortSignal.timeout(8000)});
 return {accepted:res.status===201||res.status===202,code:res.status};
}
