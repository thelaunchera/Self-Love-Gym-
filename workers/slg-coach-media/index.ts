import {createCoachAuth,MediaAuthUnavailable as StandaloneAuthUnavailable} from "./auth-gateway";
import {createNeonRepository} from "./neon-repository";
import {privateMediaRequest as core,MediaAuthUnavailable,type Env} from "./transport-core";
export async function privateMediaRequest(request:Request,env:Env,deps:any={repository:createNeonRepository,auth:(config:any,repo:any)=>{const authenticate=createCoachAuth(config,repo);return async(request:Request)=>{try{return await authenticate(request)}catch(e){if(e instanceof StandaloneAuthUnavailable)throw new MediaAuthUnavailable(e.stage);throw e;}}}}){return core(request,env,deps);}
export default {fetch:(request:Request,env:Env)=>privateMediaRequest(request,env)};
