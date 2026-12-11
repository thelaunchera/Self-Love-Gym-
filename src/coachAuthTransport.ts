// Production Coach Desk uses a host-only HttpOnly cookie via the existing Gym route.
// Keep staging isolated, never fall back to a cross-site production session.
export const COACH_AUTH='https://gym.thelaunchera.com/studio-auth/coach';
export function coachSessionRequest(transport:typeof fetch=fetch){
 return transport(COACH_AUTH+'/get-session',{credentials:'include',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',headers:{'X-SLG-Coach-Auth':'1'},signal:AbortSignal.timeout(15000)});
}
