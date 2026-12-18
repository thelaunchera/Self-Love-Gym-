import {issueNeonVisit,readNeonVisit,respondNeonVisit} from './neonVisitTransport';
import { coachSessionRequest } from './coachAuthTransport';
import { sendNeonWorkout } from './neonWorkoutDelivery';
import { neonCoachAuth } from './neonCoachAuth';
import { createProductionCoachSession } from './neonCoachSession';
export const neonLoginEnabled = import.meta.env.VITE_SLG_NEON_LOGIN_ENABLED === 'true';
async function neonOperations(){const user=await neonCoachAuth.getUser();if(!user)throw Error('Sign in required');return createProductionCoachSession(user.userId);}
function legacyOnly(){if(neonLoginEnabled)throw Error('This operation is temporarily unavailable during the secure migration.');}
import { createNeonCoachDataClient } from './neonCoachDataClient';
import { createNeonWorkspaceClient } from './neonWorkspaceClient';
import { createClient } from '@supabase/supabase-js';
let legacyClient: ReturnType<typeof createClient> | undefined;
function getLegacyClient(){
  legacyOnly();
  return legacyClient ??= createClient('https://atrkarecooxkzmpkxrdu.supabase.co', 'sb_publishable_1gFrwfVfMlw1JkA1DRGb6g_eSLokc7H', {
  auth: {
    // Keep the default storage key so existing customers stay signed in after this update.
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});
}

const AUTH_RETURN_URL = 'https://gym.thelaunchera.com/apps/self-love-gym/';
const empty = () => ({ revision: 0, clients: [], sessions: [], payments: [], checkins: [], memberships: [], reminders: [] });
export const auth = {
  async getCoachTemplates(): Promise<Record<string,Partial<Record<'en'|'es',{subject:string;body:string}>>>> {
    if(neonLoginEnabled)return (await neonOperations()).templates.get();
    const {data,error}=await getLegacyClient().auth.getUser();
    if(error||!data.user) throw error||new Error('Sign in required');
    const raw=data.user.user_metadata?.coach_email_templates??{};
    const result:Record<string,Partial<Record<'en'|'es',{subject:string;body:string}>>>={};
    for(const key of ['welcome','before','attendance','today','after','nutrition']) {
      const item=raw[key];
      if(item&&typeof item.subject==='string'&&typeof item.body==='string') result[key]={en:{subject:item.subject,body:item.body}};
      else for(const locale of ['en','es'] as const) {
        const localized=item?.[locale];
        if(typeof localized?.subject==='string'&&typeof localized?.body==='string') (result[key]??={})[locale]={subject:localized.subject,body:localized.body};
      }
    }
    return result;
  },
  async saveCoachTemplates(templates:Record<string,Partial<Record<'en'|'es',{subject:string;body:string}>>>) {
    if(neonLoginEnabled){await (await neonOperations()).templates.save(templates);return;}
    const {data,error:getError}=await getLegacyClient().auth.getUser();
    if(getError||!data.user) throw getError||new Error('Sign in required');
    const existing=data.user.user_metadata?.coach_email_templates??{};
    const clean:Record<string,Record<string,{subject:string;body:string}>>={};
    for(const key of ['welcome','before','attendance','today','after','nutrition']) {
      const prior=existing[key]&&typeof existing[key].subject==='string'?{en:{subject:existing[key].subject,body:existing[key].body}}:existing[key]??{};
      clean[key]={...prior};
      for(const locale of ['en','es'] as const) {
        const item=templates[key]?.[locale];if(!item)continue;
        if(item.subject.length>160||item.body.length>4000)throw new Error('Template is too long');
        clean[key][locale]={subject:item.subject.trim(),body:item.body.trim()};
      }
    }
    const {error}=await getLegacyClient().auth.updateUser({data:{coach_email_templates:clean}});
    if(error) throw error;
  },
  onPasswordRecovery(callback: () => void) {
    if(neonLoginEnabled)return ()=>{};
    const { data: { subscription } } = getLegacyClient().auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') callback();
    });
    return () => subscription.unsubscribe();
  },
  async getBusinessProfile() {
    if(neonLoginEnabled)return (await neonOperations()).profile.get();
    const { data, error } = await getLegacyClient().auth.getUser();
    if (error) throw error;
    if (!data.user) throw new Error('Sign in required');
    const profile = data.user.user_metadata?.coach_business_profile;
    return { coachName: typeof profile?.coachName === 'string' ? profile.coachName : '', name: typeof profile?.name === 'string' ? profile.name : '', phone: typeof profile?.phone === 'string' ? profile.phone : '', brandColor: /^#[0-9a-f]{6}$/i.test(profile?.brandColor ?? '') ? profile.brandColor as string : '#222222', signature: typeof profile?.signature === 'string' ? profile.signature : '' };
  },
  async saveBusinessProfile(profile: { name: string; phone: string; coachName?: string; brandColor?: string; signature?: string }) {
    if(neonLoginEnabled)return (await neonOperations()).profile.save(profile);
    const name = profile.name.trim(), phone = profile.phone.trim(), coachName = (profile.coachName ?? '').trim();
    if (coachName.length > 120 || coachName.includes('@')) throw new Error('Enter a valid coach name.');
    if (name.length > 120 || phone.length > 40 || !/^[+()0-9 .-]{7,40}$/.test(phone) || phone.replace(/\D/g, '').length < 7) throw new Error('Enter a valid business name and phone number.');
    const brandColor = profile.brandColor ?? '#222222', signature = (profile.signature ?? '').trim();
    if (!/^#[0-9a-f]{6}$/i.test(brandColor) || signature.length > 1000) throw new Error('Invalid branding preferences.');
    const { error } = await getLegacyClient().auth.updateUser({ data: { coach_business_profile: { name, phone, coachName, brandColor, signature } } });
    if (error) throw error;
    return { name, phone, coachName, brandColor, signature };
  },
  async updatePassword(password: string) {
    legacyOnly();
    const { error } = await getLegacyClient().auth.updateUser({ password });
    if (error) throw error;
  },
  async getUser() {
    if(neonLoginEnabled)return neonCoachAuth.getUser();
    const { data, error } = await getLegacyClient().auth.getUser();
    // Supabase reports a missing session as an AuthSessionMissingError for signed-out visitors.
    // That is the normal sign-in state, not a workspace failure. Keep real network/auth errors visible.
    if (error) {
      const authError = error as { name?: string; code?: string; message?: string };
      const noSession =
        authError.name === 'AuthSessionMissingError' ||
        authError.code === 'session_not_found' ||
        authError.message === 'Auth session missing!';
      if (noSession) return null;
      throw error;
    }
    if (!data.user) return null;
    const { data: approved, error: approvalError } = await getLegacyClient().rpc('coach_is_approved');
    if (approvalError) throw approvalError;
    if (!approved) throw new Error('No active Coach Desk subscription was found for your verified email. Please use the same email as your Stripe purchase, or subscribe at gym.thelaunchera.com/self-love-gym/. / No hay una suscripción activa para este correo. Usa el mismo correo de compra o suscríbete en gym.thelaunchera.com/self-love-gym/.');
    return { userId: data.user.id, name: data.user.user_metadata?.name || data.user.email || 'Coach', email: data.user.email };
  },
  async signInWithPassword(email: string, password: string) {
    legacyOnly();
    const { error } = await getLegacyClient().auth.signInWithPassword({ email, password });
    if (error) throw error;
  },
  async signUp(email: string, password: string) {
    legacyOnly();
    const { data, error } = await getLegacyClient().auth.signUp({ email, password, options: { emailRedirectTo: AUTH_RETURN_URL } });
    if (error) throw error;
    return { session: data.session };
  },
  async resetPassword(email: string) {
    legacyOnly();
    const { error } = await getLegacyClient().auth.resetPasswordForEmail(email, { redirectTo: AUTH_RETURN_URL });
    if (error) throw error;
  },
  async signOut() {
    if(neonLoginEnabled)return neonCoachAuth.signOut();
    const { error } = await getLegacyClient().auth.signOut();
    if (error) throw error;
  }
};
// Explicit staging factory: production api remains single-provider until all dependent services migrate.
export const createStagingWorkspaceApi = createNeonWorkspaceClient;
export const createStagingCoachDataApi = createNeonCoachDataClient;
export const api = {
  async get(_path: string) {
    if(neonLoginEnabled)return (await neonOperations()).workspace.get();
    const { data: user, error: userError } = await getLegacyClient().auth.getUser();
    if (userError || !user.user) throw new Error('Sign in required');
    const { data, error } = await getLegacyClient().from('coach_workspaces').select('workspace').eq('user_id', user.user.id).maybeSingle();
    if (error) throw error;
    return { data: data?.workspace ?? empty() };
  },
  async put(_path: string, next: Record<string, unknown>) {
    if(neonLoginEnabled)return (await neonOperations()).workspace.put(next);
    const { data: user, error: userError } = await getLegacyClient().auth.getUser();
    if (userError || !user.user) throw new Error('Sign in required');
    const revision = Number(next.revision);
    const workspace = { ...next, revision: revision + 1 };
    if (revision === 0) {
      const { error } = await getLegacyClient().from('coach_workspaces').insert({ user_id: user.user.id, workspace });
      if (error) throw new Error(error.code === '23505' ? '409 Conflict' : error.message);
    } else {
      const { data, error } = await getLegacyClient().from('coach_workspaces').update({ workspace, updated_at: new Date().toISOString() }).eq('user_id', user.user.id).filter('workspace->>revision', 'eq', String(revision)).select('user_id');
      if (error) throw error;
      if (!data?.length) throw new Error('409 Conflict');
    }
    return { data: workspace };
  }
};


export const coachStripe = {
  async request(action: string, payload: Record<string, unknown> = {}) {
    if(neonLoginEnabled){
      if(Object.keys(payload).length!==0)throw Error('Unexpected payment request parameters.');
      if(action==='status')return {ok:true,...await (await neonOperations()).payments.status()};
      if(action==='list')return {ok:true,...await (await neonOperations()).payments.list()};
      throw Error('Stripe operations are read-only during the secure migration.');
    }
    legacyOnly();
    const { data, error } = await getLegacyClient().functions.invoke('coach-owned-stripe', { body: { action, ...payload } });
    if (error) throw error;
    if (!data?.ok) throw new Error(data?.error || 'Stripe billing request failed.');
    return data as Record<string, any>;
  },
};

export type VisitStatus = {
  sessionId: string;
  clientId: string;
  date: string;
  startTime: string;
  status: 'Pending' | 'Confirmed' | 'CannotAttend';
  attendanceStatus: 'Scheduled' | 'Attended' | 'NoShow';
  sentAt: string | null;
  respondedAt: string | null;
};

export type PublicVisit = {
  firstName: string;
  type: string;
  date: string;
  startTime: string;
  minutes: number;
  status: 'Pending' | 'Confirmed' | 'CannotAttend';
};

export const visitConfirmation = {
  async issue(sessionId: string): Promise<string> {
    if(!neonLoginEnabled)throw Error('Sign in to the current Coach Desk to issue an invitation.');
    const user=await neonCoachAuth.getUser();
    if(!user)throw Error('Sign in required.');
    return issueNeonVisit(user.userId,sessionId);
  },
  async list(): Promise<VisitStatus[]> {
    if(neonLoginEnabled)return (await neonOperations()).visits.list();
    legacyOnly();
    const { data, error } = await getLegacyClient().rpc('list_coach_visit_statuses');
    if (error) throw error;
    return Array.isArray(data) ? data as VisitStatus[] : [];
  },
  async get(token: string): Promise<PublicVisit> {
    return readNeonVisit(token);
  },
  async respond(token: string, response: 'Confirmed' | 'CannotAttend'): Promise<void> {
    return respondNeonVisit(token,response);
  },
  async mark(sessionId: string, status: 'Scheduled' | 'Attended' | 'NoShow'): Promise<void> {
    if(neonLoginEnabled){await (await neonOperations()).visits.mark(sessionId,status);return;}
    legacyOnly();
    const { error } = await getLegacyClient().rpc('mark_coach_visit_attendance', { p_session_id: sessionId, p_status: status });
    if (error) throw error;
  },
};

export const ownerAccess = {
  async isOwner() {
    if(neonLoginEnabled)return (await neonCoachAuth.getUser())?.isAdmin===true;
    const { data: user } = await getLegacyClient().auth.getUser();
    if (!user.user) return false;
    const { data, error } = await getLegacyClient().from('app_admins').select('user_id').eq('user_id', user.user.id).maybeSingle();
    if (error) throw error;
    return Boolean(data);
  },
  async listInvites() {
    legacyOnly();
    const { data, error } = await getLegacyClient().from('coach_invites').select('email,created_at').order('created_at', { ascending: false });
    if (error) throw error;
    return data ?? [];
  },
  async invite(email: string) {
    legacyOnly();
    const { data: user, error: userError } = await getLegacyClient().auth.getUser();
    if (userError || !user.user) throw new Error('Sign in required');
    const { error } = await getLegacyClient().from('coach_invites').insert({ email: email.trim().toLowerCase(), invited_by: user.user.id });
    if (error) throw error;
  },
  async revoke(email: string) {
    legacyOnly();
    const { error } = await getLegacyClient().from('coach_invites').delete().eq('email', email);
    if (error) throw error;
  }
};

export type CoachInquiry = {
  id: string;
  email: string;
  full_name: string;
  status: string;
  locale: 'en' | 'es';
  created_at: string;
  assigned_coach_id: string | null;
};
export type CoachAssignmentOption = { coach_id: string; email: string; provider: 'google' | 'microsoft' };

export type CoachEmailQueueItem = {
  id: string;
  approval_available?: boolean;
  event_type: 'inquiry' | 'new_client' | 'session_reminder' | 'checkin_reminder';
  recipient: string;
  subject: string;
  body: string;
  locale: 'en' | 'es';
  status: 'pending' | 'needs_review' | 'failed' | 'sending';
  scheduled_at: string;
  created_at: string;
  approved_at: string | null;
  approved_by: string | null;
  attempt_count: number;
  last_error: string | null;
  locked_at: string | null;
};

export type CoachEmailPreferences = {
  inquiry_followups: boolean;
  new_client_followups: boolean;
  session_reminders: boolean;
  checkin_reminders: boolean;
  timezone: string;
};

async function coachEmailRequest(payload: Record<string, unknown>) {
    legacyOnly();
  const { data, error } = await getLegacyClient().functions.invoke('slg-coach-email', { body: payload });
  if (error) {
    const response = (error as { context?: Response }).context;
    if (response instanceof Response) {
      let details: { error?: string; code?: string } | null = null;
      try { details = await response.clone().json() as { error?: string; code?: string }; } catch { /* Use the safe fallback below. */ }
      if (details?.error) throw new Error(details.error);
    }
    throw new Error('Email tools are temporarily unavailable. Please refresh and try again.');
  }
  if (!data?.ok) throw new Error(data?.error || 'Coach email action failed.');
  return data;
}

export const coachEmailQueue = {
  async list(): Promise<CoachEmailQueueItem[]> {
    if(neonLoginEnabled)return (await neonOperations()).queue.list();
    const data = await coachEmailRequest({ action: 'queue-list' });
    return Array.isArray(data.items) ? data.items as CoachEmailQueueItem[] : [];
  },
  async update(item: Pick<CoachEmailQueueItem, 'id' | 'recipient' | 'subject' | 'body' | 'locale'>) {
    if(neonLoginEnabled){await (await neonOperations()).queue.edit(item);return;}
    await coachEmailRequest({ action: 'queue-update', ...item, message: item.body });
  },
  async approve(item: Pick<CoachEmailQueueItem, 'id' | 'recipient' | 'subject' | 'body' | 'locale'>, expectedOwnerId: string) {
    if(neonLoginEnabled){
      const user=await neonCoachAuth.getUser();
      if(!user||user.userId!==expectedOwnerId)throw Error('Coach session changed. Sign in again.');
      await createProductionCoachSession(expectedOwnerId).queue.approve(item);
      return;
    }
    await coachEmailRequest({ action: 'queue-approve', id: item.id });
  },
  async cancel(id: string) {
    if(neonLoginEnabled){await (await neonOperations()).queue.cancel(id);return;}
    await coachEmailRequest({ action: 'queue-cancel', id });
  },
  async inquiries(): Promise<{ isAdmin: boolean; inquiries: CoachInquiry[]; coaches: CoachAssignmentOption[] }> {
    const data = await coachEmailRequest({ action: 'inquiry-list' });
    return { isAdmin: Boolean(data.isAdmin), inquiries: Array.isArray(data.inquiries) ? data.inquiries as CoachInquiry[] : [], coaches: Array.isArray(data.coaches) ? data.coaches as CoachAssignmentOption[] : [] };
  },
  async assignInquiry(id: string, coachId: string) {
    await coachEmailRequest({ action: 'inquiry-assign', id, coachId });
  },
};

export const coachEmailMailbox = {
  async status() {
    const data = await coachEmailRequest({ action: 'status' });
    return { connected: Boolean(data.connected), email: data.email as string | undefined, provider: data.provider as string | undefined };
  },
  async connectUrl(provider: 'google' | 'microsoft'): Promise<string> {
    const data = await coachEmailRequest({ action: 'connect-url', provider });
    if (typeof data.url !== 'string' || !data.url.startsWith('https://')) throw new Error('The mailbox connection link is unavailable.');
    return data.url;
  },
  async completeConnect(code: string, state: string) {
    await coachEmailRequest({ action: 'complete-connect', code, state });
  },
  async disconnect() {
    await coachEmailRequest({ action: 'disconnect' });
  },
  async preferences(update?: Partial<CoachEmailPreferences>): Promise<CoachEmailPreferences> {
    if(neonLoginEnabled)return update?(await neonOperations()).preferences.save(update as Record<string,boolean|string>):(await neonOperations()).preferences.get();
    const data = await coachEmailRequest({ action: 'preferences', ...(update ? { update } : {}) });
    const preferences = data.preferences ?? {};
    return {
      inquiry_followups: Boolean(preferences.inquiry_followups),
      new_client_followups: Boolean(preferences.new_client_followups),
      session_reminders: Boolean(preferences.session_reminders),
      checkin_reminders: Boolean(preferences.checkin_reminders),
      timezone: typeof preferences.timezone === 'string' ? preferences.timezone : 'America/New_York',
    };
  },
  async inbox(): Promise<CoachEmailInboxItem[]> {
    const data = await coachEmailRequest({ action: 'inbox', limit: 25 });
    return Array.isArray(data.messages) ? data.messages as CoachEmailInboxItem[] : [];
  },
  async send(to: string, subject: string, body: string, replyToMessageId?: string, locale: 'en' | 'es' = 'en') {
    await coachEmailRequest({ action: 'send', to, subject, body, replyToMessageId, locale, eventKey: 'reply' });
  },
};

export type CoachEmailInboxItem = {
  id: string;
  subject?: string;
  snippet?: string;
  from?: { email?: string; name?: string }[];
  receivedAt?: string;
};

export async function testCoachPrivateStorage(): Promise<'completed' | 'pending' | 'failed'> {
    legacyOnly();
  const { data, error } = await getLegacyClient().functions.invoke('slg-coach-media', { body: { action: 'connection_test' } });
  if (error) {
    let code = 'UNKNOWN';
    try { const payload = await error.context?.json(); if (/^MAKE_[A-Z0-9_]+$/.test(payload?.code || '')) code = payload.code; } catch { /* no response body */ }
    throw new Error('Private storage is temporarily unavailable.');
  }
  return data?.gateway_accepted === true ? 'completed' : data?.queue_status === 'pending' ? 'pending' : 'failed';
}

export async function sendCoachPaymentLink(linkId: string, locale: 'en' | 'es') {
    legacyOnly();
  const { data, error } = await getLegacyClient().functions.invoke('slg-coach-email', { body: { action: 'payment-link', linkId, locale } });
  if (error || !data?.ok || data.status !== 'accepted' || !data.id) throw new Error('Payment link email was not accepted.');
  return data.id;
}

export async function sendCoachPaymentConfirmation(paymentId: string, locale: 'en' | 'es') {
    legacyOnly();
  const { data, error } = await getLegacyClient().functions.invoke('slg-coach-email', { body: { action: 'payment-confirmed', paymentId, locale } });
  if (error || !data?.ok || data.status !== 'accepted' || !data.id) throw new Error('Payment confirmation email was not accepted.');
  return data.id;
}

export async function sendCoachWorkout(workoutId: string, locale: 'en' | 'es', expectedOwnerId?: string, revision?: number) {
  if(neonLoginEnabled){
    const user=await neonCoachAuth.getUser();
    if(!user||user.userId!==expectedOwnerId||revision===undefined)throw Error('Coach session changed or workout not saved.');
    return sendNeonWorkout(expectedOwnerId,workoutId,revision,locale);
  }
    legacyOnly();
  const { data, error } = await getLegacyClient().functions.invoke('slg-coach-email', { body: { action: 'send-workout', workoutId, locale } });
  if (error || !data?.ok) throw new Error('Workout delivery could not be confirmed.');
  return { native:false as const, sent: Number(data.sent ?? 0), confirmed: data.status === 'sent', queued: Number(data.queued ?? 0), remaining:0, review:0, blocked:null };
}

export async function getCoachWorkoutDeliveryStatus(workoutId: string, expectedOwnerId?: string) {
  if(neonLoginEnabled){
    const user=await neonCoachAuth.getUser();
    if(!user||user.userId!==expectedOwnerId)throw Error('Coach session changed.');
    return createNeonCoachDataClient(expectedOwnerId,fetch,'production').getWorkoutDeliveryStatus(workoutId);
  }
    legacyOnly();
  const { data, error } = await getLegacyClient().functions.invoke('slg-coach-email', { body: { action: 'workout-delivery-status', workoutId } });
  if (error || !data?.ok || !['sent','pending','failed','unknown'].includes(data.status)) throw new Error('Could not read delivery status.');
  return data.status as 'sent' | 'pending' | 'failed' | 'unknown';
}

export type CoachMediaReceipt = { request_id: string; status: 'pending' | 'processing' | 'completed' | 'failed'; duplicate?: boolean };
async function coachMediaRequest(body: Record<string, unknown>): Promise<CoachMediaReceipt> {
    legacyOnly();
  const { data, error } = await getLegacyClient().functions.invoke('slg-coach-media', { body });
  if (error) {
    let message = 'Private storage request failed.';
    try { const payload = await error.context?.json(); if (typeof payload?.error === 'string') message = payload.error; } catch { /* safe fallback */ }
    throw new Error(message);
  }
  if (!data?.request_id || !['pending','processing','completed','failed'].includes(data.status)) throw new Error('Invalid storage response.');
  return data as CoachMediaReceipt;
}
// Release configuration is build-time only; never take API endpoints from URL parameters or localStorage.
// Keep disabled until Neon session, workspace, media read and email delivery are certified together.
export function coachR2Enabled(): boolean {
  if(neonLoginEnabled && import.meta.env.VITE_SLG_R2_MEDIA_ENABLED !== 'true')throw Error('Private storage is not enabled for Neon sessions.');
  return import.meta.env.VITE_SLG_R2_MEDIA_ENABLED === 'true';
}
function configuredNeonAuth(): URL {
  const url = new URL(neonLoginEnabled ? 'https://ep-soft-rice-beei6dq0.neonauth.c-9.us-east-2.aws.neon.tech/neondb/auth' : import.meta.env.VITE_SLG_NEON_AUTH_BASE_URL || '');
  if (url.protocol !== 'https:' || !/^ep-[a-z0-9-]+\.neonauth\.[a-z0-9.-]+\.neon\.tech$/.test(url.hostname) ||
      url.pathname.replace(/\/$/, '') !== '/neondb/auth' || url.username || url.password || url.port || url.search || url.hash) {
    throw new Error('Private storage authentication is not configured.');
  }
  return url;
}
async function coachR2Request(path: string, method: 'POST' | 'PUT', body: BodyInit, type: string, token: string, binary = false) {
  // Fixed deployed Gym Worker origin; never accept a server-supplied destination.
  if (window.location.origin !== 'https://gym.thelaunchera.com' ||
      !/^\/api\/private-media(?:\/[0-9a-f-]{36})?$/.test(path)) throw new Error('Invalid private storage route.');
  const response = await fetch(new URL(path, 'https://slg-api.thelaunchera.workers.dev'), {
    method, body, headers: { Authorization: 'Bearer ' + token, 'Content-Type': type },
    credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
  });
  if (!response.ok) { let code='';try{const data=await response.json();if(['verification_key','identity_lookup','reservation','storage_operation'].includes(data?.code))code=data.code;}catch{} throw new Error('Private storage request failed (' + response.status + ') '+code); }
  return binary ? response.blob() : response.json();
}
async function uploadCoachMediaR2(file: File, kind: 'photo' | 'video' | 'document', onProgress?: (percent:number)=>void): Promise<CoachMediaReceipt> {
  const owner = neonLoginEnabled ? await neonCoachAuth.getUser() : null;
  if(neonLoginEnabled && !owner)throw Error('Verified Coach Desk session required.');
  const session = neonLoginEnabled ? await coachSessionRequest() : await fetch(configuredNeonAuth().href.replace(/\/$/, '') + '/get-session', {
    credentials: 'include', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
  });
  if (!session.ok) throw new Error('Sign in with Neon Auth to use private storage.');
  const token = session.headers.get('set-auth-jwt');
  const identity = await session.json();
  if (!token || !identity?.user?.id || !identity?.session?.expiresAt) throw new Error('Neon Auth session is not available.');
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const sha256 = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  const prepared = await coachR2Request('/api/private-media', 'POST', JSON.stringify({
    action: 'r2_prepare', kind, file_name: file.name, mime_type: file.type, size_bytes: file.size, sha256,
  }), 'application/json', token);
  const id = prepared?.request_id;
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) throw new Error('Invalid private storage reservation.');
  const path = '/api/private-media/' + id;
  if(owner && (await neonCoachAuth.getUser())?.userId!==owner.userId)throw Error('Coach session changed during upload.');
  let receipt = prepared;
  if (prepared.status !== 'completed' || prepared.verified !== true) {
    if (prepared.status !== 'pending' || prepared.upload_path !== path) throw new Error('Invalid private storage destination.');
    receipt = await new Promise<any>((resolve,reject)=>{
      if(window.location.origin!=='https://gym.thelaunchera.com'||!/^\/api\/private-media\/[0-9a-f-]{36}$/.test(path)){reject(Error('Invalid private storage route.'));return;}
      const xhr=new XMLHttpRequest();
      xhr.open('PUT','https://slg-api.thelaunchera.workers.dev'+path);
      xhr.withCredentials=false; xhr.timeout=180000;
      xhr.setRequestHeader('Authorization','Bearer '+token);xhr.setRequestHeader('Content-Type',file.type);
      xhr.upload.onprogress=e=>{if(e.lengthComputable&&e.total>0)onProgress?.(Math.min(99,Math.floor(e.loaded/e.total*100)));};
      xhr.onerror=()=>reject(Error('Upload interrupted.'));
      xhr.ontimeout=()=>reject(Error('Upload timed out.'));
      xhr.onabort=()=>reject(Error('Upload interrupted.'));
      xhr.onload=()=>{if(xhr.status<200||xhr.status>=300){reject(Error('Private storage request failed ('+xhr.status+').'));return;}try{resolve(JSON.parse(xhr.responseText));}catch{reject(Error('Private storage confirmation unavailable.'));}};
      xhr.send(file);
    });
  }
  if (receipt?.request_id !== id || receipt.status !== 'completed' || receipt.verified !== true) throw new Error('Private storage confirmation unavailable.');
  onProgress?.(100);
  return { request_id: id, status: 'completed' };
}
export async function uploadCoachWorkoutMedia(file: File, kind: 'photo' | 'video' | 'document', onProgress?: (percent:number)=>void) {
  const r2 = coachR2Enabled();
  const maxBytes = r2 ? 100 * 1024 * 1024 : 3 * 1024 * 1024 - 4096;
  if (r2 && (file.size < 12 || file.size > maxBytes)) throw new Error('Maximum file size: 100 MiB.');
  if (!r2 && (!file.size || file.size > maxBytes)) throw new Error(kind === 'video' ? 'Use a compressed clip under 2.9 MB or share a full workout link.' : 'Maximum file size: 2.9 MB.');
  if (kind === 'video') { const url = URL.createObjectURL(file); try { const duration = await new Promise<number>((resolve, reject) => { const video = document.createElement('video'); video.preload = 'metadata'; video.onloadedmetadata = () => resolve(video.duration); video.onerror = () => reject(new Error('Could not read video duration.')); video.src = url; }); if (!Number.isFinite(duration) || duration <= 0 || duration > 120) throw new Error('Videos must be 2 minutes or shorter.'); } finally { URL.revokeObjectURL(url); } }
  if(!file.type&&kind==='video'&&/\.(mov|mp4|webm)$/i.test(file.name)){const ext=file.name.split('.').pop()?.toLowerCase();file=new File([file],file.name,{type:ext==='mov'?'video/quicktime':ext==='webm'?'video/webm':'video/mp4',lastModified:file.lastModified});}
  const allowed = kind === 'photo' ? ['image/png','image/jpeg','image/webp'] : kind === 'document' ? ['application/pdf'] : ['video/mp4','video/quicktime','video/webm'];
  if (!allowed.includes(file.type)) throw new Error('Unsupported file format.');
  if (r2) return uploadCoachMediaR2(file, kind, onProgress);
  const content_base64 = await new Promise<string>((resolve,reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.onload = () => { const value = String(reader.result); resolve(value.slice(value.indexOf(',') + 1)); };
    reader.readAsDataURL(file);
  });
  return coachMediaRequest({ action: 'upload', kind, file_name: file.name, mime_type: file.type, content_base64 });
}
async function readCoachR2(request_id: string, action: 'r2_status' | 'r2_download') {
  if (!coachR2Enabled() || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(request_id)) throw Error('Private media unavailable.');
  const owner = neonLoginEnabled ? await neonCoachAuth.getUser() : null;
  if (neonLoginEnabled && !owner) throw Error('Verified Coach Desk session required.');
  const session = neonLoginEnabled ? await coachSessionRequest() : await fetch(configuredNeonAuth().href.replace(/\/$/, '') + '/get-session', {credentials:'include',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
  if (!session.ok) throw Error('Private media session unavailable.');
  const token = session.headers.get('set-auth-jwt');
  const identity = await session.json();
  if (!token || !identity?.user?.id || !identity?.session?.expiresAt) throw Error('Private media session unavailable.');
  if (owner && (await neonCoachAuth.getUser())?.userId !== owner.userId) throw Error('Coach session changed.');
  const result = await coachR2Request('/api/private-media','POST',JSON.stringify({action,request_id}),'application/json',token,action==='r2_download');
  if (owner && (await neonCoachAuth.getUser())?.userId !== owner.userId) throw Error('Coach session changed.');
  return result;
}
export async function downloadCoachPrivateMedia(request_id: string, name: string) {
  const blob = await readCoachR2(request_id,'r2_download');
  if (!(blob instanceof Blob)) throw Error('Invalid private file.');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href=url; link.download=name.replace(/[\\/\u0000-\u001f]/g,'_') || 'private-file';
  try { document.body.appendChild(link); link.click(); } finally { link.remove(); setTimeout(()=>URL.revokeObjectURL(url),60000); }
}
export async function getCoachWorkoutMediaStatus(request_id: string): Promise<CoachMediaReceipt> {
  if (coachR2Enabled()) {
    const receipt = await readCoachR2(request_id,'r2_status');
    if (receipt?.request_id !== request_id || !['pending','completed'].includes(receipt.status) || (receipt.status==='completed' && receipt.verified!==true)) throw Error('Invalid private storage receipt.');
    return {request_id,status:receipt.status};
  }
  legacyOnly();
  return coachMediaRequest({ action: 'upload_status', request_id });
}
