import CoachEmailDesigner from './CoachEmailDesigner';
import LegacyMediaImport from './LegacyMediaImport';
import { createPortal } from 'react-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Activity,
  Dumbbell,
  Video,
  ArrowDownToLine,
  ArrowRight,
  CalendarDays,
  Check,
  ChevronRight,
  CircleDollarSign,
  ClipboardCheck,
  Clock3,
  Heart,
  LayoutDashboard,
  LogIn,
  LogOut,
  Mail,
  MessageCircle,
  Send,
  CreditCard,
  ExternalLink,
  Bell,
  Plus,
  Search,
  Settings2,
  MoreHorizontal,
  Trash2,
  UsersRound,
  X,
} from 'lucide-react';
import { neonCoachAuth, CoachAuthRequestError } from './neonCoachAuth';
import { neonLoginEnabled } from './supabaseClient';
import CoachCalendar, { formatStart } from './CoachCalendar';
import CoachPayments from './CoachPayments';
import VisitResponse from './VisitResponse';
import ClientProfile from './ClientProfile';

import { sendCoachPaymentLink, sendCoachPaymentConfirmation, coachStripe, sendCoachWorkout, getCoachWorkoutDeliveryStatus, api, auth, ownerAccess, visitConfirmation, coachEmailQueue, coachEmailMailbox, testCoachPrivateStorage, uploadCoachWorkoutMedia, getCoachWorkoutMediaStatus, downloadCoachPrivateMedia } from './supabaseClient';
import type { VisitStatus, CoachEmailQueueItem, CoachEmailInboxItem, CoachEmailPreferences } from './supabaseClient';
import { translateUi } from './i18n';
import type { Language } from './i18n';

type Client = {
  id: string;
  name: string;
  focus: string;
  status: 'Active' | 'Paused';
  joined: string;
  checkInDay: string;
  email?: string;
  phone?: string;
};
type Session = {
  id: string;
  clientId: string;
  date: string;
  startTime?: string;
  minutes: number;
  type: string;
  note: string;
  attendance?: 'Pending' | 'Attended' | 'No show' | 'Cancelled';
};
type Payment = {
  id: string;
  clientId: string;
  amount: number;
  due: string;
  status: 'Due' | 'Paid';
  method?: 'Cash' | 'Check' | 'Other' | 'Stripe' | 'Transfer' | '';
  paidAt?: string;
  checkNumber?: string;
};
type Membership = {
  id: string;
  clientId: string;
  name: string;
  amount: number;
  interval: 'Monthly' | 'Weekly';
  nextDue: string;
  status: 'Active' | 'Paused';
  paymentLink: string;
};
type Reminder = {
  id: string;
  clientId: string;
  subject: string;
  message: string;
  due: string;
  status: 'Pending' | 'Done';
};
type CheckIn = {
  id: string;
  clientId: string;
  date: string;
  energy: string;
  note: string;
};
type WorkoutMedia = { request_id: string; name: string; kind: 'photo' | 'video'; status: 'pending' | 'processing' | 'completed' | 'failed' };
type WorkoutAssignment = { media?: WorkoutMedia[]; videoLink?: string; id: string; title: string; details: string; target: string; createdAt: string };
type VideoInvite = { id: string; title: string; date: string; time: string; duration: number; link: string; target: string; createdAt: string };
type AutomationTemplate = { subject: string; body: string };
type AutomationTemplates = Record<string, Partial<Record<'en' | 'es', AutomationTemplate>>>;
type Workspace = {
  emailTemplates?: AutomationTemplates;
  workouts: WorkoutAssignment[];
  videoInvites: VideoInvite[];
  clients: Client[];
  sessions: Session[];
  payments: Payment[];
  checkins: CheckIn[];
  memberships: Membership[];
  reminders: Reminder[];
  revision: number;
};
type Account = { userId: string; name?: string; email?: string };
type Section = 'Overview' | 'Clients' | 'Calendar' | 'Sessions' | 'Workouts' | 'Video Calls' | 'Memberships' | 'Payments' | 'Messages' | 'Check-ins' | 'Settings';
type Kind = 'client' | 'session' | 'payment' | 'checkin' | 'membership' | 'reminder';

const localDateKey = (value: Date) => [value.getFullYear(), String(value.getMonth() + 1).padStart(2, '0'), String(value.getDate()).padStart(2, '0')].join('-');
const today = () => localDateKey(new Date());
const shifted = (days: number) => {
  const value = new Date();
  value.setDate(value.getDate() + days);
  return localDateKey(value);
};
const uid = () => crypto.randomUUID();
const money = (amount: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(amount);

function isStripePaymentLink(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && url.hostname === 'buy.stripe.com' && url.pathname.split('/').filter(Boolean).length > 0;
  } catch {
    return false;
  }
}
const prettyDate = (date: string, language: Language = 'en') =>
  date
    ? new Date(`${date}T12:00:00`).toLocaleDateString(language === 'es' ? 'es-419' : 'en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : '—';

const sample: Workspace = {
  revision: 0,
  workouts: [{ id: 'demo-workout-1', title: 'Full-body at-home session', details: 'Warm-up 5 min · Squats 3×12 · Wall push-ups 3×10 · Glute bridges 3×15 · Stretch 5 min', target: 'demo-maya', createdAt: new Date().toISOString() }],
  videoInvites: [{ id: 'demo-call-1', title: 'Weekly coaching check-in', date: shifted(1), time: '10:00', duration: 30, link: 'https://meet.google.com/abc-defg-hij', target: 'group', createdAt: new Date().toISOString() }],
  clients: [
    {
      id: 'demo-maya',
      name: 'Maya Brooks',
      focus: 'Build strength',
      status: 'Active',
      joined: shifted(-27),
      checkInDay: 'Monday',
    },
    {
      id: 'demo-sofia',
      name: 'Sofia Lane',
      focus: 'Move with confidence',
      status: 'Active',
      joined: shifted(-12),
      checkInDay: 'Friday',
    },
    {
      id: 'demo-jules',
      name: 'Jules Carter',
      focus: 'Feel more energized',
      status: 'Paused',
      joined: shifted(-42),
      checkInDay: 'Wednesday',
    },
    {
      id: 'demo-leo',
      name: 'Leo Rivera',
      focus: 'Improve endurance',
      status: 'Active',
      joined: shifted(-19),
      checkInDay: 'Tuesday',
      email: 'leo@example.com',
    },
  ],
  sessions: [
    {
      id: 'demo-session-1',
      clientId: 'demo-maya',
      date: shifted(-1),
      startTime: '09:00',
      minutes: 45,
      type: 'Strength',
      note: 'Great session.',
    },
    {
      id: 'demo-session-2',
      clientId: 'demo-sofia',
      date: shifted(1),
      startTime: '14:30',
      minutes: 30,
      type: 'Mobility',
      note: 'Hip mobility and breathing work.',
    },
    {
      id: 'demo-session-3',
      clientId: 'demo-leo',
      date: shifted(0),
      startTime: '08:30',
      minutes: 60,
      type: 'Cardio',
      note: 'Interval conditioning and recovery assessment.',
    },
    {
      id: 'demo-session-4',
      clientId: 'demo-maya',
      date: shifted(0),
      startTime: '16:00',
      minutes: 45,
      type: 'Strength',
      note: 'Upper body progression.',
    },
    {
      id: 'demo-session-5',
      clientId: 'demo-leo',
      date: shifted(2),
      startTime: '11:15',
      minutes: 50,
      type: 'Strength',
      note: 'Full body training.',
    },
    {
      id: 'demo-session-6',
      clientId: 'demo-sofia',
      date: shifted(4),
      startTime: '10:00',
      minutes: 30,
      type: 'Pilates',
      note: 'Balance and core stability.',
    },
  ],
  payments: [
    {
      id: 'demo-payment-1',
      clientId: 'demo-maya',
      amount: 90,
      due: shifted(-2),
      status: 'Due',
    },
    {
      id: 'demo-payment-2',
      clientId: 'demo-sofia',
      amount: 75,
      due: shifted(-5),
      status: 'Paid',
    },
  ],
  checkins: [
    {
      id: 'demo-checkin-1',
      clientId: 'demo-sofia',
      date: shifted(-3),
      energy: 'Feeling good',
      note: 'Ready for the next session.',
    },
  ],
  memberships: [{ id: 'demo-membership-1', clientId: 'demo-maya', name: 'Strong Start', amount: 90, interval: 'Monthly', nextDue: shifted(8), status: 'Active', paymentLink: '' }],
  reminders: [{ id: 'demo-reminder-1', clientId: 'demo-sofia', subject: 'Weekly check-in', message: 'Hi Sofia! How are you feeling after this week’s sessions?', due: shifted(1), status: 'Pending' }],
};

function withDefaults(value: Workspace): Workspace {
  return { ...value, workouts: value.workouts ?? [], videoInvites: value.videoInvites ?? [], memberships: value.memberships ?? [], reminders: value.reminders ?? [] };
}

function loadDemo(): Workspace {
  try {
    const saved = localStorage.getItem('selflovegym-coachdesk-demo-v1');
    return saved ? withDefaults(JSON.parse(saved) as Workspace) : sample;
  } catch {
    return sample;
  }
}

const nav: { name: Section; Icon: typeof LayoutDashboard }[] = [
  { name: 'Overview', Icon: LayoutDashboard },
  { name: 'Clients', Icon: UsersRound },
  { name: 'Calendar', Icon: CalendarDays },
  { name: 'Sessions', Icon: Clock3 },
  { name: 'Workouts', Icon: Dumbbell },
  { name: 'Video Calls', Icon: Video },
  { name: 'Memberships', Icon: CreditCard },
  { name: 'Payments', Icon: CircleDollarSign },
  { name: 'Messages', Icon: MessageCircle },
  { name: 'Check-ins', Icon: ClipboardCheck },
  { name: 'Settings', Icon: Settings2 },
];

function CoachDeskSplash({ language }: { language: Language }) {
  const [showSlowHint, setShowSlowHint] = useState(false);
  useEffect(() => {
    const timeout = window.setTimeout(() => setShowSlowHint(true), 10000);
    return () => window.clearTimeout(timeout);
  }, []);

  return (
    <main className="coach-splash" role="status" aria-live="polite" aria-busy="true" aria-label={language === 'es' ? 'Cargando Coach Desk' : 'Loading Coach Desk'}>
      <div className="coach-splash-inner">
        <div className="coach-splash-mark" aria-hidden="true">
          <img src="/self-love-gym/favicon-heart.svg?v=3" alt="" />
        </div>
        <div className="coach-splash-name">SELF LOVE GYM</div>
        <div className="coach-splash-label">COACH DESK</div>
        <p className="coach-splash-status">{language === 'es' ? 'Preparando tu espacio…' : 'Opening your workspace…'}</p>
        <div className="coach-splash-dots" aria-hidden="true"><i /><i /><i /></div><div className="coach-splash-loading" aria-hidden="true"><span /></div>
        {showSlowHint && (
          <div className="coach-splash-slow">
            <p>{language === 'es' ? 'Está tardando más de lo habitual.' : 'This is taking longer than usual.'}</p>
            <button className="coach-splash-retry" type="button" onClick={() => window.location.reload()}>
              {language === 'es' ? 'Volver a intentar' : 'Try again'}
            </button>
          </div>
        )}
      </div>
    </main>
  );
}

function LegacyCoachApp() {
  const [emailConfirmation, setEmailConfirmation] = useState<{message:string; title?:string; action?:string; destructive?:boolean; resolve:(answer:boolean)=>void}|null>(null);
  function confirmEmailAction(message:string,title?:string,action?:string,destructive=false): Promise<boolean> {
    return new Promise(resolve => setEmailConfirmation(previous=>{if(previous){resolve(false);return previous;}return {message,title,action,destructive,resolve};}));
  }
  function closeEmailConfirmation(answer:boolean) {
    if (!emailConfirmation) return;
    const resolve = emailConfirmation.resolve;
    setEmailConfirmation(null);
    resolve(answer);
  }
  const isPublicPreview = new URLSearchParams(window.location.search).get('demo') === '1';
  const [workspace, setWorkspace] = useState<Workspace>(loadDemo);
  const [account, setAccount] = useState<Account | null>(null);
  const [businessProfile, setBusinessProfile] = useState({ name: '', phone: '', coachName: '', brandColor: '#222222', signature: '' });
  const coachDisplayName = businessProfile.coachName.trim() || (account?.name && !account.name.includes('@') ? account.name.trim() : '') || 'Coach';
  const [businessLoaded, setBusinessLoaded] = useState(false);
  const [businessPrompt, setBusinessPrompt] = useState(false);
  const [businessBusy, setBusinessBusy] = useState(false);
  const [businessNotice, setBusinessNotice] = useState('');
  useEffect(() => {
    let active = true;
    setBusinessLoaded(false); setBusinessPrompt(false); setBusinessNotice('');
    setBusinessProfile({ name: '', phone: '', coachName: '', brandColor: '#222222', signature: '' });
    if (account && account.userId !== 'public-preview') {
      void auth.getBusinessProfile().then(profile => {
        if (!active) return;
        setBusinessProfile(profile); setBusinessLoaded(true);
        setBusinessPrompt(!profile.phone || !profile.coachName);
      }).catch(() => { if (active) setBusinessNotice('Could not load business profile. / No se pudo cargar el perfil.'); });
    }
    return () => { active = false; };
  }, [account?.userId]);
  async function saveBusiness(event: FormEvent) {
    event.preventDefault(); setBusinessBusy(true); setBusinessNotice('');
    try {
      setBusinessProfile(await auth.saveBusinessProfile(businessProfile));
      setBusinessPrompt(false); setBusinessNotice('Saved / Guardado');
    } catch { setBusinessNotice('Check your name and phone, then retry. / Revisa tu nombre y teléfono e inténtalo de nuevo.'); }
    finally { setBusinessBusy(false); }
  }
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [otpSent,setOtpSent]=useState(false);
  const [neonAuthBusy,setNeonAuthBusy]=useState(false);
  const neonAuthInFlight=useRef(false);
  const [otpGeneration,setOtpGeneration]=useState(0);
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [recoveringPassword, setRecoveringPassword] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    return query.get('type') === 'recovery' || hash.get('type') === 'recovery';
  });
  const [newPassword, setNewPassword] = useState('');
  const [newPasswordConfirm, setNewPasswordConfirm] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [isOwner, setIsOwner] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [invites, setInvites] = useState<{ email: string; created_at: string }[]>([]);
  const [inviteNotice, setInviteNotice] = useState('');
  const [mode, setMode] = useState<'demo' | 'account'>('demo');
  const [ready, setReady] = useState(false);
  const [neonRestoreBlocked,setNeonRestoreBlocked]=useState(false);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [section, setSection] = useState<Section>('Overview');
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [calendarFocusDate, setCalendarFocusDate] = useState(today());
  const resumeOwner = useRef<string | null>(null);
  const resumeView = useRef({ section, selectedClientId, calendarFocusDate });
  resumeView.current = { section, selectedClientId, calendarFocusDate };
  useEffect(() => {
    if (!ready || mode !== 'account' || !account?.userId) return;
    const key = 'slg-coach-resume-v1:' + account.userId;
    const ttl = 15 * 60 * 1000;
    const restoreView = () => {
      try {
        const value = JSON.parse(localStorage.getItem(key) || 'null');
        if (value && Date.now() - value.at >= 0 && Date.now() - value.at < ttl && nav.some(n => n.name === value.section)) {
          setSection(value.section);
          setSelectedClientId(value.section === 'Clients' && typeof value.selectedClientId === 'string' ? value.selectedClientId : null);
          if (typeof value.calendarFocusDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.calendarFocusDate)) setCalendarFocusDate(value.calendarFocusDate);
        } else { setSection('Overview'); setSelectedClientId(null); setCalendarFocusDate(today()); }
      } catch { /* storage unavailable */ }
    };
    const persist = () => { try { localStorage.setItem(key, JSON.stringify({ ...resumeView.current, at: Date.now() })); } catch { /* storage unavailable */ } };
    if (resumeOwner.current !== key) { resumeOwner.current = key; restoreView(); }
    const visibility = () => { if (document.visibilityState === 'hidden') persist(); else restoreView(); };
    const activity = () => { if (document.visibilityState === 'visible') persist(); };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', persist);
    window.addEventListener('pointerdown', activity);
    window.addEventListener('keydown', activity);
    const heartbeat = window.setInterval(activity, 30000);
    return () => { document.removeEventListener('visibilitychange', visibility); window.removeEventListener('pagehide', persist); window.removeEventListener('pointerdown', activity); window.removeEventListener('keydown', activity); window.clearInterval(heartbeat); };
  }, [ready, mode, account?.userId]);
  useEffect(() => {
    if (!ready || mode !== 'account' || !account?.userId || document.visibilityState !== 'visible') return;
    try { localStorage.setItem('slg-coach-resume-v1:' + account.userId, JSON.stringify({ section, selectedClientId, calendarFocusDate, at: Date.now() })); } catch { /* storage unavailable */ }
  }, [section, selectedClientId, calendarFocusDate]);

  const [modal, setModal] = useState<Kind | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const sessionStartTimeRef = useRef<HTMLInputElement>(null);
  const [formError, setFormError] = useState('');
  const [search, setSearch] = useState('');
  const [clientFilter, setClientFilter] = useState<'all' | 'active' | 'paused'>('all');
  const [language, setLanguage] = useState<Language>(() => localStorage.getItem('selflovegym-language') === 'es' ? 'es' : 'en');
  const [moreOpen, setMoreOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [readAlerts,setReadAlerts] = useState<Record<string,boolean>>({});
  const alertStorageKey = 'slg-read-alerts-v1:'+(account?.userId ?? 'demo');
  useEffect(()=>{try{setReadAlerts(JSON.parse(localStorage.getItem(alertStorageKey)||'{}'));}catch{setReadAlerts({});}},[alertStorageKey]);
  function markAlertRead(key:string){setReadAlerts(previous=>{const next={...previous,[key]:true};try{localStorage.setItem(alertStorageKey,JSON.stringify(next));}catch{/* session state still works */}return next;});}
  const notificationRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!modal) return;
    const previousBodyOverflow = document.body.style.overflow;
    const previousHtmlOverscroll = document.documentElement.style.overscrollBehavior;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overscrollBehavior = 'none';
    return () => {
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overscrollBehavior = previousHtmlOverscroll;
    };
  }, [modal]);
  useEffect(() => {
    if (!notificationsOpen) return;
    const closeOutside = (event: PointerEvent) => { if (event.target instanceof Node && !notificationRef.current?.contains(event.target)) setNotificationsOpen(false); };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setNotificationsOpen(false); notificationRef.current?.querySelector('button')?.focus(); } };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => { document.removeEventListener('pointerdown', closeOutside); document.removeEventListener('keydown', closeOnEscape); };
  }, [notificationsOpen]);
  const [copiedPaymentLink, setCopiedPaymentLink] = useState<string | null>(null);
  const [sessionLinks, setSessionLinks] = useState<Record<string,{id:string;url:string;amount:number;clientId:string}>>({});
  const [sendingWorkout, setSendingWorkout] = useState<string | null>(null);
  const [workoutRecipientChoices,setWorkoutRecipientChoices]=useState<Record<string,string>>({});
  const workoutSendLock = useRef(false);
  const [workoutTitle, setWorkoutTitle] = useState('');
  const [workoutDetails, setWorkoutDetails] = useState('');
  const [workoutVideoLink, setWorkoutVideoLink] = useState('');
  const [workoutTarget, setWorkoutTarget] = useState('group');
  const [workoutMedia, setWorkoutMedia] = useState<WorkoutMedia[]>([]);
  const [mediaReceipts, setMediaReceipts] = useState<Record<string, WorkoutMedia['status']>>({});
  const mediaOwner = account?.userId;
  const mediaOwnerRef = useRef(mediaOwner);
  mediaOwnerRef.current = mediaOwner;
  useEffect(() => { setMediaReceipts({}); setWorkoutMedia([]); }, [mediaOwner, mode]);
  const mediaIds = [...new Set([...workoutMedia, ...workspace.workouts.flatMap(item => item.media ?? [])].map(item => item.request_id))].sort().join(',');
  async function refreshWorkoutMedia(id: string) {
    const owner = mediaOwner;
    const receipt = await getCoachWorkoutMediaStatus(id);
    if (mediaOwnerRef.current === owner && ['pending','processing','completed','failed'].includes(receipt.status)) {
      setMediaReceipts(previous => ({...previous, [id]: receipt.status as WorkoutMedia['status']}));
    }
    return receipt.status;
  }
  useEffect(() => {
    if (mode !== 'account' || !mediaOwner || !mediaIds) return;
    let stopped = false, busy = false;
    const terminal = new Set<string>();
    async function poll() {
      if (stopped || busy || document.visibilityState !== 'visible') return;
      busy = true;
      try {
        for (const id of mediaIds.split(',')) {
          if (stopped) break;
          if (terminal.has(id)) continue;
          try {
            const receipt = await getCoachWorkoutMediaStatus(id);
            if (stopped || mediaOwnerRef.current !== mediaOwner) break;
            if (['pending','processing','completed','failed'].includes(receipt.status)) {
              setMediaReceipts(previous => ({...previous,[id]:receipt.status as WorkoutMedia['status']}));
              if (receipt.status === 'completed' || receipt.status === 'failed') terminal.add(id);
            }
          } catch { /* Keep unconfirmed files blocked and retry next cycle. */ }
        }
      } finally { busy = false; }
    }
    void poll();
    const timer = window.setInterval(() => void poll(), 15000);
    const visible = () => { if (document.visibilityState === 'visible') void poll(); };
    document.addEventListener('visibilitychange', visible);
    return () => { stopped = true; window.clearInterval(timer); document.removeEventListener('visibilitychange', visible); };
  }, [mode, mediaOwner, mediaIds]);
  function mediaLabel(status?: string) {
    if (status === 'completed') return language === 'es' ? 'Adjunto disponible' : 'Attachment ready';
    if (status === 'failed') return language === 'es' ? 'Error de almacenamiento' : 'Storage failed';
    if (status === 'processing') return language === 'es' ? 'Guardando en almacenamiento privado…' : 'Saving to private storage…';
    return language === 'es' ? 'Esperando almacenamiento privado…' : 'Waiting for private storage…';
  }
  const [mediaBusy, setMediaBusy] = useState(false);
  const [mediaProgress,setMediaProgress]=useState(0);
  const mediaLock = useRef(false);
  async function addWorkoutMedia(file: File, kind: 'photo' | 'video') {
    if (mode !== 'account' || mediaLock.current) return;
    mediaLock.current = true; setMediaBusy(true);setMediaProgress(0);setActivityNotice('');
    try {
      const owner = mediaOwner;
      const receipt = await uploadCoachWorkoutMedia(file, kind, percent=>{if(mediaOwnerRef.current===owner)setMediaProgress(percent);});
      if (mediaOwnerRef.current !== owner) return;
      setMediaReceipts(previous => ({ ...previous, [receipt.request_id]: previous[receipt.request_id] === 'completed' ? 'completed' : receipt.status }));
      setWorkoutMedia(items => items.some(item => item.request_id === receipt.request_id) ? items : [...items, {request_id: receipt.request_id, name: file.name, kind, status: receipt.status}]);
      setActivityNotice(receipt.status === 'completed' ? (language === 'es' ? 'Archivo guardado en almacenamiento privado.' : 'File saved in private storage.') : (language === 'es' ? 'Archivo recibido. Esperando confirmación del almacenamiento privado.' : 'File received. Waiting for private storage confirmation.'));
    } catch (error) { const message=error instanceof Error?error.message:'';const es=language==='es';setActivityNotice(/Maximum file size/.test(message)?(es?'El archivo supera el tamaño permitido.':'The file exceeds the size limit.'):/2 minutes/.test(message)?(es?'El video debe durar dos minutos o menos.':'The video must be two minutes or shorter.'):/format|duration/.test(message)?(es?'No se pudo leer el archivo. Comprueba su formato.':'Could not read the file. Check its format.'):/\(401\)|identity_lookup|verification_key/.test(message)?(es?'No pudimos verificar tu acceso al almacenamiento.':'Could not verify your storage access.'):/reservation/.test(message)?(es?'No pudimos preparar el archivo para guardarlo.':'Could not prepare the file for storage.'):/\(409\)/.test(message)?(es?'No pudimos verificar el archivo guardado.':'Could not verify the saved file.'):(es?'No se pudo guardar el archivo. Inténtalo de nuevo.':'Could not save the file. Please try again.')); }
    finally { mediaLock.current = false; setMediaBusy(false); }
  }
  const [callTitle, setCallTitle] = useState('');
  const [callDate, setCallDate] = useState(today());
  const [callTime, setCallTime] = useState('10:00');
  const [callDuration, setCallDuration] = useState('30');
  const [callLink, setCallLink] = useState('');
  const [callTarget, setCallTarget] = useState('group');
  const [activityNotice, setActivityNotice] = useState('');
  const [workoutToast, setWorkoutToast] = useState('');
  const [workoutDelivery, setWorkoutDelivery] = useState<Record<string,'sent'|'pending'|'failed'|'unknown'|'partial'>>({});
  const deliveryOwner = account?.userId;
  const deliveryOwnerRef = useRef(deliveryOwner);
  deliveryOwnerRef.current = deliveryOwner;
  useEffect(()=>{setWorkoutDelivery({});setWorkoutToast('');setActivityNotice('');},[deliveryOwner,mode]);
  useEffect(()=>{if(!workoutToast)return;const timer=setTimeout(()=>setWorkoutToast(''),3000);return()=>clearTimeout(timer);},[workoutToast]);
  const pendingDeliveryIds = Object.keys(workoutDelivery).filter(id=>workoutDelivery[id]==='pending').sort().join(',');
  useEffect(()=>{
    if(mode!=='account'||!deliveryOwner||!pendingDeliveryIds)return;
    let stopped=false,busy=false,rounds=0;
    const terminal=new Set<string>();
    const ids=pendingDeliveryIds.split(',');
    async function check(){
      if(stopped||busy||document.visibilityState!=='visible')return;
      busy=true;
      try{
        for(const id of ids){
          if(stopped||terminal.has(id))continue;
          try{
            const status=await getCoachWorkoutDeliveryStatus(id,deliveryOwner);
            if(stopped||deliveryOwnerRef.current!==deliveryOwner)break;
            if(status==='sent'||status==='failed'){
              terminal.add(id);
              setWorkoutDelivery(old=>({...old,[id]:status}));
              setWorkoutToast(status==='sent'?(language==='es'?'Correo enviado correctamente.':'Email sent successfully.'):(language==='es'?'El envío necesita revisión.':'Delivery needs review.'));
            }
          }catch{/* temporary lookup failure is not a send failure */}
        }
      }finally{busy=false;rounds++;if(rounds>=120){clearInterval(timer);}}
    }
    const timer=setInterval(()=>void check(),15000);
    void check();
    return()=>{stopped=true;clearInterval(timer);};
  },[mode,deliveryOwner,pendingDeliveryIds,language]);
  const [visitStatuses, setVisitStatuses] = useState<VisitStatus[]>([]);
  const [visitUrls, setVisitUrls] = useState<Record<string, string>>({});
  const [visitBusy, setVisitBusy] = useState<string | null>(null);
  const [visitNotice, setVisitNotice] = useState('');
  const [visitFeedback, setVisitFeedback] = useState<Record<string, { message: string; error: boolean }>>({});
  function reportVisit(id: string, message: string, error = false) { setVisitFeedback(current => ({ ...current, [id]: { message, error } })); setVisitNotice(message); }
  function visitError(cause: unknown, fallback: string) { return cause && typeof cause === 'object' && 'message' in cause && typeof cause.message === 'string' ? cause.message : fallback; }
  // Automatic follow-ups remain in review until this coach explicitly approves them.
  const [coachTemplates,setCoachTemplates]=useState<Record<string,Partial<Record<'en'|'es',{subject:string;body:string}>>>>({});
  const [coachTemplateLocale,setCoachTemplateLocale]=useState<'en'|'es'>(language==='es'?'es':'en');
  const [templateNotice,setTemplateNotice]=useState('');
  const [templateReady,setTemplateReady]=useState(false);
  const [templateBusy,setTemplateBusy]=useState(false);
  useEffect(()=>{let active=true;setCoachTemplates({});setTemplateReady(false);setTemplateNotice('');if(account?.userId&&account.userId!=='public-preview')void auth.getCoachTemplates().then(value=>{if(active){setCoachTemplates(value);setTemplateReady(true);}}).catch(()=>{if(active)setTemplateNotice('Could not load templates.');});return()=>{active=false;};},[account?.userId]);
  useEffect(()=>{setCoachTemplateLocale(language==='es'?'es':'en');},[language]);
  const [emailQueue, setEmailQueue] = useState<CoachEmailQueueItem[]>([]);
  const [emailQueueLoading, setEmailQueueLoading] = useState(false);
  const [emailQueueBusy, setEmailQueueBusy] = useState<string | null>(null);
  const [emailQueueNotice, setEmailQueueNotice] = useState('');
  const [emailConnection, setEmailConnection] = useState<{ connected: boolean; email?: string; provider?: string }>({ connected: false });
  const [emailConnectionBusy, setEmailConnectionBusy] = useState(false);
  const [storageTestBusy,setStorageTestBusy]=useState(false);
  const [storageTestNotice,setStorageTestNotice]=useState('');
  const [emailConnectionNotice, setEmailConnectionNotice] = useState('');
  const [emailPreferences, setEmailPreferences] = useState<CoachEmailPreferences>({ inquiry_followups: false, new_client_followups: false, session_reminders: false, checkin_reminders: false, timezone: 'America/New_York' });
  const [emailPreferencesBusy, setEmailPreferencesBusy] = useState(false);
  const [templateKind, setTemplateKind] = useState('inquiry');
  const [templateLocale, setTemplateLocale] = useState<'en' | 'es'>('en');
  const [templateDraft, setTemplateDraft] = useState<AutomationTemplate>({subject:'',body:''});
  useEffect(() => {
    setTemplateDraft(workspace.emailTemplates?.[templateKind]?.[templateLocale] ?? {subject:'',body:''});
  }, [workspace.emailTemplates, templateKind, templateLocale, account?.userId]);
  async function saveAutomationTemplate() {
    if(mode !== 'account' || !templateDraft.subject.trim() || !templateDraft.body.trim()) return;
    const templates = workspace.emailTemplates ?? {};
    const ok = await save({...workspace,emailTemplates:{...templates,[templateKind]:{...templates[templateKind],[templateLocale]:{subject:templateDraft.subject.trim(),body:templateDraft.body.trim()}}}});
    setEmailQueueNotice(ok ? (language==='es'?'Plantilla guardada.':'Template saved.') : (language==='es'?'No se pudo guardar.':'Could not save.'));
  }
  const [emailInbox, setEmailInbox] = useState<CoachEmailInboxItem[]>([]);
  const [emailStoredFiles, setEmailStoredFiles] = useState<{request_id:string;name:string;status:string}[]>([]);
  const [emailStorageBusy, setEmailStorageBusy] = useState(false);
  const emailStorageLock = useRef(false);
  async function storeEmailFile(file:File,kind:'photo'|'document') {
    if(mode!=='account'||emailStorageLock.current)return;
    emailStorageLock.current=true;setEmailStorageBusy(true);
    try {
      const owner=mediaOwnerRef.current;
      const receipt=await uploadCoachWorkoutMedia(file,kind);
      if(mediaOwnerRef.current!==owner)return;
      setEmailStoredFiles(items=>items.some(item=>item.request_id===receipt.request_id)?items:[...items,{request_id:receipt.request_id,name:file.name,status:receipt.status}]);
    } catch {setEmailVideoError(language==='es'?'No se pudo guardar el archivo privado.':'Could not store the private file.');}
    finally {emailStorageLock.current=false;setEmailStorageBusy(false);}
  }
  const [emailVideoUrl, setEmailVideoUrl] = useState('');
  const [emailVideoError, setEmailVideoError] = useState('');
  function youtubeVideoId(raw: string): string | null {
    try {
      const u = new URL(raw.trim());
      if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
      const id = u.hostname === 'youtu.be' ? u.pathname.split('/')[1] : ['youtube.com','www.youtube.com','m.youtube.com'].includes(u.hostname) ? (u.pathname === '/watch' ? u.searchParams.get('v') : /^\/(shorts|live|embed)\//.test(u.pathname) ? u.pathname.split('/')[2] : null) : null;
      return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    } catch { return null; }
  }
  const [emailReply, setEmailReply] = useState<{ to: string; subject: string; body: string; replyToMessageId: string } | null>(null);
  const visitorToken = new URLSearchParams(window.location.search).get('visit');

  useEffect(() => {
    localStorage.setItem('selflovegym-language', language);
    const root = document.getElementById('root');
    if (root) translateUi(root, language);
  }, [language, section, workspace, modal, formError, errorMessage, moreOpen, ready]);

  const sectionTrail = useRef<Section[]>([]);
  useEffect(() => { sectionTrail.current = []; }, [account?.userId]);
  function navigate(next: Section, back = false) {
    if (!back && next !== section) { sectionTrail.current.push(section); if (sectionTrail.current.length > 40) sectionTrail.current.shift(); }
    setNotificationsOpen(false);
    setSection(next);
    if (next !== 'Clients') setSelectedClientId(null);
    setMoreOpen(false);
    setSearch('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function restore() {
    setReady(false);
    setNeonRestoreBlocked(false);
    setErrorMessage('');
    if (isPublicPreview) {
      setAccount({ userId: 'public-preview', name: 'Preview Coach' });
      setWorkspace(loadDemo());
      setIsOwner(false);
      setMode('demo');
      setReady(true);
      return;
    }
    try {
      const user = await auth.getUser();
      if (user) {
        const result = await api.get('/api/workspace');
        setAccount(user);
        const owner = await ownerAccess.isOwner();
        setIsOwner(owner);
        if (owner && !neonLoginEnabled) setInvites(await ownerAccess.listInvites());
        setWorkspace(withDefaults(result.data as Workspace));
        setMode('account');
        try { setVisitStatuses(await visitConfirmation.list()); } catch { setVisitStatuses([]); }
      } else {
        setAccount(null);
        setWorkspace(withDefaults({ revision: 0, clients: [], sessions: [], payments: [], checkins: [], memberships: [], reminders: [], workouts: [], videoInvites: [] }));
        setMode('demo');
      }
    } catch (cause) {
      const authError = cause as { name?: string; code?: string; message?: string };
      const missingSession =
        authError?.name === 'AuthSessionMissingError' ||
        authError?.code === 'session_not_found' ||
        authError?.message === 'Auth session missing!';
      setErrorMessage(missingSession ? '' : (cause instanceof Error ? cause.message : 'Your workspace could not load. Please retry before making changes.'));
      if(neonLoginEnabled&&!missingSession)setNeonRestoreBlocked(true);
      setAccount(null);
      setWorkspace(withDefaults({ revision: 0, clients: [], sessions: [], payments: [], checkins: [], memberships: [], reminders: [] }));
      setMode('demo');
    } finally {
      setReady(true);
    }
  }

  useEffect(() => {
    const unsubscribe = auth.onPasswordRecovery(() => {
      setRecoveringPassword(true);
      setCreatingAccount(false);
      setErrorMessage('');
    });
    void restore();
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!account || mode !== 'account' || visitorToken) return;
    let stopped = false, inFlight = false;
    const refresh = async () => {
      if (stopped || inFlight || document.visibilityState !== 'visible') return;
      inFlight = true;
      try {
        const statuses = await visitConfirmation.list();
        if (!stopped) setVisitStatuses(statuses);
      } catch { /* Retry while the relevant view is visible. */ }
      finally { inFlight = false; }
    };
    if (!['Overview', 'Calendar', 'Clients'].includes(section)) return;
    const visible = () => { if (document.visibilityState === 'visible') void refresh(); };
    const handle = window.setInterval(() => void refresh(), 30000);
    document.addEventListener('visibilitychange', visible);
    void refresh();
    return () => { stopped = true; window.clearInterval(handle); document.removeEventListener('visibilitychange', visible); };
  }, [account?.userId, mode, visitorToken, section]);

  useEffect(() => {
    if (['Messages','Calendar'].includes(section) && account && mode === 'account') void loadCoachEmailQueue();
  }, [section, account?.userId, mode]);

  useEffect(() => {
    if (!account || mode !== 'account') return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code'), state = params.get('state');
    if (!code || !state) return;
    void coachEmailMailbox.completeConnect(code, state).then(async () => {
      params.delete('code'); params.delete('state');
      const query = params.toString();
      window.history.replaceState({}, '', window.location.pathname + (query ? '?' + query : '') + window.location.hash);
      setEmailConnectionNotice(language === 'es' ? 'Correo conectado correctamente.' : 'Mailbox connected successfully.');
      await loadCoachEmailQueue();
    }).catch(cause => setEmailConnectionNotice(cause instanceof Error ? cause.message : 'Mailbox connection could not be completed.'));
  }, [account?.userId, mode]);

  function visitFor(session: Session): VisitStatus | undefined {
    return visitStatuses.find(row =>
      row.sessionId === session.id &&
      row.clientId === session.clientId &&
      row.date === session.date &&
      row.startTime === session.startTime
    );
  }

  async function loadVisitStatuses() {
    try { setVisitStatuses(await visitConfirmation.list()); }
    catch { setErrorMessage('Could not refresh appointment confirmations. Try again.'); }
  }

  async function loadCoachEmailQueue() {
    if (!account || mode !== 'account') { setEmailQueue([]); setEmailConnection({ connected: false }); setEmailInbox([]); return; }
    setEmailQueueLoading(true);
    try {
      // Neon draft review must remain available when a legacy inbox is unavailable.
      const [items, connection, preferences] = await Promise.all([coachEmailQueue.list(), neonLoginEnabled ? coachEmailMailbox.status().catch(() => ({connected:false})) : coachEmailMailbox.status(), coachEmailMailbox.preferences()]);
      if (mediaOwnerRef.current !== account.userId) return;
      setEmailQueue(items);
      setEmailConnection(connection);
      setEmailPreferences(preferences);
      if (connection.connected) {
        try { setEmailInbox(await coachEmailMailbox.inbox()); setEmailConnectionNotice(''); }
        catch { setEmailInbox([]); setEmailConnectionNotice(language === 'es' ? 'No pudimos actualizar la bandeja. Reconecta tu correo e inténtalo de nuevo.' : 'We could not refresh the inbox. Reconnect your email and try again.'); }
      } else {
        setEmailInbox([]);
        setEmailConnectionNotice('');
      }
      setEmailQueueNotice('');
    } catch (cause) {
      setEmailQueueNotice(cause instanceof Error ? cause.message : (language === 'es' ? 'No pudimos actualizar los borradores. Inténtalo de nuevo.' : 'We could not refresh the drafts. Please try again.'));
    } finally { setEmailQueueLoading(false); }
  }

  function updateEmailPreference(key: keyof CoachEmailPreferences, value: boolean | string) {
    setEmailPreferences(current => ({ ...current, [key]: value }) as CoachEmailPreferences);
  }

  async function saveEmailPreferences() {
    setEmailPreferencesBusy(true);
    setEmailQueueNotice('');
    try {
      const saved = await coachEmailMailbox.preferences(emailPreferences);
      setEmailPreferences(saved);
      setEmailQueueNotice(language === 'es' ? 'Preferencias guardadas. Los nuevos seguimientos seguirán esta configuración.' : 'Preferences saved. New follow-ups will use these settings.');
    } catch (cause) {
      setEmailQueueNotice(cause instanceof Error ? cause.message : (language === 'es' ? 'No pudimos guardar las preferencias.' : 'We could not save your preferences.'));
    } finally { setEmailPreferencesBusy(false); }
  }

  function updateEmailQueueItem(id: string, patch: Partial<Pick<CoachEmailQueueItem, 'recipient' | 'subject' | 'body' | 'locale'>>) {
    setEmailQueue(current => current.map(item => item.id === id ? { ...item, ...patch } : item));
  }

  async function saveEmailQueueItem(item: CoachEmailQueueItem) {
    if (!(await confirmEmailAction(language === 'es' ? '¿Guardar los cambios de este borrador?' : 'Save changes to this draft?'))) return;
    setEmailQueueBusy(item.id);
    try {
      await coachEmailQueue.update({ id: item.id, recipient: item.recipient, subject: item.subject, body: item.body, locale: item.locale });
      await loadCoachEmailQueue();
      setEmailQueueNotice(language === 'es' ? 'Borrador guardado. Necesita una nueva aprobación.' : 'Draft saved. It needs approval again.');
    } catch (cause) { setEmailQueueNotice(cause instanceof Error ? cause.message : 'Could not save this draft.'); }
    finally { setEmailQueueBusy(null); }
  }

  async function approveEmailQueueItem(item: CoachEmailQueueItem) {
    const expectedOwnerId = account?.userId;
    if (!expectedOwnerId || (neonLoginEnabled && item.approval_available !== true)) return;
    if (!(await confirmEmailAction(neonLoginEnabled ? (language === 'es' ? '¿Confirmas programar este correo para el destinatario indicado? Revisa si ya respondió: el envío aprobado no consulta tu buzón automáticamente.' : 'Confirm scheduling this email for the displayed recipient? Check whether they have already replied: approved delivery does not automatically check your inbox.') : (language === 'es' ? '¿Confirmas programar este correo para el destinatario indicado?' : 'Confirm scheduling this email for the displayed recipient?')))) return;
    setEmailQueueBusy(item.id);
    try {
      if (mediaOwnerRef.current !== expectedOwnerId) throw Error('Coach session changed. Sign in again.');
      await coachEmailQueue.approve({id:item.id,recipient:item.recipient,subject:item.subject,body:item.body,locale:item.locale},expectedOwnerId);
      await loadCoachEmailQueue();
      setEmailQueueNotice(language === 'es' ? 'Correo aprobado y en cola. Aún no se ha enviado.' : 'Email approved and queued. Not sent yet.');
    } catch (cause) { setEmailQueueNotice(cause instanceof Error ? cause.message : 'Could not approve this email.'); }
    finally { setEmailQueueBusy(null); }
  }

  async function cancelEmailQueueItem(item: CoachEmailQueueItem) {
    if (!(await confirmEmailAction(language === 'es' ? '¿Cancelar este correo antes del envío?' : 'Cancel this email before delivery?'))) return;
    setEmailQueueBusy(item.id);
    try {
      await coachEmailQueue.cancel(item.id);
      setEmailQueue(current => current.filter(row => row.id !== item.id));
      setEmailQueueNotice(language === 'es' ? 'Correo cancelado antes del envío.' : 'Email cancelled before sending.');
    } catch (cause) { setEmailQueueNotice(cause instanceof Error ? cause.message : 'Could not cancel this email.'); }
    finally { setEmailQueueBusy(null); }
  }

  async function connectCoachMailbox(provider: 'google' | 'microsoft') {
    setEmailConnectionBusy(true);
    setEmailConnectionNotice('');
    try { const url = await coachEmailMailbox.connectUrl(provider); window.location.assign(url); }
    catch (cause) { setEmailConnectionNotice(cause instanceof Error ? cause.message : 'Could not start mailbox connection.'); setEmailConnectionBusy(false); }
  }

  async function disconnectCoachMailbox() {
    setEmailConnectionBusy(true);
    try { await coachEmailMailbox.disconnect(); setEmailConnection({ connected: false }); setEmailInbox([]); await loadCoachEmailQueue(); }
    catch (cause) { setEmailConnectionNotice(cause instanceof Error ? cause.message : 'Could not disconnect this mailbox.'); }
    finally { setEmailConnectionBusy(false); }
  }

  function startEmailReply(message: CoachEmailInboxItem) {
    const to = message.from?.[0]?.email ?? '';
    if (!to) { setEmailQueueNotice(language === 'es' ? 'No encontramos el correo del remitente.' : 'The sender email address is unavailable.'); return; }
    const subject = (message.subject ?? '').startsWith('Re:') ? message.subject ?? '' : 'Re: ' + (message.subject ?? '');
    setEmailStoredFiles([]);
    setEmailReply({ to, subject, body: '', replyToMessageId: message.id });
  }

  async function sendEmailReply() {
    if (!emailReply) return;
    setEmailConnectionBusy(true);
    try {
      await coachEmailMailbox.send(emailReply.to, emailReply.subject, emailReply.body, emailReply.replyToMessageId, language);
      setEmailReply(null);
      await loadCoachEmailQueue();
      setEmailQueueNotice(language === 'es' ? 'Respuesta enviada.' : 'Reply sent.');
    } catch (cause) { setEmailQueueNotice(cause instanceof Error ? cause.message : 'Could not send this reply.'); }
    finally { setEmailConnectionBusy(false); }
  }

  async function issueVisit(session: Session) {
    if (mode !== 'account') {
      reportVisit(session.id, language === 'es' ? 'Los enlaces privados se crean en el Coach Desk real, no en la vista de prueba.' : 'Private RSVP links are created in your real Coach Desk, not in sample preview.', true);
      return;
    }
    setVisitBusy(session.id);
    reportVisit(session.id, language === 'es' ? 'Generando enlace…' : 'Generating link…');
    setErrorMessage('');
    try {
      const url = await visitConfirmation.issue(session.id);
      setVisitUrls(current => ({ ...current, [session.id]: url }));
      reportVisit(session.id, language === 'es' ? 'Enlace privado creado. Puedes copiarlo o compartirlo.' : 'Private link created. You can copy or share it.');
      await loadVisitStatuses();
    } catch (cause) {
      reportVisit(session.id, visitError(cause, language === 'es' ? 'No se pudo generar el enlace. Inténtalo nuevamente.' : 'Could not create your visit invitation. Please try again.'), true);
    } finally { setVisitBusy(null); }
  }

  async function copyVisit(session: Session) {
    const url = visitUrls[session.id];
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      reportVisit(session.id, language === 'es' ? 'Enlace copiado.' : 'Link copied.');
    } catch {
      reportVisit(session.id, language === 'es' ? 'Mantén presionado el enlace visible para copiarlo.' : 'Press and hold the visible link to copy it manually.');
    }
  }

  function shareVisit(session: Session, channel: 'email' | 'sms') {
    const url = visitUrls[session.id];
    const client = workspace.clients.find(item => item.id === session.clientId);
    if (!url || !client) return;
    const firstName = client.name.split(' ')[0];
    const message = `Hi ${firstName}! Your ${session.type} session is scheduled for ${prettyDate(session.date)} at ${formatStart(session.startTime, language)}. Please confirm whether you will attend using this link: ${url}`;
    compose(client, message, 'Please confirm your training visit', channel);
  }

  async function markVisit(session: Session, status: 'Attended' | 'NoShow') {
    if (mode !== 'account') { reportVisit(session.id, language === 'es' ? 'La asistencia se registra en tu cuenta real.' : 'Attendance changes are available in your private workspace.', true); return; }
    setVisitBusy(session.id);
    try {
      await visitConfirmation.mark(session.id, status);
      await loadVisitStatuses();
      reportVisit(session.id, status === 'Attended' ? (language === 'es' ? 'Asistencia registrada.' : 'Attendance recorded.') : (language === 'es' ? 'Ausencia registrada.' : 'No-show recorded.'));
    } catch (cause) { reportVisit(session.id, visitError(cause, language === 'es' ? 'No se pudo guardar la asistencia.' : 'Could not save attendance.'), true); }
    finally { setVisitBusy(null); }
  }

  async function save(next: Workspace) {
    if (busy.current || !ready || errorMessage.includes('could not load'))
      return false;
    busy.current = true;
    setSaving(true);
    setErrorMessage('');
    if (mode === 'demo') {
      try {
        localStorage.setItem(
          'selflovegym-coachdesk-demo-v1',
          JSON.stringify(next)
        );
        setWorkspace(next);
        busy.current = false;
        setSaving(false);
        return true;
      } catch {
        setErrorMessage(
          'Could not save this preview on your device. Check browser storage.'
        );
        busy.current = false;
        setSaving(false);
        return false;
      }
    }
    try {
      const result = await api.put('/api/workspace', next);
      setWorkspace(result.data as Workspace);
      return true;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '';
      setErrorMessage(
        message.includes('409')
          ? 'This workspace changed in another tab. Reload before editing.'
          : 'Could not save your change. Your previous data is still here; please retry.'
      );
      return false;
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  async function shareSessionPayment(item: Payment, action: 'generate' | 'verify' | 'copy' | 'send') {
    if (mode !== 'account' || saving || busy.current || item.status === 'Paid') return;
    if (!Number.isFinite(item.amount) || item.amount < 0.5) return;
    busy.current = true; setSaving(true); setErrorMessage('');
    try {
      if(action === 'copy' || action === 'send') {
        const link=sessionLinks[item.id];
        if(!link || link.amount!==item.amount || link.clientId!==item.clientId || !isStripePaymentLink(link.url)) throw new Error('Payment link unavailable.');
        if(action==='copy') { await navigator.clipboard.writeText(link.url); setWorkoutToast(language==='es'?'Enlace copiado.':'Link copied.'); }
        else { await sendCoachPaymentLink(link.id,language); setWorkoutToast(language==='es'?'Correo enviado.':'Email sent.'); }
        return;
      }
      const result=action==='verify' ? await coachStripe.request('recover_manual_link',{paymentId:item.id}) : await coachStripe.request('create_link',{name:'Personal training session',amount:item.amount,interval:'one_time',clientId:item.clientId,paymentId:item.id});
      if(result.state==='paid_reconciled') {
        const fresh=await api.get('/api/workspace'); setWorkspace(fresh.data as Workspace); return;
      }
      if(result.state==='not_locked') {
        await coachStripe.request('sync'); const fresh=await api.get('/api/workspace'); setWorkspace(fresh.data as Workspace); return;
      }
      const url=String(result.link?.url??''),id=String(result.link?.id??'');
      if(!id||!isStripePaymentLink(url)) throw new Error('Payment link unavailable.');
      setSessionLinks(previous=>({...previous,[item.id]:{id,url,amount:item.amount,clientId:item.clientId}}));
    } catch { setErrorMessage(language==='es'?'No se pudo confirmar la operación. Verifica el pago antes de volver a generar un enlace.':'Could not confirm the operation. Verify payment before generating another link.'); }
    finally { busy.current=false; setSaving(false); }
  }

  function openModal(kind: Kind, item?: Client | Session | Payment | CheckIn | Membership | Reminder, clientId?: string, sessionDate?: string) {
    if (kind === 'client') {
      const current = item as Client | undefined;
      setForm({
        id: current?.id ?? '',
        name: current?.name ?? '',
        focus: current?.focus ?? '',
        status: current?.status ?? 'Active',
        joined: current?.joined ?? today(),
        checkInDay: current?.checkInDay ?? 'Monday',
        email: current?.email ?? '',
        phone: current?.phone ?? '',
      });
    } else if (kind === 'session') {
      const current = item as Session | undefined;
      setForm({
        id: current?.id ?? '',
        clientId: current?.clientId ?? clientId ?? workspace.clients[0]?.id ?? '',
        date: current?.date ?? sessionDate ?? today(),
        startTime: current?.startTime ?? '',
        minutes: String(current?.minutes ?? 45),
        type: current?.type ?? 'Strength',
        attendance: current?.attendance ?? 'Pending',
        note: current?.note ?? '',
      });
    } else if (kind === 'payment') {
      const current = item as Payment | undefined;
      setForm({
        id: current?.id ?? '',
        clientId: current?.clientId ?? workspace.clients[0]?.id ?? '',
        amount: String(current?.amount ?? ''),
        due: current?.due ?? today(),
        status: current?.status ?? 'Due',
        method: current?.method ?? '',
        paidAt: current?.paidAt ?? '',
        checkNumber: current?.checkNumber ?? '',
      });
    } else if (kind === 'membership') {
      const current = item as Membership | undefined;
      setForm({ id: current?.id ?? '', clientId: current?.clientId ?? clientId ?? workspace.clients[0]?.id ?? '', name: current?.name ?? '', amount: String(current?.amount ?? ''), interval: current?.interval ?? 'Monthly', nextDue: current?.nextDue ?? today(), status: current?.status ?? 'Active', paymentLink: current?.paymentLink ?? '' });
    } else if (kind === 'reminder') {
      const current = item as Reminder | undefined;
      setForm({ id: current?.id ?? '', clientId: current?.clientId ?? clientId ?? workspace.clients[0]?.id ?? '', subject: current?.subject ?? '', message: current?.message ?? '', due: current?.due ?? today(), status: current?.status ?? 'Pending' });
    } else {
      const current = item as CheckIn | undefined;
      setForm({
        id: current?.id ?? '',
        clientId: current?.clientId ?? workspace.clients[0]?.id ?? '',
        date: current?.date ?? today(),
        energy: current?.energy ?? 'Feeling good',
        note: current?.note ?? '',
      });
    }
    setFormError('');
    setModal(kind);
  }

  async function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!modal) return;
    const startTimeValue = modal === 'session' ? (sessionStartTimeRef.current?.value || form.startTime || '') : (form.startTime || '');
    if (modal === 'client' && !form.name?.trim()) {
      setFormError('Enter a client name.');
      return;
    }
    if (modal !== 'client' && !form.clientId) {
      setFormError('Add a client first.');
      return;
    }
    if (modal === 'session' && (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTimeValue)) && !form.id) {
      setFormError('Choose a start time to place this session on the calendar.');
      return;
    }
    if (modal === 'session' && startTimeValue && !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTimeValue)) {
      setFormError('Enter a valid session start time.');
      return;
    }
    if (
      modal === 'session' &&
      (!Number.isFinite(Number(form.minutes)) || Number(form.minutes) < 1 || Number(form.minutes) > 600)
    ) {
      setFormError('Enter a valid session length.');
      return;
    }
    if (
      modal === 'payment' &&
      (!form.amount ||
        !Number.isFinite(Number(form.amount)) ||
        Number(form.amount) < 0)
    ) {
      setFormError('Enter a valid amount.');
      return;
    }
    if (modal === 'membership' && (!form.name?.trim() || !form.amount || Number(form.amount) <= 0 || !Number.isFinite(Number(form.amount)))) {
      setFormError('Enter a membership name and a valid price.');
      return;
    }
    if (modal === 'membership' && form.paymentLink && !isStripePaymentLink(form.paymentLink)) {
      setFormError(language === 'es' ? 'Pega un enlace válido de Stripe que comience con https://buy.stripe.com/. Comprueba en Stripe que sea de tu propia cuenta y coincida con el precio.' : 'Paste a valid Stripe Payment Link beginning with https://buy.stripe.com/. Confirm in Stripe that it belongs to your account and matches the price.');
      return;
    }
    if (modal === 'reminder' && (!form.subject?.trim() || !form.message?.trim())) {
      setFormError('Add a subject and message.');
      return;
    }
    if (modal === 'client' && form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      setFormError('Enter a valid email address.');
      return;
    }
    if (modal === 'payment' && form.status === 'Paid' && !['Cash', 'Check', 'Transfer', 'Other'].includes(form.method)) {
      setFormError('Choose how the client paid.');
      return;
    }
    const recordId = form.id || uid();
    const next: Workspace = structuredClone(workspace);
    if (modal === 'client') {
      const item: Client = {
        id: recordId,
        name: form.name.trim(),
        focus: form.focus.trim(),
        status: form.status as Client['status'],
        joined: form.joined,
        checkInDay: form.checkInDay,
        email: form.email.trim(),
        phone: form.phone.trim(),
      };
      next.clients = form.id
        ? next.clients.map(row => (row.id === form.id ? item : row))
        : [...next.clients, item];
    } else if (modal === 'session') {
      const item: Session = {
        id: recordId,
        clientId: form.clientId,
        date: form.date,
        startTime: startTimeValue || undefined,
        minutes: Number(form.minutes),
        type: form.type,
        attendance: (['Pending','Attended','No show','Cancelled'].includes(form.attendance) ? form.attendance : 'Pending') as Session['attendance'],
        note: form.note.trim(),
      };
      next.sessions = form.id
        ? next.sessions.map(row => (row.id === form.id ? item : row))
        : [...next.sessions, item];
    } else if (modal === 'payment') {
      const item: Payment = {
        id: recordId,
        clientId: form.clientId,
        amount: Number(form.amount),
        due: form.due,
        status: form.status as Payment['status'],
        method: form.status === 'Paid' ? form.method as Payment['method'] : '',
        paidAt: form.status === 'Paid' ? (form.paidAt || today()) : '',
        checkNumber: form.status === 'Paid' && form.method === 'Check' ? form.checkNumber.trim() : '',
      };
      next.payments = form.id
        ? next.payments.map(row => (row.id === form.id ? item : row))
        : [...next.payments, item];
    } else if (modal === 'membership') {
      const item: Membership = { id: recordId, clientId: form.clientId, name: form.name.trim(), amount: Number(form.amount), interval: form.interval as Membership['interval'], nextDue: form.nextDue, status: form.status as Membership['status'], paymentLink: form.paymentLink.trim() };
      next.memberships = form.id ? next.memberships.map(row => row.id === form.id ? item : row) : [...next.memberships, item];
    } else if (modal === 'reminder') {
      const item: Reminder = { id: recordId, clientId: form.clientId, subject: form.subject.trim(), message: form.message.trim(), due: form.due, status: form.status as Reminder['status'] };
      next.reminders = form.id ? next.reminders.map(row => row.id === form.id ? item : row) : [...next.reminders, item];
    } else {
      const item: CheckIn = {
        id: recordId,
        clientId: form.clientId,
        date: form.date,
        energy: form.energy,
        note: form.note.trim(),
      };
      next.checkins = form.id
        ? next.checkins.map(row => (row.id === form.id ? item : row))
        : [...next.checkins, item];
    }
    const newlyPaid = modal === 'payment' && form.status === 'Paid' && workspace.payments.find(p => p.id === recordId)?.status !== 'Paid';
    if (await save(next)) {
      setModal(null);
      if (modal === 'session') setCalendarFocusDate(form.date);
      if (newlyPaid && mode === 'account') {
        try {
          await sendCoachPaymentConfirmation(recordId, language);
        } catch {
          setErrorMessage(language === 'es' ? 'Pago guardado. No se pudo confirmar el envío del correo.' : 'Payment saved. Email submission could not be confirmed.');
        }
      }
    }
  }

  async function remove(kind: Kind, recordId: string) {
    const label =
      kind === 'client'
        ? 'this client and all their sessions, memberships, payments, reminders and check-ins'
        : `this ${kind === 'checkin' ? 'check-in' : kind}`;
    const prompt = language === 'es'
      ? kind === 'client'
        ? '¿Borrar este cliente y todas sus sesiones, membresías, pagos, recordatorios y seguimientos? No se puede deshacer.'
        : '¿Borrar este registro? No se puede deshacer.'
      : `Delete ${label}? This cannot be undone.`;
    if (!(await confirmEmailAction(prompt,language==="es"?"Eliminar registro":"Delete record",language==="es"?"Eliminar":"Delete",true))) return;
    const next: Workspace = structuredClone(workspace);
    if (kind === 'client') {
      next.clients = next.clients.filter(item => item.id !== recordId);
      next.sessions = next.sessions.filter(item => item.clientId !== recordId);
      next.payments = next.payments.filter(item => item.clientId !== recordId);
      next.checkins = next.checkins.filter(item => item.clientId !== recordId);
      next.memberships = next.memberships.filter(item => item.clientId !== recordId);
      next.reminders = next.reminders.filter(item => item.clientId !== recordId);
    } else if (kind === 'session')
      next.sessions = next.sessions.filter(item => item.id !== recordId);
    else if (kind === 'payment')
      next.payments = next.payments.filter(item => item.id !== recordId);
    else if (kind === 'membership')
      next.memberships = next.memberships.filter(item => item.id !== recordId);
    else if (kind === 'reminder')
      next.reminders = next.reminders.filter(item => item.id !== recordId);
    else next.checkins = next.checkins.filter(item => item.id !== recordId);
    await save(next);
  }

  function compose(client: Client, message: string, subject = 'A note from your coach', channel: 'email' | 'sms' = 'email') {
    if (mode === 'demo') {
      setErrorMessage('Preview only: sign in and add a real client to compose messages.');
      return;
    }
    if (channel === 'email' && client.email) {
      window.location.href = `mailto:${encodeURIComponent(client.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`;
    } else if (channel === 'sms' && client.phone) {
      window.location.href = `sms:${client.phone.replace(/[^+\d]/g, '')}?body=${encodeURIComponent(message)}`;
    } else setErrorMessage(`Add ${channel === 'email' ? 'an email' : 'a phone number'} to this client first.`);
  }

  async function completeReminder(item: Reminder) {
    await save({ ...workspace, reminders: workspace.reminders.map(row => row.id === item.id ? { ...row, status: 'Done' as const } : row) });
  }

  function coachAuthMessage(error:unknown,verifying:boolean) {
    const status=error instanceof CoachAuthRequestError?error.status:0;
    if(verifying&&status===400)return language==='es'?'El código no es válido o ha caducado. Escribe el código del correo más reciente o solicita uno nuevo.':'This code is invalid or expired. Enter the code from your latest email or request a new one.';
    if(status===429)return language==='es'?'Has realizado varios intentos. Inténtalo más tarde.':'Too many attempts. Please try again later.';
    if(status===401||status===403)return language==='es'?'No pudimos comprobar tu acceso. Revisa tu correo e inténtalo otra vez.':'We could not verify your access. Check your email and try again.';
    return language==='es'?'No pudimos completar la solicitud. Inténtalo de nuevo.':'We could not complete your request. Please try again.';
  }
  async function requestNeonCode(resend=false) {
    if(neonAuthInFlight.current)return;
    neonAuthInFlight.current=true;setNeonAuthBusy(true);
    setErrorMessage('');setAuthNotice('');setLoginPassword('');
    try {
      if(!resend){const existing=await neonCoachAuth.getUser();if(existing){await restore();return;}}
      await neonCoachAuth.sendCode(loginEmail);
      setOtpSent(true);setOtpGeneration(n=>n+1);
      setAuthNotice(language==='es'?'Revisa tu correo y utiliza únicamente el código más reciente.':'Check your email and use only the most recent code.');
    } catch(e){setErrorMessage(coachAuthMessage(e,false));}
    finally{neonAuthInFlight.current=false;setNeonAuthBusy(false);}
  }
  async function signIn() {
    setErrorMessage('');
    setAuthNotice('');
    if(neonLoginEnabled){
      if(neonAuthInFlight.current)return;
      if(neonRestoreBlocked){await restore();return;}
      if(!otpSent){await requestNeonCode();return;}
      neonAuthInFlight.current=true;setNeonAuthBusy(true);
      try {
        await neonCoachAuth.verifyCode(loginEmail,loginPassword);
        setLoginPassword('');setOtpSent(false);await restore();
      }catch(e){
        setErrorMessage(coachAuthMessage(e,true));
        if(e instanceof CoachAuthRequestError&&e.status===400){setLoginPassword('');setOtpGeneration(n=>n+1);}
      }finally{neonAuthInFlight.current=false;setNeonAuthBusy(false);}
      return;
    }
    if (!loginEmail.trim() || loginPassword.length < 6) {
      setErrorMessage(language === 'es' ? 'Ingresa tu correo y una contraseña de al menos 6 caracteres.' : 'Enter your email and a password of at least 6 characters.');
      return;
    }
    try {
      if (creatingAccount) {
        const response = await auth.signUp(loginEmail.trim(), loginPassword);
        if (!response.session) {
          setAuthNotice(language === 'es' ? 'Revisa tu correo para confirmar tu cuenta. Después inicia sesión.' : 'Check your email to confirm your account, then sign in.');
          setCreatingAccount(false);
          setLoginPassword('');
          return;
        }
      } else {
        await auth.signInWithPassword(loginEmail.trim(), loginPassword);
      }
      setLoginPassword('');
      await restore();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Sign-in failed. Please try again.';
      setErrorMessage(!creatingAccount && /invalid login credentials/i.test(message)
        ? (language === 'es' ? 'No pudimos iniciar sesión. Si es tu primera vez, toca «Crear una cuenta nueva». Si ya te registraste, revisa o restablece tu contraseña.' : 'Unable to sign in. If this is your first visit, select “Create a new account”. Otherwise, check your password or reset it.')
        : message);
    }
  }

  async function finishPasswordRecovery() {
    setErrorMessage('');
    if (newPassword.length < 8) {
      setErrorMessage(language === 'es' ? 'Usa una contraseña de al menos 8 caracteres.' : 'Use a password with at least 8 characters.');
      return;
    }
    if (newPassword !== newPasswordConfirm) {
      setErrorMessage(language === 'es' ? 'Las contraseñas no coinciden.' : 'The passwords do not match.');
      return;
    }
    try {
      await auth.updatePassword(newPassword);
      setNewPassword('');
      setNewPasswordConfirm('');
      setRecoveringPassword(false);
      setCreatingAccount(false);
      setAuthNotice(language === 'es' ? 'Contraseña actualizada. Ya puedes entrar a tu cuenta.' : 'Password updated. You can now sign in.');
      await restore();
    } catch (cause) {
      setErrorMessage(cause instanceof Error ? cause.message : 'Could not update password');
    }
  }

  async function signOut() {
    setVisitUrls({}); setVisitFeedback({}); setVisitNotice('');
    if (isPublicPreview) { window.location.href = '/self-love-gym/'; return; }
    if (account?.userId) { try { localStorage.removeItem('slg-coach-resume-v1:' + account.userId); } catch { /* storage unavailable */ } }
    resumeOwner.current = null;
    await auth.signOut();
    setAccount(null);
    setIsOwner(false);
    setInvites([]);
    setMode('demo');
    setWorkspace(withDefaults({ revision: 0, clients: [], sessions: [], payments: [], checkins: [], memberships: [], reminders: [] }));
    setSection('Overview');
  }

  function exportCsv() {
    const header = [
      'Client',
      'Status',
      'Focus',
      'Sessions',
      'Paid USD',
      'Due USD',
      'Last check-in',
    ];
    const rows = workspace.clients.map(client => {
      const payments = workspace.payments.filter(
        item => item.clientId === client.id
      );
      const last = workspace.checkins
        .filter(item => item.clientId === client.id)
        .sort((a, b) => b.date.localeCompare(a.date))[0];
      return [
        client.name,
        client.status,
        client.focus,
        String(
          workspace.sessions.filter(item => item.clientId === client.id).length
        ),
        String(
          payments
            .filter(item => item.status === 'Paid')
            .reduce((sum, item) => sum + item.amount, 0)
        ),
        String(
          payments
            .filter(item => item.status === 'Due')
            .reduce((sum, item) => sum + item.amount, 0)
        ),
        last?.date ?? '',
      ];
    });
    const csv = [header, ...rows]
      .map(row =>
        row.map(value => `"${String(value).replaceAll('"', '""')}"`).join(',')
      )
      .join('\r\n');
    const url = URL.createObjectURL(
      new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' })
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'coach-desk-clients.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const clientName = (id: string) =>
    workspace.clients.find(client => client.id === id)?.name ?? 'Client';
  const visibleClients = useMemo(
    () =>
      workspace.clients.filter(item =>
        (clientFilter === 'all' || item.status.toLowerCase() === clientFilter) &&
        `${item.name} ${item.focus}`
          .toLowerCase()
          .includes(search.toLowerCase())
      ),
    [workspace.clients, search, clientFilter]
  );
  const due = workspace.payments.filter(item => item.status === 'Due');
  const dueTotal = due.reduce((sum, item) => sum + item.amount, 0);
  const paidTotal = workspace.payments
    .filter(item => item.status === 'Paid')
    .reduce((sum, item) => sum + item.amount, 0);
  const upcoming = [...workspace.sessions]
    .filter(item => item.date >= today())
    .sort((a, b) => a.date.localeCompare(b.date) || (a.startTime || '99:99').localeCompare(b.startTime || '99:99'));
  const sortedSessions = [...workspace.sessions].sort((a, b) =>
    b.date.localeCompare(a.date) || (b.startTime || '').localeCompare(a.startTime || '')
  );
  const sortedPayments = [...workspace.payments].sort((a, b) =>
    b.due.localeCompare(a.due)
  );
  const sortedCheckins = [...workspace.checkins].sort((a, b) =>
    b.date.localeCompare(a.date)
  );
  const sortedMemberships = [...workspace.memberships].sort((a, b) => a.nextDue.localeCompare(b.nextDue));
  const sortedReminders = [...workspace.reminders].sort((a, b) => a.due.localeCompare(b.due));
  const pendingReminders = sortedReminders.filter(item => item.status === 'Pending');
  const todayKey = today();
  const paymentsToReview = due.filter(item => item.due <= todayKey);
  const remindersToReview = pendingReminders.filter(item => item.due <= todayKey);
  const sessionsToday = upcoming.filter(item => item.date === todayKey && (!item.attendance || item.attendance === 'Pending'));
  const needsAttention = paymentsToReview.length + remindersToReview.length + sessionsToday.length;
  const pendingVisits = upcoming.filter(item => (!item.attendance || item.attendance === 'Pending') && item.date !== todayKey && visitFor(item)?.status === 'Pending');
  const confirmedToday = sessionsToday.filter(item => visitFor(item)?.status === 'Confirmed');
  const notificationItems: { key: string; count: number; label: string; Icon: typeof Bell; action: () => void }[] = [
    ...sessionsToday.filter(item=>visitFor(item)?.status !== 'Confirmed').map(item=>({key:'session:'+item.id+':'+item.date+':'+item.startTime,count:1,label:(language==='es'?'Cita de hoy: ':'Appointment today: ')+clientName(item.clientId),Icon:CalendarDays,action:()=>{setCalendarFocusDate(item.date);navigate('Calendar');openModal('session',item);}})),
    ...pendingVisits.map(item=>({key:'rsvp:'+item.id+':'+item.date+':'+item.startTime,count:1,label:(language==='es'?'Confirmación pendiente: ':'Pending RSVP: ')+clientName(item.clientId),Icon:Clock3,action:()=>{setCalendarFocusDate(item.date);navigate('Calendar');openModal('session',item);}})),
    ...confirmedToday.map(item=>({key:'confirmed:'+item.id+':'+item.date+':'+item.startTime,count:1,label:(language==='es'?'Cita confirmada: ':'Confirmed appointment: ')+clientName(item.clientId),Icon:Check,action:()=>{setCalendarFocusDate(item.date);navigate('Calendar');openModal('session',item);}})),
    ...remindersToReview.map(item=>({key:'reminder:'+item.id+':'+item.due,count:1,label:item.subject,Icon:Bell,action:()=>{navigate('Messages');openModal('reminder',item);}})),
    ...paymentsToReview.map(item=>({key:'payment:'+item.id+':'+item.due,count:1,label:(language==='es'?'Pago por revisar: ':'Payment to review: ')+clientName(item.clientId),Icon:CircleDollarSign,action:()=>{navigate('Payments');openModal('payment',item);}})),
  ].filter(item=>!readAlerts[item.key]);
  const notificationCount = notificationItems.length;
  const selectedClient = workspace.clients.find(item => item.id === selectedClientId);

  const action =
    section === 'Overview' || section === 'Clients'
      ? 'client'
      : section === 'Calendar' || section === 'Sessions'
        ? 'session'
        : section === 'Memberships'
          ? 'membership'
        : section === 'Payments'
          ? 'payment'
          : section === 'Messages'
            ? 'reminder'
          : 'checkin';
  const actionLabel =
    section === 'Overview' || section === 'Clients'
      ? 'Add client'
      : section === 'Calendar' || section === 'Sessions'
        ? 'Log session'
        : section === 'Memberships'
          ? 'Add membership'
        : section === 'Payments'
          ? 'Add payment'
          : section === 'Messages'
            ? 'Plan reminder'
          : 'Add check-in';

  // A guest invitation is deliberately outside the private coach sign-in.
  if (visitorToken) return <VisitResponse token={visitorToken} language={language} />;

  // Keep the branded loader on screen until Supabase has restored the session.
  if (!ready) return <CoachDeskSplash language={language} />;

  if (recoveringPassword) {
    return (
      <div className="shell" style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 24 }}>
        <main className="panel" style={{ width: '100%', maxWidth: 470, padding: 32, textAlign: 'center' }}>
          <div className="brand-mark" style={{ margin: '0 auto 20px' }}><span>SL</span></div>
          <span className="eyebrow">SELF LOVE GYM · COACH DESK</span>
          <h1>{language === 'es' ? 'Crea una contraseña nueva' : 'Create a new password'}</h1>
          <p>{language === 'es' ? 'Escribe tu nueva contraseña para recuperar tu acceso.' : 'Set your new password to regain access to your account.'}</p>
          <div className="language-switch" role="group" aria-label="Language / Idioma" style={{ justifyContent: 'center', margin: '20px 0' }}>
            <button className={language === 'en' ? 'selected' : ''} onClick={() => setLanguage('en')}>English</button>
            <button className={language === 'es' ? 'selected' : ''} onClick={() => setLanguage('es')}>Español</button>
          </div>
          {errorMessage && <p role="alert">{/no active Coach Desk subscription|no hay una suscripción activa/i.test(errorMessage) ? (language === "es" ? "No pudimos verificar tu suscripción. Inicia sesión con el correo que utilizaste al comprar." : "We couldn’t verify your subscription. Please sign in with the email used at checkout.") : errorMessage}</p>}
          <form onSubmit={event => { event.preventDefault(); void finishPasswordRecovery(); }} style={{ display: 'grid', gap: 12, textAlign: 'left' }}>
            <label>{language === 'es' ? 'Nueva contraseña' : 'New password'}<input type="password" minLength={8} required autoComplete="new-password" value={newPassword} onChange={event => setNewPassword(event.target.value)} style={{ width: '100%', padding: 12 }} /></label>
            <label>{language === 'es' ? 'Confirmar contraseña' : 'Confirm password'}<input type="password" minLength={8} required autoComplete="new-password" value={newPasswordConfirm} onChange={event => setNewPasswordConfirm(event.target.value)} style={{ width: '100%', padding: 12 }} /></label>
            <button className="primary-button" type="submit" style={{ width: '100%', justifyContent: 'center', padding: 15 }}>{language === 'es' ? 'Guardar contraseña' : 'Save new password'}</button>
          </form>
          <p style={{ fontSize: 11, marginTop: 20 }}>POWERED BY THE LAUNCH ERA</p>
        </main>
      </div>
    );
  }

  if (!account && neonLoginEnabled && (!ready || neonRestoreBlocked)) {
    return <div className="shell slg-login-shell" style={{minHeight:'100dvh',display:'grid',placeItems:'center',padding:24}}><main className="panel slg-login-panel" style={{width:'100%',maxWidth:470,padding:32,textAlign:'center'}}><h1>{language==='es'?'Recuperar tu sesión':'Restore your session'}</h1><p role="status">{!ready?(language==='es'?'Comprobando tu sesión…':'Checking your session…'):(language==='es'?'No pudimos comprobar tu acceso. No necesitas solicitar otro código.':'We could not verify your access. You do not need to request another code.')}</p>{ready&&<><p role="alert">{errorMessage}</p><button type="button" className="primary-button" onClick={()=>void restore()}>{language==='es'?'Reintentar':'Retry'}</button><button type="button" className="secondary-button" style={{display:'flex',justifyContent:'center',width:'100%',marginTop:12,padding:12}} onClick={async()=>{try{await signOut();setNeonRestoreBlocked(false);setOtpSent(false);setLoginPassword('');setErrorMessage('');}catch(e){setErrorMessage(e instanceof Error?e.message:'Sign out failed');}}}>{language==='es'?'Cambiar cuenta · Volver a entrar':'Change account · Log back in'}</button></>}</main></div>;
  }

  if (!account) {
    return (
      <div className="shell slg-login-shell" style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 24 }}>
        <main className="panel slg-login-panel" style={{ width: '100%', maxWidth: 470, padding: 32, textAlign: 'center' }}>
          <div className="brand-mark" style={{ margin: '0 auto 20px' }}><img src="/self-love-gym/favicon-heart.svg" alt="Self Love Gym" width="42" height="42" /></div>
          <span className="eyebrow">SELF LOVE GYM · COACH DESK</span>
          <h1>{language === 'es' ? 'Bienvenida' : 'Welcome back'}</h1>
          <p>{creatingAccount ? (language === 'es' ? '¿Es tu primera vez? Usa el mismo correo de tu compra, crea tu cuenta y confírmala. Tu suscripción activa permitirá entrar.' : 'First time here? Create your account with the same email used at checkout, then confirm it. An active subscription unlocks your workspace.') : (language === 'es' ? 'Entra a tu Coach Desk.' : 'Sign in to Coach Desk.')}</p>
          {errorMessage && <p role="alert">{errorMessage}</p>}
          {authNotice && <p role="status">{authNotice}</p>}
          <div className="language-switch" role="group" aria-label="Language / Idioma" style={{ justifyContent: 'center', margin: '20px 0' }}>
            <button className={language === 'en' ? 'selected' : ''} onClick={() => setLanguage('en')}>English</button>
            <button className={language === 'es' ? 'selected' : ''} onClick={() => setLanguage('es')}>Español</button>
          </div>
          <p style={{ fontWeight: 700, marginBottom: 8 }}>{creatingAccount ? (language === 'es' ? 'CREAR TU CUENTA' : 'CREATE YOUR ACCOUNT') : (language === 'es' ? 'ENTRAR A TU CUENTA' : 'SIGN IN')}</p>
          <form onSubmit={event => { event.preventDefault(); void signIn(); }} style={{ display: 'grid', gap: 12, textAlign: 'left' }}>
            <label>{language === 'es' ? 'Correo electrónico' : 'Email'}<input type="email" autoComplete="email" required value={loginEmail} disabled={neonLoginEnabled && (otpSent||neonAuthBusy)} onChange={event => setLoginEmail(event.target.value)} style={{ width: '100%', padding: 12 }} /></label>
            {neonLoginEnabled ? (otpSent && <label>{language==='es'?'Código de verificación':'Verification code'}<input key={otpGeneration} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,8}" maxLength={8} disabled={neonAuthBusy} required value={loginPassword} onChange={event=>setLoginPassword(event.target.value.replace(/\D/g,'').slice(0,8))} style={{width:'100%',padding:12}}/></label>) : <label>{language === 'es' ? 'Contraseña' : 'Password'}<input type="password" autoComplete={creatingAccount ? 'new-password' : 'current-password'} minLength={6} required value={loginPassword} onChange={event => setLoginPassword(event.target.value)} style={{ width: '100%', padding: 12 }} /></label>}
          <button type="submit" className="primary-button" disabled={!ready||neonAuthBusy} style={{ width: '100%', justifyContent: 'center', padding: 15 }}>
            <LogIn size={18} /> {neonLoginEnabled ? (otpSent ? (language==='es'?'Verificar código':'Verify code') : (language==='es'?'Enviar código':'Send one-time code')) : ready ? (creatingAccount ? (language === 'es' ? 'Crear cuenta' : 'Create account') : (language === 'es' ? 'Iniciar sesión' : 'Sign in')) : (language === 'es' ? 'Cargando…' : 'Loading…')}
          </button>
          {neonLoginEnabled&&otpSent&&<div style={{display:'grid',gap:8,textAlign:'center'}}>
            <button type="button" className="secondary-button" disabled={neonAuthBusy} onClick={()=>void requestNeonCode(true)} style={{width:'100%',justifyContent:'center',padding:12}}>{language==='es'?'Solicitar un código nuevo':'Request a new code'}</button>
            <button type="button" className="text-action" disabled={neonAuthBusy} onClick={()=>{setOtpSent(false);setLoginPassword('');setErrorMessage('');setAuthNotice('');}}>{language==='es'?'Cambiar correo electrónico':'Change email address'}</button>
          </div>}
          </form>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, margin: '16px 0 24px' }}>
            <button type="button" className="primary-button" disabled={neonAuthBusy} onClick={() => { setCreatingAccount(true); setOtpSent(false); setLoginPassword(''); setErrorMessage(''); setAuthNotice(''); }} style={{ width: '100%', justifyContent: 'center', padding: 14, background: creatingAccount ? undefined : '#f1ddf4', color: creatingAccount ? undefined : '#24172c' }}>{language === 'es' ? 'Crear una cuenta nueva' : 'Create account'}</button>
            <button type="button" className="text-action" disabled={neonAuthBusy} onClick={() => { setCreatingAccount(false); setOtpSent(false); setLoginPassword(''); setErrorMessage(''); setAuthNotice(''); }} style={{ width: '100%', padding: 12 }}>{language === 'es' ? 'Ya tengo una cuenta · Iniciar sesión' : 'I already have an account · Sign in'}</button>
          </div>
          {!creatingAccount && !neonLoginEnabled && <button type="button" className="text-action" onClick={async () => {
            setErrorMessage('');
            if (!loginEmail.trim()) { setErrorMessage(language === 'es' ? 'Escribe primero tu correo electrónico.' : 'Enter your email address first.'); return; }
            try {
              await auth.resetPassword(loginEmail.trim());
              setAuthNotice(language === 'es' ? 'Si existe una cuenta con ese correo, recibirás instrucciones para restablecer la contraseña.' : 'If an account exists for this email, you will receive password reset instructions.');
            } catch (cause) { setErrorMessage(cause instanceof Error ? cause.message : 'Could not request password reset'); }
          }} style={{ margin: '0 auto 14px' }}>{language === 'es' ? '¿Olvidaste tu contraseña?' : 'Forgot your password?'}</button>}
          <p style={{ fontSize: 12, marginTop: 8 }}>{language === 'es' ? 'Usa el correo de tu compra. Se requiere suscripción activa.' : 'Use your purchase email. Active subscription required.'}</p>
          <p style={{ marginTop: 20, fontSize: 12 }}><a href="./terms.html">{language === 'es' ? 'Términos' : 'Terms'}</a> · <a href="./privacy.html">{language === 'es' ? 'Privacidad' : 'Privacy'}</a></p>
          <p style={{ fontSize: 11 }}>POWERED BY THE LAUNCH ERA</p>
        </main>
      </div>
    );
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <span>SL</span>
          </div>
          <div>
            <strong>Self Love Gym</strong>
            <span>COACH DESK</span>
          </div>
        </div>
        <div className="sidebar-caption">WORKSPACE</div>
        <nav className="side-nav" aria-label="Main navigation">
          {nav.map(({ name, Icon }) => (
            <button
              key={name}
              className={`nav-item ${section === name ? 'active' : ''}`}
              onClick={() => {
                navigate(name);
              }}
            >
              <Icon size={19} strokeWidth={1.9} />
              <span>{name}</span>
              {name === 'Payments' && due.length > 0 && <i>{due.length}</i>}
            </button>
          ))}
        </nav>
        <div className="sidebar-spacer" />
        <div className="sidebar-note">
          <div className="note-icon">
            <Activity size={18} />
          </div>
          <strong>Less admin. More coaching.</strong>
          <p>
            Your clients, sessions and follow-ups, together in one calm place.
          </p>
        </div>
        <div className="sidebar-foot">
          <span className="avatar">{coachDisplayName[0].toUpperCase()}</span>
          <div>
            <strong>{coachDisplayName}</strong>{businessProfile.name.trim() && <span className="slg-company-name">{businessProfile.name}</span>}
            <span>
              Your private workspace
            </span>
          </div>
        </div>
        {account && <button type="button" className="slg-top-signout slg-sidebar-signout" onClick={async () => { if(await confirmEmailAction(language==="es"?"Puedes volver a iniciar sesión cuando quieras.":"You can sign in again at any time.",language==="es"?"Cerrar sesión":"Sign out",language==="es"?"Salir":"Sign out")) void signOut(); }}><LogOut size={18}/><span>{language === "es" ? "Salir" : "Log out"}</span></button>}
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="mobile-brand">
            <span className="brand-mark">
              <span>SL</span>
            </span>
            <strong>Self Love Gym</strong>
          </div>
          <span className="topbar-label">
            COACH DESK <span> / {section}</span>
          </span>
          <div className="top-actions">
            <span className="today-tag">{prettyDate(today(), language)}</span>
            <div ref={notificationRef} className="slg-notification-wrap">
              <button type="button" className={`slg-notification-bell${notificationCount > 0 && !notificationsOpen ? " has-unread" : ""}`} aria-label={language === 'es' ? 'Notificaciones' : 'Notifications'} aria-expanded={notificationsOpen} aria-controls="slg-notification-panel" onClick={() => setNotificationsOpen(open => !open)}>
                <Bell size={20} aria-hidden="true" />{notificationCount > 0 && <span className="slg-notification-badge" aria-hidden="true">{notificationCount}</span>}
              </button>
              {notificationsOpen && <section id="slg-notification-panel" className="slg-notification-panel" aria-label={language === 'es' ? 'Notificaciones' : 'Notifications'}>
                <div className="slg-notification-heading"><div><strong>{language === 'es' ? 'Notificaciones' : 'Notifications'}</strong><small>{language === 'es' ? 'Tu actividad actual' : 'Your current activity'}</small></div><button type="button" aria-label={language === 'es' ? 'Cerrar notificaciones' : 'Close notifications'} onClick={() => { setNotificationsOpen(false); notificationRef.current?.querySelector('button')?.focus(); }}><X size={18}/></button></div>
                {notificationItems.length ? notificationItems.map(({key,count,label,Icon,action}) => <button type="button" className="slg-notification-row" key={key} onClick={()=>{markAlertRead(key);setNotificationsOpen(false);action();}}><span className="slg-notification-icon"><Icon size={17}/></span><span>{label}</span><strong>{count}</strong><ChevronRight size={15}/></button>) : <p className="slg-notification-empty">{language === 'es' ? 'Todo al día. No tienes alertas pendientes.' : 'All caught up. No current alerts.'}</p>}
              </section>}
            </div>
            <span className="topbar-private-label">{isPublicPreview ? (language === 'es' ? 'Modo de demostración' : 'Sample preview') : (language === 'es' ? 'Espacio privado' : 'Private workspace')}</span>
          </div>
        </header>

        {!ready ? (
          <div className="loading">Opening your workspace…</div>
        ) : (
          <>
            {isPublicPreview && (
              <div className="demo-strip">
                <span className="demo-dot" />
                <span>
                  <strong>{language === 'es' ? 'Demostración interactiva' : 'Interactive preview'}</strong> · {language === 'es' ? 'Explora con clientes ficticios. Los cambios se quedan en tu navegador.' : 'Explore with fictional clients. Changes stay in your browser.'}
                </span>
                <button
                  onClick={async () => {
                    if (await confirmEmailAction(language === 'es' ? 'Se restaurarán los datos de ejemplo.' : 'Sample data will be restored.',language==='es'?'Restablecer demo':'Reset demo',language==='es'?'Restablecer':'Reset',true)) {
                      localStorage.removeItem('selflovegym-coachdesk-demo-v1');
                      setWorkspace(sample);
                      setErrorMessage('');
                    }
                  }}
                >
                  {language === 'es' ? 'Reiniciar demo' : 'Reset preview'}
                </button>
              </div>
            )}
            {errorMessage && (
              <div className="error-banner" role="alert">
                {errorMessage}
                <button onClick={() => void restore()}>Reload</button>
              </div>
            )}

            <div className="content">
              {section !== 'Overview' && !(section === 'Clients' && selectedClient) && <button type="button" onClick={() => navigate(sectionTrail.current.pop() || 'Overview', true)} style={{display:'inline-flex',alignItems:'center',minHeight:44,padding:'0 4px',marginBottom:4,border:0,background:'transparent',boxShadow:'none',color:'inherit',fontSize:13,fontWeight:500,cursor:'pointer'}}>{language === 'es' ? '← Atrás' : '← Back'}</button>}
              <div className={section === 'Overview' ? 'page-heading overview-heading' : (section === 'Clients' && selectedClient ? 'page-heading coach-profile-page-title' : 'page-heading')}>
                <div>
                  <div className="eyebrow">
                    {section === 'Overview'
                      ? 'COACH DESK'
                      : 'COACHING WORKSPACE'}
                  </div>
                  <h1>
                    {section === 'Overview'
                       ? (language === 'es' ? 'Resumen de hoy' : "Today's overview")
                       : section === 'Calendar' ? (language === 'es' ? 'Calendario de clientes' : 'Client calendar')
                       : section}
                  </h1>
                  <p>
                    {section === 'Overview'
                       ? (language === 'es' ? 'Todo lo importante de tus clientes, en un lugar.' : 'Your clients, sessions and follow-ups in one place.')
                       : section === 'Calendar'
                        ? (language === 'es' ? 'Todas las citas de tus clientes, con horarios y detalles.' : 'Every client appointment, time and detail in one calendar.')
                       : section === 'Clients'
                        ? 'Every client, their focus and their next step.'
                        : section === 'Sessions'
                          ? 'A clear record of the work you do together.'
                          : section === 'Memberships'
                            ? 'Recurring plans and each client’s payment link.'
                          : section === 'Settings'
                            ? 'Make this space feel like yours and keep it close on your device.'
                          : section === 'Payments'
                            ? 'Record cash and check payments without mixing them with online charges.'
                            : section === 'Messages'
                              ? 'Write a personal note and keep reminders on your list.'
                            : 'The conversations that keep your coaching personal.'}
                  </p>
                </div>
                {section !== 'Settings' && section !== 'Overview' && !(section === 'Clients' && selectedClient) && <button
                  className="primary-button"
                  onClick={() => openModal(action)}
                  disabled={
                    saving || (action !== 'client' && !workspace.clients.length)
                  }
                >
                  <Plus size={18} />
                  {actionLabel}
                </button>}
              </div>

              {section === 'Overview' && (
                <>
                  <section className="welcome-hero">
                    <div className="welcome-copy">
                      <span>{language === 'es' ? 'TU ESPACIO DE COACHING' : 'YOUR COACHING SPACE'}</span>
                      <h2>{language === 'es' ? '¡Buenos días' : 'Good morning'}, {coachDisplayName} ✨</h2>
                      <p>{language === 'es' ? 'Pequeños pasos, grandes cambios. Aquí tienes el resumen de tu comunidad.' : 'Small steps create big changes. Here is what is happening in your community.'}</p>
                      <div className="welcome-pills">
                        <span>{workspace.clients.filter(item => item.status === 'Active').length} {language === 'es' ? 'clientes activos' : 'active clients'}</span>
                        <span>{upcoming.length} {language === 'es' ? 'sesiones próximas' : 'upcoming sessions'}</span>
                      </div>
                    </div>
                    <div className="welcome-orb" aria-hidden="true"><Heart size={35} fill="currentColor"/></div>
                  </section>
                  <section className="action-center" aria-label={language === 'es' ? 'Prioridades de hoy' : "Today's priorities"}>
                    <div className="action-center-heading">
                      <div>
                        <span className="eyebrow">{language === 'es' ? 'TU AGENDA' : 'YOUR WORKLIST'}</span>
                        <h2>{language === 'es' ? 'Lo que necesita tu atención' : 'What needs your attention'}</h2>
                      </div>
                      <span className="attention-count">{needsAttention > 0 ? needsAttention : (workspace.clients.length === 0 ? '01' : '✓')}</span>
                    </div>
                    <div className="attention-list">
                      {paymentsToReview.length > 0 && <button className="attention-row" type="button" onClick={() => navigate('Payments')}>
                        <span className="attention-icon"><CircleDollarSign size={20}/></span>
                        <span className="attention-details"><strong>{language === 'es' ? 'Pagos por revisar' : 'Payments to review'}</strong><small>{language === 'es' ? `${paymentsToReview.length} ${paymentsToReview.length === 1 ? 'registro pendiente' : 'registros pendientes'} · pagos manuales` : `${paymentsToReview.length} outstanding manual ${paymentsToReview.length === 1 ? 'record' : 'records'}`}</small></span>
                        <ArrowRight size={18} className="attention-arrow" />
                      </button>}
                      {remindersToReview.length > 0 && <button className="attention-row" type="button" onClick={() => navigate('Messages')}>
                        <span className="attention-icon"><Bell size={20}/></span>
                        <span className="attention-details"><strong>{language === 'es' ? 'Recordatorios listos para revisar' : 'Reminders ready to review'}</strong><small>{language === 'es' ? `${remindersToReview.length} para hoy o antes · envío manual` : `${remindersToReview.length} due today or earlier · send manually`}</small></span>
                        <ArrowRight size={18} className="attention-arrow" />
                      </button>}
                      {sessionsToday.length > 0 && <button className="attention-row" type="button" onClick={() => { setCalendarFocusDate(today()); navigate('Calendar'); }}>
                        <span className="attention-icon"><CalendarDays size={20}/></span>
                        <span className="attention-details"><strong>{language === 'es' ? 'Sesiones de hoy' : "Today's sessions"}</strong><small>{language === 'es' ? `${sessionsToday.length} ${sessionsToday.length === 1 ? 'sesión registrada' : 'sesiones registradas'}` : `${sessionsToday.length} ${sessionsToday.length === 1 ? 'scheduled session' : 'scheduled sessions'}`}</small></span>
                        <ArrowRight size={18} className="attention-arrow" />
                      </button>}
                      {needsAttention === 0 && workspace.clients.length === 0 && <button className="attention-row" type="button" onClick={() => openModal('client')}>
                        <span className="attention-icon"><UsersRound size={20}/></span>
                        <span className="attention-details"><strong>{language === 'es' ? 'Añade tu primer cliente' : 'Add your first client'}</strong><small>{language === 'es' ? 'Abre su ficha y empieza a llevar sus registros.' : 'Create a profile to start keeping records.'}</small></span>
                        <ArrowRight size={18} className="attention-arrow" />
                      </button>}
                      {needsAttention === 0 && workspace.clients.length > 0 && <button className="attention-row" type="button" onClick={() => navigate('Clients')}>
                        <span className="attention-icon"><Check size={20}/></span>
                        <span className="attention-details"><strong>{language === 'es' ? 'Todo al día' : 'All caught up'}</strong><small>{language === 'es' ? 'No hay pagos vencidos, recordatorios pendientes ni sesiones para hoy.' : 'No overdue payments, due reminders or sessions today.'}</small></span>
                        <ArrowRight size={18} className="attention-arrow" />
                      </button>}
                    </div>
                  </section>
                  <section className="dashboard-shortcuts" aria-label={language === 'es' ? 'Acciones rápidas' : 'Quick actions'}>
                    <div className="dashboard-shortcuts-title">{language === 'es' ? 'Acciones rápidas' : 'Quick actions'}</div>
                    <div className="dashboard-shortcuts-grid">
                      <button type="button" onClick={() => openModal('client')}><UsersRound size={19}/><span>{language === 'es' ? 'Nuevo cliente' : 'New client'}</span><Plus size={15}/></button>
                      <button type="button" onClick={() => openModal('session')} disabled={!workspace.clients.length}><CalendarDays size={19}/><span>{language === 'es' ? 'Registrar sesión' : 'Log session'}</span><Plus size={15}/></button>
                      <button type="button" onClick={() => openModal('payment')} disabled={!workspace.clients.length}><CircleDollarSign size={19}/><span>{language === 'es' ? 'Anotar pago' : 'Record payment'}</span><Plus size={15}/></button>
                    </div>
                  </section>
                  <div className="stats">
                    <div className="stat stat-feature">
                      <span>ACTIVE CLIENTS</span>
                      <div>
                        <strong>
                          {
                            workspace.clients.filter(
                              item => item.status === 'Active'
                            ).length
                          }
                        </strong>
                        <UsersRound size={25} />
                      </div>
                      <small>People in your care</small>
                    </div>
                    <div className="stat">
                      <span>UPCOMING SESSIONS</span>
                      <div>
                        <strong>{upcoming.length}</strong>
                        <CalendarDays size={24} />
                      </div>
                      <small>On your calendar</small>
                    </div>
                    <div className="stat">
                      <span>PAYMENTS DUE</span>
                      <div>
                        <strong>{money(dueTotal)}</strong>
                        <CircleDollarSign size={24} />
                      </div>
                      <small>{`${due.length} ${due.length === 1 ? 'open entry' : 'open entries'}`}</small>
                    </div>
                    <div className="stat">
                      <span>RECORDED AS PAID</span>
                      <div>
                        <strong>{money(paidTotal)}</strong>
                        <Check size={24} />
                      </div>
                      <small>Manual records only</small>
                    </div>
                  </div>
                  <div className="overview-grid">
                    <section className="panel">
                      <div className="panel-heading">
                        <div>
                          <span className="eyebrow">COMING UP</span>
                          <h2>Next sessions</h2>
                        </div>
                        <button
                          className="arrow-button"
                          onClick={() => navigate('Calendar')}
                        >
                          View all <ArrowRight size={16} />
                        </button>
                      </div>
                      {upcoming.length ? (
                        upcoming.slice(0, 4).map(item => (
                          <button className="list-row coach-upcoming-action" type="button" onClick={() => { setCalendarFocusDate(item.date); navigate('Calendar'); }} key={item.id}>
                            <div className="date-tile">
                              <b>
                                {new Date(
                                  `${item.date}T12:00:00`
                                ).toLocaleDateString('en-US', {
                                  day: '2-digit',
                                })}
                              </b>
                              <span>
                                {new Date(
                                  `${item.date}T12:00:00`
                                ).toLocaleDateString('en-US', {
                                  month: 'short',
                                })}
                              </span>
                            </div>
                            <div className="row-main">
                              <strong>{clientName(item.clientId)}</strong>
                              <small>
                                {formatStart(item.startTime, language)} · {item.type} · {item.minutes} min
                              </small>
                            </div>
                            <ChevronRight size={17} />
                          </button>
                        ))
                      ) : (
                        <div className="empty-mini">
                          No upcoming sessions yet. Add one when you're ready.
                        </div>
                      )}
                    </section>
                    <section className="panel soft-panel">
                      <div className="panel-heading">
                        <div>
                          <span className="eyebrow">STAY CONNECTED</span>
                          <h2>Check-in notes</h2>
                        </div>
                        <button
                          className="arrow-button"
                          onClick={() => navigate('Check-ins')}
                        >
                          View all <ArrowRight size={16} />
                        </button>
                      </div>
                      {sortedCheckins.length ? (
                        sortedCheckins.slice(0, 3).map(item => (
                          <div className="quote-row" key={item.id}>
                            <div className="circle-avatar">
                              {clientName(item.clientId).slice(0, 1)}
                            </div>
                            <div>
                              <div className="quote-top">
                                <strong>{clientName(item.clientId)}</strong>
                                <small>{prettyDate(item.date, language)}</small>
                              </div>
                              <p>{item.note || item.energy}</p>
                            </div>
                          </div>
                        ))
                      ) : (
                        <div className="empty-mini">
                          A little note after each check-in goes a long way.
                        </div>
                      )}
                    </section>
                  </div>
                </>
              )}

              {section === 'Workouts' && (
                <section className="panel list-panel">
                  {neonLoginEnabled && isOwner && mode==='account' && account?.userId && <LegacyMediaImport key={account.userId} ownerId={account.userId} language={language} onImported={()=>{setActivityNotice(language==='es'?'Originales importados y verificados. Actualiza los estados de los adjuntos.':'Originals imported and verified. Refresh attachment statuses.')}}/>}
                  <div className="list-toolbar"><div><span className="eyebrow">{language === 'es' ? 'ENTRENAMIENTO EN CASA' : 'AT-HOME TRAINING'}</span><h2>{language === 'es' ? 'Rutinas para tus clientes' : 'Client workouts'}</h2></div><span className="badge green">{workspace.workouts.length} {language === 'es' ? 'rutinas' : 'workouts'}</span></div>
                  <form className="coach-extra-form" onSubmit={async event => { event.preventDefault(); const videoId = workoutVideoLink.trim() ? youtubeVideoId(workoutVideoLink) : null; if(workoutVideoLink.trim() && !videoId){setActivityNotice(language==='es'?'Introduce un enlace válido de YouTube.':'Enter a valid YouTube video link.');return;} const safeLink=videoId?'https://www.youtube.com/watch?v='+videoId:''; const item: WorkoutAssignment = { id: uid(), title: workoutTitle.trim(), details: [workoutDetails.trim(), safeLink ? (language==='es'?'Workout completo: ':'Full workout video: ') + safeLink : ''].filter(Boolean).join('\n\n'), videoLink: safeLink, target: workoutTarget, media: workoutMedia.map(media => ({...media, status: mediaReceipts[media.request_id] ?? media.status})), createdAt: new Date().toISOString() }; if (!item.title || !item.details) return; if (await save({ ...workspace, workouts: [item, ...workspace.workouts] })) { setWorkoutTitle(''); setWorkoutDetails(''); setWorkoutVideoLink(''); setWorkoutMedia([]); setActivityNotice(language === 'es' ? 'Rutina guardada.' : 'Workout saved.'); } }}>
                    <label>{language === 'es' ? 'Nombre de la rutina' : 'Workout name'}<input required maxLength={90} value={workoutTitle} onChange={e => setWorkoutTitle(e.target.value)} placeholder={language === 'es' ? 'Ej. Fuerza en casa · 25 min' : 'e.g. At-home strength · 25 min'} /></label>
                    <label>{language === 'es' ? 'Ejercicios e instrucciones' : 'Exercises and instructions'}<textarea required rows={4} maxLength={3000} value={workoutDetails} onChange={e => setWorkoutDetails(e.target.value)} placeholder={language === 'es' ? 'Series, repeticiones, descansos y modificaciones…' : 'Sets, reps, rest and modifications…'} /></label>
                    <label>{language === 'es' ? 'Asignar a' : 'Assign to'}<select value={workoutTarget} onChange={e => setWorkoutTarget(e.target.value)}><option value="group">{language === 'es' ? 'Todos los clientes activos' : 'All active clients'}</option>{workspace.clients.filter(c => c.status === 'Active').map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
                    <div className="coach-extra-form">
                      <label>{language === 'es' ? 'Añadir foto' : 'Add photo'}<input type="file" accept="image/png,image/jpeg,image/webp" disabled={mode !== 'account' || mediaBusy} onChange={e => { const file=e.target.files?.[0]; e.target.value=''; if(file) void addWorkoutMedia(file,'photo'); }}/></label>
                      <label>{language === 'es' ? 'Video corto de bienvenida' : 'Short welcome video'}<input type="file" accept="video/mp4,video/quicktime,video/webm,.mov,.mp4,.webm" disabled={mode !== 'account' || mediaBusy} onChange={e => { const file=e.target.files?.[0]; e.target.value=''; if(file) void addWorkoutMedia(file,'video'); }}/></label>
                      <small>{language === 'es' ? (import.meta.env.VITE_SLG_R2_MEDIA_ENABLED==='true'?'Hasta 2 minutos · Máx. 100 MiB · Archivo privado. MOV, MP4 o WebM.':'Hasta 2 minutos · Máx. 2.9 MB.') : (import.meta.env.VITE_SLG_R2_MEDIA_ENABLED==='true'?'Up to 2 minutes · Max. 100 MiB · Private upload. MOV, MP4 or WebM.':'Up to 2 minutes · Max. 2.9 MB.')}</small>
                       <label>{language === 'es' ? 'Enlace al workout completo (video largo)' : 'Full workout link (long video)'}<input type="url" inputMode="url" placeholder="https://www.youtube.com/watch?v=…" value={workoutVideoLink} onChange={e=>setWorkoutVideoLink(e.target.value)} /></label>
                       <small>{language === 'es' ? 'Comparte rutinas completas con un enlace de YouTube, sin subir archivos pesados.' : 'Share full workouts with a YouTube link instead of uploading large files.'}</small>
                      {mediaBusy && <div role="status" aria-live="polite"><p>{language==='es'?'Subiendo archivo':'Uploading file'} · {mediaProgress}%</p><progress value={mediaProgress} max={100} style={{width:'100%',accentColor:'#c83f8c'}}/></div>}
                      {workoutMedia.map(media => <div className="workout-media-row" key={media.request_id}><span className="workout-media-name" title={media.name}>{media.name}</span><small role="status">{mediaLabel(mediaReceipts[media.request_id])}</small> <button type="button" className="secondary-button" onClick={async () => { try { await refreshWorkoutMedia(media.request_id); } catch {setActivityNotice(language==='es'?'No se pudo consultar el estado.':'Could not refresh status.');} }}>{language==='es'?'Actualizar':'Refresh'}</button>{import.meta.env.VITE_SLG_R2_MEDIA_ENABLED==='true' && ((mediaReceipts[media.request_id] ?? media.status))==='completed' && <button type="button" className="secondary-button" onClick={async()=>{try{await downloadCoachPrivateMedia(media.request_id,media.name);}catch{setActivityNotice(language==='es'?'No se pudo descargar el archivo.':'Could not download file.');}}}>{language==='es'?'Descargar':'Download'}</button>}</div>)}
                    </div>
                    <button className="primary-button" type="submit" disabled={mediaBusy}><Send size={16}/>{language === 'es' ? 'Guardar rutina' : 'Save workout'}</button>
                  </form>
                  {activityNotice && <p role="status" className="form-hint">{activityNotice}</p>}
                  
                  <div className="coach-extra-list">{workspace.workouts.map(item => { const recipients = workspace.clients.filter(c => String(c.status).trim().toLowerCase() === 'active' && (item.target === 'group' || c.id === item.target)); const selectedRecipient = item.target === 'group' ? recipients.find(c=>c.id===workoutRecipientChoices[item.id]) : recipients[0]; const emails = recipients.map(c => c.email).filter(Boolean); return <article className="coach-extra-card" key={item.id}><div><strong>{item.title}</strong><small>{item.target === 'group' ? (language === 'es' ? 'Grupo · clientes activos' : 'Group · active clients') : recipients[0]?.name ?? 'Client'}</small><p>{item.details}</p>{item.videoLink && youtubeVideoId(item.videoLink) && <p><a href={'https://www.youtube.com/watch?v='+youtubeVideoId(item.videoLink)} target="_blank" rel="noopener noreferrer">{language==='es'?'Ver workout completo':'Watch full workout'} <ExternalLink size={14}/></a></p>}{item.media?.map(media => <div className="workout-media-row" key={media.request_id}><span className="workout-media-name" title={media.name}>{media.name}</span><small role="status">{mediaLabel(mediaReceipts[media.request_id])}</small> </div>)}</div>{item.target === 'group' && <label>{language==='es'?'Seleccionar cliente':'Select client'}<select value={selectedRecipient?.id ?? ''} onChange={e=>setWorkoutRecipientChoices(prev=>({...prev,[item.id]:e.target.value}))}><option value="">{language==='es'?'Elegir cliente':'Choose client'}</option>{recipients.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}<button type="button" className="secondary-button" disabled={!selectedRecipient || sendingWorkout !== null} onClick={()=>{if(selectedRecipient)openModal('client',selectedRecipient)}}>{language==='es'?'Editar cliente':'Edit client'}</button><button type="button" className="secondary-button" disabled={!emails.length || mode !== 'account' || sendingWorkout !== null || workoutDelivery[item.id]==='pending' || workoutDelivery[item.id]==='sent' || (item.media ?? []).some(media => mediaReceipts[media.request_id] !== 'completed')} onClick={async () => { if(workoutSendLock.current) return; workoutSendLock.current=true; const expectedOwner=deliveryOwner; const reviewedRevision=workspace.revision; setSendingWorkout(item.id); setActivityNotice(''); setWorkoutToast(''); const owner=expectedOwner; try { if(neonLoginEnabled && (!owner || !(await confirmEmailAction(language==='es'?'La rutina se enviará a los clientes activos seleccionados. No se repetirán los envíos anteriores.':'The workout will be sent to selected active clients. Previous deliveries will not be repeated.',language==='es'?'Enviar rutina':'Send workout',language==='es'?'Enviar':'Send')) || deliveryOwnerRef.current!==owner))return; for (const media of item.media ?? []) { if (await refreshWorkoutMedia(media.request_id) !== 'completed') { setWorkoutToast(language==='es'?'Adjunto todavía no disponible.':'Attachment is not ready yet.'); return; } } let timeoutId: ReturnType<typeof setTimeout> | undefined; const receipt=await Promise.race([sendCoachWorkout(item.id, language, owner, reviewedRevision),new Promise<never>((_,reject)=>{timeoutId=setTimeout(()=>reject(new Error('Delivery confirmation timeout')),(neonLoginEnabled?70000:25000));})]).finally(()=>{if(timeoutId!==undefined)clearTimeout(timeoutId);}); if(deliveryOwnerRef.current!==owner)return; if(receipt.native){ const status=receipt.confirmed?'sent':receipt.blocked||receipt.remaining>0?'partial':receipt.queued>0?'pending':receipt.review>0?'failed':'unknown'; setWorkoutDelivery(old=>({...old,[item.id]:status})); setWorkoutToast(receipt.confirmed?(language==='es'?'Correo enviado.':'Email sent.'):receipt.blocked?(language==='es'?'No se pudo enviar la rutina.':'Workout could not be sent.'):language==='es'?receipt.sent+' aceptados · '+receipt.remaining+' por enviar · '+receipt.review+' por revisar':receipt.sent+' accepted · '+receipt.remaining+' remaining · '+receipt.review+' to review'); return; } const confirmed=receipt.confirmed && receipt.sent > 0 && receipt.sent >= new Set(emails.map(email=>email.trim().toLowerCase())).size; setWorkoutDelivery(old=>({...old,[item.id]:confirmed?'sent':'pending'})); setWorkoutToast(confirmed?(language==='es'?'Correo enviado correctamente.':'Email sent successfully.'):(language==='es'?'Verificando envío…':'Checking delivery…')); } catch { if(deliveryOwnerRef.current!==owner)return; if(neonLoginEnabled){setWorkoutDelivery(old=>({...old,[item.id]:'unknown'}));setWorkoutToast(language==='es'?'Envío pendiente de verificación.':'Delivery pending verification.');}else if(item.media?.length){setWorkoutDelivery(old=>({...old,[item.id]:'pending'}));setWorkoutToast(language==='es'?'Verificando envío…':'Checking delivery…');}else{setWorkoutDelivery(old=>({...old,[item.id]:'unknown'}));setWorkoutToast(language==='es'?'No se pudo confirmar el envío.':'Delivery could not be confirmed.');} } finally { workoutSendLock.current=false; setSendingWorkout(null); } }}>{sendingWorkout === item.id ? (language === 'es' ? 'Enviando…' : 'Sending…') : workoutDelivery[item.id]==='sent' ? (language==='es'?'Enviado':'Sent') : workoutDelivery[item.id]==='pending' ? (language==='es'?'Verificando…':'Checking…') : workoutDelivery[item.id]==='partial' ? (language==='es'?'Continuar envío':'Continue sending') : (language === 'es' ? 'Enviar correo' : 'Send email')}</button>{(workoutDelivery[item.id]==='pending'||workoutDelivery[item.id]==='unknown'||workoutDelivery[item.id]==='failed'||workoutDelivery[item.id]==='partial')&&(neonLoginEnabled||Boolean(item.media?.length))&&<button type="button" className="secondary-button" onClick={async()=>{try{const owner=deliveryOwner;const status=await getCoachWorkoutDeliveryStatus(item.id,owner);if(deliveryOwnerRef.current===owner)setWorkoutDelivery(old=>({...old,[item.id]:status}));}catch{setWorkoutToast(language==='es'?'No se pudo consultar el estado.':'Could not check delivery status.');}}}>{language==='es'?'Comprobar estado':'Check status'}</button>}<button type="button" className="secondary-button" disabled={mode !== 'account' || !selectedRecipient?.phone || sendingWorkout !== null} onClick={()=>{if(selectedRecipient)compose(selectedRecipient,item.title+'\n\n'+item.details,item.title,'sms')}}>{language==='es'?'Enviar SMS':'Send SMS'}</button><button type="button" className="secondary-button slg-delete-record" disabled={sendingWorkout !== null} onClick={async () => { if(await confirmEmailAction(language === "es" ? "Esta acción no se puede deshacer." : "This action cannot be undone.",language==="es"?"Eliminar rutina":"Delete workout",language==="es"?"Eliminar":"Delete",true)) await save({...workspace,workouts:workspace.workouts.filter(row=>row.id!==item.id)}); }}><Trash2 size={17}/>{language === "es" ? "Borrar" : "Delete"}</button></article>; })}{!workspace.workouts.length && <p className="empty-mini">{language === 'es' ? 'Crea tu primera rutina.' : 'Create your first workout.'}</p>}</div>
                </section>
              )}

              {section === 'Video Calls' && (
                <section className="panel list-panel">
                  <div className="list-toolbar"><div><span className="eyebrow">{language === 'es' ? 'SESIONES EN VIVO' : 'LIVE SESSIONS'}</span><h2>{language === 'es' ? 'Videollamadas' : 'Video calls'}</h2></div><span className="badge green">{workspace.videoInvites.length} {language === 'es' ? 'programadas' : 'scheduled'}</span></div>
                  <form className="coach-extra-form" onSubmit={async event => { event.preventDefault(); let url: URL; try { url = new URL(callLink); } catch { setActivityNotice(language === 'es' ? 'Añade un enlace válido de Google Meet o Zoom.' : 'Add a valid Google Meet or Zoom link.'); return; } if (url.protocol !== 'https:' || !/(meet\.google\.com|zoom\.us)$/.test(url.hostname)) { setActivityNotice(language === 'es' ? 'Usa un enlace HTTPS de Google Meet o Zoom.' : 'Use an HTTPS Google Meet or Zoom link.'); return; } const item: VideoInvite = { id: uid(), title: callTitle.trim(), date: callDate, time: callTime, duration: Number(callDuration), link: url.toString(), target: callTarget, createdAt: new Date().toISOString() }; if (!item.title) return; if (await save({ ...workspace, videoInvites: [item, ...workspace.videoInvites] })) { setCallTitle(''); setCallLink(''); setActivityNotice(language === 'es' ? 'Videollamada guardada.' : 'Video call saved.'); } }}>
                    <label>{language === 'es' ? 'Nombre de la sesión' : 'Session name'}<input required maxLength={90} value={callTitle} onChange={e => setCallTitle(e.target.value)} placeholder={language === 'es' ? 'Ej. Seguimiento semanal' : 'e.g. Weekly check-in'} /></label>
                    <div className="form-grid"><label>{language === 'es' ? 'Fecha' : 'Date'}<input type="date" required value={callDate} onChange={e => setCallDate(e.target.value)} /></label><label>{language === 'es' ? 'Hora' : 'Time'}<input type="time" required value={callTime} onChange={e => setCallTime(e.target.value)} /></label></div>
                    <div className="form-grid"><label>{language === 'es' ? 'Duración' : 'Duration'}<select value={callDuration} onChange={e => setCallDuration(e.target.value)}><option value="15">15 min</option><option value="30">30 min</option><option value="45">45 min</option><option value="60">60 min</option></select></label><label>{language === 'es' ? 'Invitar a' : 'Invite'}<select value={callTarget} onChange={e => setCallTarget(e.target.value)}><option value="group">{language === 'es' ? 'Grupo · clientes activos' : 'Group · active clients'}</option>{workspace.clients.filter(c => c.status === 'Active').map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label></div>
                    <label>Google Meet / Zoom URL<input type="url" required value={callLink} onChange={e => setCallLink(e.target.value)} placeholder="https://meet.google.com/…" /></label>
                    <button className="primary-button" type="submit"><Video size={16}/>{language === 'es' ? 'Programar videollamada' : 'Schedule video call'}</button>
                  </form>
                  {activityNotice && <p role="status" className="form-hint">{activityNotice}</p>}
                  <div className="coach-extra-list">{workspace.videoInvites.map(item => { const recipients = item.target === 'group' ? workspace.clients.filter(c => c.status === 'Active') : workspace.clients.filter(c => c.id === item.target); const emails = recipients.map(c => c.email).filter(Boolean); return <article className="coach-extra-card" key={item.id}><div><strong>{item.title}</strong><small>{prettyDate(item.date, language)} · {item.time} · {item.duration} min · {item.target === 'group' ? (language === 'es' ? 'Grupo' : 'Group') : recipients[0]?.name ?? 'Client'}</small><p><a href={item.link} target="_blank" rel="noreferrer">{language === 'es' ? 'Abrir videollamada' : 'Open video call'}</a></p></div><button type="button" className="secondary-button" disabled={!emails.length} onClick={() => { window.location.href = 'mailto:' + emails.join(',') + '?subject=' + encodeURIComponent(item.title) + '&body=' + encodeURIComponent((language === 'es' ? 'Te invito a nuestra sesión: ' : 'You are invited to our session: ') + item.date + ' ' + item.time + '\n' + item.link); }}>{language === 'es' ? 'Enviar invitación' : 'Send invitation'}</button></article>; })}{!workspace.videoInvites.length && <p className="empty-mini">{language === 'es' ? 'Programa tu primera videollamada.' : 'Schedule your first video call.'}</p>}</div>
                </section>
              )}

              {section === 'Calendar' && (
                <CoachCalendar
                  language={language}
                  sessions={workspace.sessions}
                  clients={workspace.clients}
                  focusDate={calendarFocusDate}
                  onNewSession={date => openModal('session', undefined, undefined, date)}
                  onEditSession={item => openModal('session', item)}
                  onOpenClient={id => { navigate('Clients'); setSelectedClientId(id); }}
                  visitFor={visitFor}
                  inviteUrlFor={item => visitUrls[item.id]}
                  onIssueVisit={item => void issueVisit(item)}
                  onCopyVisit={item => void copyVisit(item)}
                  onShareVisit={(item, channel) => shareVisit(item, channel)}
                  onMarkVisit={(item, status) => void markVisit(item, status)}
                  visitBusy={visitBusy}
                  visitFeedbackFor={item => visitFeedback[item.id]}
                />
              )}

              {section === 'Calendar' && mode === 'account' && (
                <section className="panel list-panel">
                  <div className="list-toolbar"><div><span className="eyebrow">COACH DESK</span><h2>{language==='es'?'Calendario de automatizaciones':'Automation calendar'}</h2></div><button className="secondary-button" disabled={emailQueueLoading} onClick={()=>void loadCoachEmailQueue()}>{language==='es'?'Actualizar':'Refresh'}</button></div>
                  {emailQueueNotice && <p role="status">{emailQueueNotice}</p>}
                  {emailQueueLoading ? <p>{language==='es'?'Cargando…':'Loading…'}</p> : emailQueue.filter(item=>!['sent','cancelled','canceled','failed'].includes(item.status)).length ? [...emailQueue].filter(item=>!['sent','cancelled','canceled','failed'].includes(item.status)).sort((a,b)=>a.scheduled_at.localeCompare(b.scheduled_at)).map(item=><div className="record-row" key={item.id}><div className="record-icon peach"><Mail size={20}/></div><div className="record-main"><strong>{item.subject}</strong><span>{item.recipient}</span><small>{new Date(item.scheduled_at).toLocaleString(language==='es'?'es-US':'en-US',{timeZone:emailPreferences.timezone})} · {emailPreferences.timezone}</small><small>{item.status.replaceAll('_',' ')} · {item.approved_at?(language==='es'?'Aprobado':'Approved'):(language==='es'?'Sin aprobar':'Not approved')}</small></div><button className="secondary-button" onClick={()=>navigate('Messages')}>{language==='es'?'Revisar':'Review'}</button></div>) : <p>{language==='es'?'No hay envíos pendientes.':'No pending deliveries.'}</p>}
                </section>
              )}

              {section === 'Clients' && (selectedClient ? (
                <ClientProfile
                  language={language}
                  client={selectedClient}
                  sessions={workspace.sessions.filter(item => item.clientId === selectedClient.id)}
                  payments={workspace.payments.filter(item => item.clientId === selectedClient.id)}
                  memberships={workspace.memberships.filter(item => item.clientId === selectedClient.id)}
                  checkins={workspace.checkins.filter(item => item.clientId === selectedClient.id)}
                  onBack={() => setSelectedClientId(null)}
                  onEdit={() => openModal('client', selectedClient)}
                  onNewSession={() => openModal('session', undefined, selectedClient.id)}
                  onOpenCalendar={date => { setCalendarFocusDate(date); navigate('Calendar'); }}
                />
              ) : (
                <section className="panel list-panel">
                  <div className="list-toolbar">
                    <div>
                      <span className="eyebrow">YOUR PEOPLE</span>
                      <h2>
                        {workspace.clients.length}{' '}
                        {workspace.clients.length === 1 ? 'client' : 'clients'}
                      </h2>
                    </div>
                    <div className="toolbar-right">
                      <label className="search-box">
                        <Search size={17} />
                        <input
                          placeholder="Search clients"
                          value={search}
                          onChange={event => setSearch(event.target.value)}
                        />
                      </label>
                      <button
                        className="secondary-button"
                        onClick={exportCsv}
                        disabled={!workspace.clients.length}
                      >
                        <ArrowDownToLine size={17} /> Export CSV
                      </button>
                    </div>
                  </div>
                  <div className="coach-client-filter" role="group" aria-label={language === 'es' ? 'Filtrar clientes por estado' : 'Filter clients by status'}>
                    {(['all', 'active', 'paused'] as const).map(value => (
                      <button type="button" key={value} aria-pressed={clientFilter === value}
                        className={clientFilter === value ? 'active' : ''}
                        onClick={() => setClientFilter(value)}>
                        {value === 'all' ? (language === 'es' ? 'Todos' : 'All')
                          : value === 'active' ? (language === 'es' ? 'Activos' : 'Active')
                          : (language === 'es' ? 'En pausa' : 'Paused')}
                      </button>
                    ))}
                  </div>
                  {visibleClients.length ? (
                    visibleClients.map(item => (
                      <div className="client-row" key={item.id}>
                        <button type="button" className="client-avatar coach-client-avatar-button" onClick={() => setSelectedClientId(item.id)} aria-label={language === 'es' ? `Abrir ficha de ${item.name}` : `Open ${item.name}'s profile`}>
                          {item.name
                            .split(' ')
                            .map(word => word[0])
                            .slice(0, 2)
                            .join('')
                            .toUpperCase()}
                        </button>
                        <div className="client-info">
                          <button type="button" className="coach-client-name-button" onClick={() => setSelectedClientId(item.id)}><strong>{item.name}</strong></button>
                          <span>
                            {item.focus || 'No focus added'} · Check-in{' '}
                            {item.checkInDay}
                          </span>
                          <button type="button" className="coach-profile-link" onClick={() => setSelectedClientId(item.id)}>
                            {language === 'es' ? 'Ver ficha' : 'View profile'} <ArrowRight size={14}/>
                          </button>
                        </div>
                        <span
                          className={`badge ${item.status === 'Active' ? 'green' : 'muted'}`}
                        >
                          {item.status}
                        </span>
                        <div className="row-actions">
                          <button
                            onClick={() => openModal('client', item)}
                            aria-label={`Edit ${item.name}`}
                          >
                            Edit
                          </button>
                          <button
                            onClick={() => void remove('client', item.id)}
                            aria-label={`Delete ${item.name}`}
                          >
                            <Trash2 size={17} />
                          </button>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="empty-large">
                      {search
                        ? 'No clients match that search.'
                        : 'Your client list starts here. Add the first person you coach.'}
                    </div>
                  )}
                </section>
              ))}

              {section === 'Sessions' && (
                <section className="panel list-panel">
                  <div className="list-toolbar">
                    <div>
                      <span className="eyebrow">TIME TOGETHER</span>
                      <h2>Session log</h2>
                    </div>
                    <span className="helper">
                      {language === 'es' ? 'Confirmación antes de cada visita. Enviar por correo/SMS abre tu aplicación de mensajes; el envío automático aún no está conectado.' : 'RSVP before each visit. Email/SMS opens a message draft; automatic delivery is not connected yet.'}
                    </span>
                  </div>
                  {visitNotice && <p role="status" className="form-hint">{visitNotice}</p>}
                  {sortedSessions.length ? (
                    sortedSessions.map(item => (
                      <div className="record-row" key={item.id}>
                        <div className="record-icon lavender">
                          <Clock3 size={20} />
                        </div>
                        <div className="record-main">
                          <strong>{clientName(item.clientId)}</strong>
                          <span>
                            {formatStart(item.startTime, language)} · {item.type} · {item.minutes} minutes
                            {item.note ? ` · ${item.note}` : ''}
                          </span>
                          <small style={{ display: 'block', marginTop: 6 }}>
                            RSVP: {visitFor(item)?.status === 'Confirmed' ? (language === 'es' ? 'Confirmado ✓' : 'Confirmed ✓') : visitFor(item)?.status === 'CannotAttend' ? (language === 'es' ? 'No puede asistir' : 'Cannot attend') : (language === 'es' ? 'Pendiente' : 'Pending')} · {visitFor(item)?.attendanceStatus === 'Attended' ? 'Attended' : visitFor(item)?.attendanceStatus === 'NoShow' ? 'No show' : 'Not marked'}
                            {item.date === shifted(1) ? (language === 'es' ? ' · Enviar recordatorio hoy' : ' · Send reminder today') : ''}
                          </small>
                          {visitUrls[item.id] && <p style={{ overflowWrap: 'anywhere', marginTop: 6, fontSize: 11 }}><a href={visitUrls[item.id]} target="_blank" rel="noreferrer">Private RSVP link</a> · {visitUrls[item.id]}</p>}
                        </div>
                        <span className="record-date">
                          {prettyDate(item.date, language)}
                        </span>
                        <div className="row-actions" style={{ flexWrap: 'wrap' }}>
                          <button onClick={() => void issueVisit(item)} disabled={visitBusy === item.id}>{visitBusy === item.id ? 'Working…' : visitFor(item) ? 'New RSVP link' : 'Create RSVP link'}</button>
                          {visitUrls[item.id] && <>
                            <button onClick={() => void copyVisit(item)}>Copy link</button>
                            <button onClick={() => shareVisit(item, 'email')}>Email</button>
                            <button onClick={() => shareVisit(item, 'sms')}>SMS</button>
                          </>}
                          {visitFor(item) && <><button onClick={() => void markVisit(item, 'Attended')} disabled={visitBusy === item.id}>Attended</button><button onClick={() => void markVisit(item, 'NoShow')} disabled={visitBusy === item.id}>No-show</button></>}
                          <button onClick={() => openModal('session', item)}>
                            Edit
                          </button>
                          <button
                            onClick={() => void remove('session', item.id)}
                            aria-label="Delete session"
                          >
                            <Trash2 size={17} />
                          </button>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="empty-large">
                      No sessions yet. Log a session to keep your schedule
                      together.
                    </div>
                  )}
                </section>
              )}

              {section === 'Memberships' && (
                <>
                  
                  <section className="panel list-panel coach-offline-payments">
                    <div className="list-toolbar"><div><span className="eyebrow">PAYMENT LINKS</span><h2>{language === 'es' ? 'Membresías y enlaces de pago' : 'Memberships & payment links'}</h2></div><button className="secondary-button" onClick={() => openModal('membership')} disabled={!workspace.clients.length}>{language === 'es' ? 'Añadir enlace' : 'Add payment link'}</button></div>
                    {sortedMemberships.length ? sortedMemberships.map(item => {
                      const client = workspace.clients.find(row => row.id === item.clientId);
                      return <div className="record-row" key={item.id}><div className="record-icon lavender"><CreditCard size={20}/></div><div className="record-main"><strong>{item.name} · {client?.name ?? 'Client'}</strong><span>{money(item.amount)} / {item.interval.toLowerCase()} · {language === 'es' ? 'Próxima fecha' : 'Next due'} {prettyDate(item.nextDue,language)} · {item.status}</span></div><div className="row-actions">{isStripePaymentLink(item.paymentLink) && <button onClick={async () => { try { if (navigator.share) await navigator.share({title:item.name,url:item.paymentLink}); else await navigator.clipboard.writeText(item.paymentLink); } catch { window.prompt("Payment link",item.paymentLink); } }}>{language === "es" ? "Compartir" : "Share"}</button>}{isStripePaymentLink(item.paymentLink) && <a href={item.paymentLink} target="_blank" rel="noopener noreferrer">{language === 'es' ? 'Abrir enlace' : 'Open link'}</a>}<button onClick={() => openModal('membership',item)}>{language === 'es' ? 'Editar' : 'Edit'}</button><button onClick={() => void remove('membership',item.id)} aria-label="Delete membership"><Trash2 size={17}/></button></div></div>;
                    }) : <div className="empty-large">{language === 'es' ? 'No hay registros de membresías anteriores.' : 'No previously saved memberships.'}</div>}
                  </section>
                </>
              )}

              {section === 'Payments' && (
                <>
                  <CoachPayments language={language} mode={mode === 'account' ? 'account' : 'demo'} clients={workspace.clients} view="payments" />
                  <section className="panel list-panel coach-offline-payments">
                    <div className="list-toolbar"><div><span className="eyebrow">MANUAL PAYMENT RECORDS</span><h2>{language === 'es' ? 'Pagos registrados manualmente' : 'Manually recorded payments'}</h2></div><button className="primary-button" onClick={() => openModal('payment')} disabled={!workspace.clients.length}>{language === 'es' ? 'Anotar pago' : 'Record payment'}</button></div>
                    <p className="section-note">{language === "es" ? "Confirma únicamente pagos recibidos por efectivo, cheque, transferencia u otro método manual. Los cobros online requieren verificación de Stripe." : "Confirm only payments received by cash, check, transfer or another manual method. Online charges require Stripe verification."}</p>{sortedPayments.length ? sortedPayments.map(item => <div className="record-row" key={item.id}>
                      <div className="record-icon peach"><CircleDollarSign size={20}/></div>
                      <div className="record-main"><strong>{clientName(item.clientId)}</strong><span>{prettyDate(item.due,language)} · {money(item.amount)} · {item.method || (language === 'es' ? 'Pendiente' : 'Pending')}</span></div>
                      <span className={`badge ${item.status === 'Paid' ? 'green' : 'amber'}`}>{item.status === 'Paid' ? (language === 'es' ? '✓ Pagado' : '✓ Paid') : (language === 'es' ? 'Pendiente' : 'Pending')}</span>{item.status !== 'Paid' && <button type="button" className="primary-button" style={{background:'#DE2987',color:'#fff',borderRadius:9,padding:'8px 12px',fontSize:12}} disabled={saving} onClick={() => openModal('payment',{...item,status:'Paid',paidAt:today()})}>{language === 'es' ? 'Confirmar pago' : 'Confirm payment'}</button>}
                      <div className="row-actions">{item.status !== 'Paid' && <><button disabled={saving || mode !== 'account'} onClick={() => void shareSessionPayment(item,'generate')}>{language === 'es' ? 'Generar enlace' : 'Generate link'}</button><button disabled={saving || mode !== 'account'} onClick={() => void shareSessionPayment(item,'verify')}>{language === 'es' ? 'Verificar pago' : 'Verify payment'}</button>{sessionLinks[item.id]?.amount===item.amount && sessionLinks[item.id]?.clientId===item.clientId && <><button disabled={saving} onClick={() => void shareSessionPayment(item,'copy')}>{language==='es'?'Copiar enlace':'Copy link'}</button><button disabled={saving} onClick={() => void shareSessionPayment(item,'send')}>{language==='es'?'Enviar enlace':'Send link'}</button></>}</>}<button onClick={() => openModal('payment',item)}>{language === 'es' ? 'Editar' : 'Edit'}</button><button onClick={() => void remove('payment',item.id)} aria-label="Delete payment"><Trash2 size={17}/></button></div>
                    </div>) : <div className="empty-large">{language === 'es' ? 'Todavía no hay pagos registrados.' : 'No payments recorded yet.'}</div>}
                  </section>
                </>
              )}

              {section === 'Messages' && (
                <>
                  <div className="membership-intro message-intro"><div><span className="eyebrow">PERSONAL FOLLOW-UPS</span><h2>Messages with intention.</h2><p>{language === 'es' ? 'Revisa los seguimientos preparados automáticamente y aprueba cada mensaje antes de enviarlo. Los recordatorios personales siguen siendo borradores que puedes abrir y enviar desde tu correo o SMS.' : 'Review follow-ups prepared automatically and approve each message before it sends. Personal reminders remain drafts you can open and send from your email or SMS app.'}</p></div><Bell size={36} /></div>
                  {mode === 'account' && (
                    <section className="panel list-panel email-automation-panel">
                      <div className="list-toolbar"><div><span className="eyebrow">EMAIL AUTOMATION</span><h2>{language === 'es' ? 'Revisar antes de enviar' : 'Review before sending'}</h2></div><button onClick={() => void loadCoachEmailQueue()} disabled={emailQueueLoading}>{emailQueueLoading ? (language === 'es' ? 'Actualizando…' : 'Refreshing…') : (language === 'es' ? 'Actualizar' : 'Refresh')}</button></div>
                      <p className="section-note">{language === 'es' ? 'Nada se envía hasta que lo apruebes. Cuando un mensaje empieza a procesarse, ya no se puede cancelar.' : 'Nothing sends until you approve it. Once a message starts processing, it can no longer be cancelled.'}</p>
                      <div className="email-connect-card" style={{display:'flex',alignItems:'center',gap:12}}>
                        <Mail size={22} aria-hidden="true" />
                        <div><strong>{language === 'es' ? 'Tu cuenta de Coach Desk' : 'Your Coach Desk account'}</strong><span>{account?.email || coachDisplayName}</span><span>{language === 'es' ? 'Los mensajes directos usan el servicio de correo de Coach Desk. Los seguimientos programados están en revisión.' : 'Direct messages use Coach Desk email. Scheduled follow-ups are under review.'}</span></div>
                      </div>
                      {neonLoginEnabled && account?.userId && <CoachEmailDesigner key={account.userId} ownerId={account.userId} language={language} brand={coachDisplayName}/>}
                      <section className="email-preferences-card">
                        <div className="email-preferences-heading"><div><strong>{language==='es'?'Plantillas de correo':'Email templates'}</strong><span>{language==='es'?'Personaliza el asunto y mensaje, y guarda tus plantillas. El envío programado aún no está disponible.':'Customize your subject and message, then save your templates. Scheduled delivery is not yet available.'}</span></div></div>
                        <div className="field"><label>{language==='es'?'Idioma de la plantilla':'Template language'}<select value={coachTemplateLocale} onChange={e=>setCoachTemplateLocale(e.target.value as 'en'|'es')}><option value="en">English</option><option value="es">Español</option></select></label></div>{([['welcome','Bienvenida','Welcome'],['before','Antes del entrenamiento','Before training'],['attendance','Confirmar asistencia','Attendance confirmation'],['today','Hoy es el día','Training day'],['after','Después del entrenamiento','After training'],['nutrition','Nutrición entre sesiones','Between-session nutrition']] as const).map(([key,es,en])=><details key={key} style={{padding:'12px',margin:'8px 0',border:'1px solid #eadce9',borderRadius:14,background:'#fff'}}><summary style={{cursor:'pointer',fontSize:15,fontWeight:600,color:'#49354e',padding:'6px 0'}}>{language==='es'?es:en}</summary><div className="field"><label>{language==='es'?'Asunto':'Subject'}</label><input disabled={!templateReady||templateBusy} maxLength={160} value={coachTemplates[key]?.[coachTemplateLocale]?.subject??''} onChange={e=>setCoachTemplates(p=>({...p,[key]:{...p[key],[coachTemplateLocale]:{subject:e.target.value,body:p[key]?.[coachTemplateLocale]?.body??''}}}))}/></div><div className="field"><label>{language==='es'?'Mensaje':'Message'}</label><textarea disabled={!templateReady||templateBusy} rows={4} maxLength={4000} value={coachTemplates[key]?.[coachTemplateLocale]?.body??''} onChange={e=>setCoachTemplates(p=>({...p,[key]:{...p[key],[coachTemplateLocale]:{subject:p[key]?.[coachTemplateLocale]?.subject??'',body:e.target.value}}}))}/></div></details>)}
                        <button className="primary-button" disabled={!templateReady||templateBusy} onClick={async()=>{if(!(await confirmEmailAction(language==='es'?'¿Guardar tus plantillas?':'Save your templates?')))return;setTemplateBusy(true);try{await auth.saveCoachTemplates(coachTemplates);setTemplateNotice(language==='es'?'Plantillas guardadas.':'Templates saved.');}catch(e){setTemplateNotice(e instanceof Error?e.message:'Could not save templates.');}finally{setTemplateBusy(false);}}}>{language==='es'?'Guardar plantillas':'Save templates'}</button>
                        {templateNotice&&<p role="status">{templateNotice}</p>}
                      </section>
                      <div className="email-preferences-card">
                        <div className="email-preferences-heading"><div><strong>{language === 'es' ? 'Preferencias de seguimiento' : 'Follow-up preferences'}</strong><span>{language === 'es' ? 'Guarda borradores automáticos para revisarlos antes de enviar.' : 'Prepare automatic drafts for review before anything sends.'}</span></div><button onClick={() => void saveEmailPreferences()} disabled={emailPreferencesBusy}>{emailPreferencesBusy ? (language === 'es' ? 'Guardando…' : 'Saving…') : (language === 'es' ? 'Guardar' : 'Save')}</button></div>
                        <div className="email-preferences-grid">
                          {([
                            ['inquiry_followups', language === 'es' ? 'Consultas' : 'Inquiries'],
                            ['new_client_followups', language === 'es' ? 'Clientes nuevos' : 'New clients'],
                            ['session_reminders', language === 'es' ? 'Recordatorios de sesión' : 'Session reminders'],
                            ['checkin_reminders', language === 'es' ? 'Check-ins semanales' : 'Weekly check-ins'],
                          ] as const).map(([key,label]) => <label key={key}><input type="checkbox" checked={emailPreferences[key]} onChange={event => updateEmailPreference(key,event.target.checked)} /><span>{label}</span></label>)}
                          <label className="email-timezone"><span>{language === 'es' ? 'Zona horaria' : 'Time zone'}</span><select value={emailPreferences.timezone} onChange={event => updateEmailPreference('timezone',event.target.value)}><option value="America/New_York">Eastern</option><option value="America/Chicago">Central</option><option value="America/Denver">Mountain</option><option value="America/Los_Angeles">Pacific</option><option value="America/Puerto_Rico">Puerto Rico</option></select></label>
                        </div>
                      </div>
                      {mode === 'account' && <section className="panel" style={{display:'grid',gap:12,padding:16}}>
                        <h3>{language==='es'?'Editor de automatizaciones':'Automation templates'}</h3>
                        <label>{language==='es'?'Tipo de correo':'Email type'}<select value={templateKind} onChange={e=>setTemplateKind(e.target.value)}><option value="inquiry">{language==='es'?'Consultas':'Inquiries'}</option><option value="new_client">{language==='es'?'Clientes nuevos':'New clients'}</option><option value="session_reminder">{language==='es'?'Recordatorios':'Session reminders'}</option><option value="checkin_reminder">{language==='es'?'Seguimientos':'Check-ins'}</option></select></label>
                        <label>{language==='es'?'Idioma':'Language'}<select value={templateLocale} onChange={e=>setTemplateLocale(e.target.value as 'en'|'es')}><option value="en">English</option><option value="es">Español</option></select></label>
                        <label>{language==='es'?'Asunto':'Subject'}<input maxLength={200} value={templateDraft.subject} onChange={e=>setTemplateDraft(d=>({...d,subject:e.target.value}))}/></label>
                        <label>{language==='es'?'Mensaje':'Message'}<textarea rows={6} maxLength={8000} value={templateDraft.body} onChange={e=>setTemplateDraft(d=>({...d,body:e.target.value}))}/></label>
                        <small>{'{{client_name}} · {{coach_name}} · {{session_date}}'}</small>
                        <div style={{padding:16,border:'1px solid #ddd',borderRadius:12,overflowWrap:'anywhere'}}><strong>{businessProfile.name || 'Coach'}</strong><h4>{templateDraft.subject.replaceAll('{{coach_name}}',businessProfile.name).replaceAll('{{client_name}}','Alex')}</h4><p style={{whiteSpace:'pre-wrap'}}>{templateDraft.body.replaceAll('{{coach_name}}',businessProfile.name).replaceAll('{{client_name}}','Alex').replaceAll('{{session_date}}',language==='es'?'Lunes, 10:00':'Monday, 10:00')}</p></div>
                        <button className="primary-button" disabled={saving||!templateDraft.subject.trim()||!templateDraft.body.trim()} onClick={()=>void saveAutomationTemplate()}>{language==='es'?'Guardar plantilla':'Save template'}</button>
                      </section>}
                      {mode==='account' && <section className="panel"><h3>{language==='es'?'Almacenamiento privado':'Private storage'}</h3><button type="button" className="primary-button" disabled={storageTestBusy} onClick={async()=>{setStorageTestBusy(true);setStorageTestNotice('');try{const ok=await testCoachPrivateStorage();setStorageTestNotice(ok==='completed'?(language==='es'?'Almacenamiento privado disponible.':'Private storage is available.'):ok==='pending'?(language==='es'?'Comprobación pendiente. Inténtalo de nuevo en unos minutos.':'Check pending. Try again in a few minutes.'):(language==='es'?'Conexión no verificada.':'Connection not verified.'));}catch(cause){setStorageTestNotice((language==='es'?'No se pudo verificar la conexión.':'Could not verify the connection.'));}finally{setStorageTestBusy(false);}}}>{storageTestBusy?(language==='es'?'Comprobando…':'Testing…'):(language==='es'?'Probar conexión privada':'Test private storage connection')}</button>{storageTestNotice&&<p role="status">{storageTestNotice}</p>}</section>}
                      {emailConnectionNotice && <p role="status">{emailConnectionNotice}</p>}
                      {emailQueueNotice && <p role="status">{emailQueueNotice}</p>}
                      {emailQueueLoading ? <div className="empty-large">{language === 'es' ? 'Cargando borradores…' : 'Loading drafts…'}</div> : emailQueue.length ? emailQueue.map(item => {
                        const locked = Boolean(item.locked_at) || item.status === 'sending';
                        const approved = Boolean(item.approved_at);
                        const busy = emailQueueBusy === item.id;
                        return <div className="record-row email-draft-row" key={item.id}>
                          <div className="record-icon peach"><Mail size={20} /></div>
                          <div className="record-main" style={{ flex: 1, minWidth: 0 }}>
                            <strong>{item.event_type.replaceAll('_', ' ')} · {item.status.replaceAll('_', ' ')}</strong>
                            <small>{prettyDate(item.scheduled_at.slice(0, 10), language)} · {approved ? (language === 'es' ? 'Aprobado' : 'Approved') : (language === 'es' ? 'Requiere aprobación' : 'Needs approval')}</small>
                            <div className="field"><label>{language === 'es' ? 'Para' : 'To'}</label><input type="email" value={item.recipient} disabled={locked} onChange={event => updateEmailQueueItem(item.id, { recipient: event.target.value })} /></div>
                            <div className="field"><label>{language === 'es' ? 'Asunto' : 'Subject'}</label><input value={item.subject} disabled={locked} onChange={event => updateEmailQueueItem(item.id, { subject: event.target.value })} /></div>
                            <div className="field"><label>{language === 'es' ? 'Mensaje' : 'Message'}</label><textarea rows={3} value={item.body} disabled={locked} onChange={event => updateEmailQueueItem(item.id, { body: event.target.value })} /></div>
                            {item.last_error && <small role="alert">{item.last_error}</small>}
                            {locked && <small>{language === 'es' ? 'El worker ya está procesando este mensaje.' : 'The worker is already processing this message.'}</small>}
                          </div>
                          <div className="row-actions membership-actions" style={{ alignSelf: 'flex-start', flexWrap: 'wrap' }}>
                            <button onClick={() => void saveEmailQueueItem(item)} disabled={locked || busy}>{language === 'es' ? 'Guardar' : 'Save draft'}</button>
                            <button onClick={() => void approveEmailQueueItem(item)} disabled={locked || busy || approved || (neonLoginEnabled ? item.approval_available !== true : !emailConnection.connected)} title={neonLoginEnabled && item.approval_available !== true ? (language==='es'?'El envío directo todavía no está habilitado para este borrador.':'Direct delivery is not enabled for this draft yet.') : undefined}>{approved ? (language === 'es' ? 'Aprobado' : 'Approved') : (language === 'es' ? 'Aprobar y programar' : 'Approve & queue')}</button>
                            <button onClick={() => void cancelEmailQueueItem(item)} disabled={locked || busy}>{language === 'es' ? 'Cancelar' : 'Cancel'}</button>
                          </div>
                        </div>;
                      }) : <div className="empty-large">{language === 'es' ? 'No hay borradores automáticos pendientes.' : 'No automatic drafts are waiting for review.'}</div>}
                    </section>
                  )}
                  {mode === 'account' && emailConnection.connected && (
                    <section className="panel list-panel">
                      <div className="list-toolbar"><div><span className="eyebrow">CONNECTED MAILBOX</span><h2>{language === 'es' ? 'Bandeja de entrada' : 'Inbox'}</h2></div><button onClick={() => void loadCoachEmailQueue()}>{language === 'es' ? 'Actualizar' : 'Refresh'}</button></div>
                      {emailInbox.length ? emailInbox.map(message => <div className="record-row" key={message.id}>
                        <div className="record-icon peach"><Mail size={20} /></div>
                        <div className="record-main"><strong>{message.subject || (language === 'es' ? 'Sin asunto' : 'No subject')}</strong><span>{message.from?.[0]?.email || 'Unknown sender'}</span><small>{message.snippet || ''}</small></div>
                        <div className="row-actions"><button onClick={() => startEmailReply(message)}>{language === 'es' ? 'Responder' : 'Reply'}</button></div>
                      </div>) : <div className="empty-large">{language === 'es' ? 'No hay mensajes en la bandeja.' : 'No messages in this inbox yet.'}</div>}
                      {emailReply && <form className="panel" onSubmit={event => { event.preventDefault(); void sendEmailReply(); }} style={{ marginTop: 14 }}>
                        <div className="field"><label>{language === 'es' ? 'Para' : 'To'}</label><input type="email" value={emailReply.to} onChange={event => setEmailReply(current => current ? { ...current, to: event.target.value } : current)} required /></div>
                        <div className="field"><label>{language === 'es' ? 'Asunto' : 'Subject'}</label><input value={emailReply.subject} onChange={event => setEmailReply(current => current ? { ...current, subject: event.target.value } : current)} required /></div>
                        <div className="field"><label>{language === 'es' ? 'Mensaje' : 'Message'}</label><textarea rows={4} value={emailReply.body} onChange={event => setEmailReply(current => current ? { ...current, body: event.target.value } : current)} required /></div>
                        <div className="field">
                          <label>{language==='es'?'Guardar foto en almacenamiento privado':'Store photo in private storage'}<input type="file" accept="image/png,image/jpeg,image/webp" disabled={mode!=='account'||emailStorageBusy} onChange={event=>{const file=event.target.files?.[0];event.target.value='';if(file)void storeEmailFile(file,'photo');}}/></label>
                          <label>{language==='es'?'Guardar documento PDF en almacenamiento privado':'Store PDF in private storage'}<input type="file" accept="application/pdf" disabled={mode!=='account'||emailStorageBusy} onChange={event=>{const file=event.target.files?.[0];event.target.value='';if(file)void storeEmailFile(file,'document');}}/></label>
                          <small>{language==='es'?(import.meta.env.VITE_SLG_R2_MEDIA_ENABLED==='true'?'Máximo 100 MiB.':'Máximo 2.9 MB.')+' Para enviar archivos adjuntos, utiliza el envío desde Rutinas.':(import.meta.env.VITE_SLG_R2_MEDIA_ENABLED==='true'?'Maximum 100 MiB.':'Maximum 2.9 MB.')+' To send attachments, use the email option in Workouts.'}</small>
                          {emailStorageBusy&&<p role="status">{language==='es'?'Guardando…':'Storing…'}</p>}
                          {emailStoredFiles.map(file=><div key={file.request_id}><span>{file.name} · {file.status}</span><button type="button" className="secondary-button" onClick={async()=>{try{const receipt=await getCoachWorkoutMediaStatus(file.request_id);setEmailStoredFiles(items=>items.map(item=>item.request_id===file.request_id?{...item,status:receipt.status}:item));}catch{setEmailVideoError(language==='es'?'No se pudo consultar el estado.':'Could not refresh status.');}}}>{language==='es'?'Actualizar':'Refresh'}</button>{import.meta.env.VITE_SLG_R2_MEDIA_ENABLED==='true' && (file.status)==='completed' && <button type="button" className="secondary-button" onClick={async()=>{try{await downloadCoachPrivateMedia(file.request_id,file.name);}catch{setEmailVideoError(language==='es'?'No se pudo descargar el archivo.':'Could not download file.');}}}>{language==='es'?'Descargar':'Download'}</button>}</div>)}
                        </div>
                        <div className="field"><label htmlFor="coach-email-youtube">{language === 'es' ? 'Añadir video de YouTube' : 'Add YouTube video'}</label><input id="coach-email-youtube" type="url" placeholder="https://www.youtube.com/watch?v=..." value={emailVideoUrl} onChange={event => {setEmailVideoUrl(event.target.value);setEmailVideoError('');}}/><button type="button" className="secondary-button" onClick={() => {const id=youtubeVideoId(emailVideoUrl);if(!id){setEmailVideoError(language==='es'?'Introduce un enlace válido de YouTube.':'Enter a valid YouTube link.');return;}const url='https://www.youtube.com/watch?v='+id;setEmailReply(current=>current?{...current,body:current.body.includes(url)?current.body:current.body+'\n\n'+url}:current);setEmailVideoUrl('');setEmailVideoError('');}}>{language==='es'?'Insertar video':'Insert video'}</button>{emailVideoError&&<small role="alert">{emailVideoError}</small>}</div>
                        {[...new Set((emailReply.body.match(/https:\/\/[^\s<>"']+/g)??[]).map(youtubeVideoId).filter((id): id is string=>Boolean(id)))].slice(0,5).map(id=><div key={id} className="field"><small>{language==='es'?'Vista previa del video':'Video preview'}</small><a href={'https://www.youtube.com/watch?v='+id} target="_blank" rel="noopener noreferrer"><img src={'https://i.ytimg.com/vi/'+id+'/hqdefault.jpg'} alt={language==='es'?'Ver video en YouTube':'Watch on YouTube'} style={{width:'100%',maxWidth:360,borderRadius:12}}/></a><a href={'https://www.youtube.com/watch?v='+id} target="_blank" rel="noopener noreferrer">{'https://www.youtube.com/watch?v='+id}</a></div>)}
                        <div className="row-actions"><button type="button" onClick={() => setEmailReply(null)}>{language === 'es' ? 'Cerrar' : 'Cancel'}</button><button type="submit" disabled={emailConnectionBusy || !emailReply.body.trim()}>{language === 'es' ? 'Enviar respuesta' : 'Send reply'}</button></div>
                      </form>}
                    </section>
                  )}
                  <section className="panel list-panel"><div className="list-toolbar"><div><span className="eyebrow">REMINDER LIST</span><h2>Planned messages</h2></div><span className="helper">{`${pendingReminders.filter(item => item.due <= today()).length} due today or earlier`}</span></div>
                    {sortedReminders.length ? sortedReminders.map(item => {
                      const client = workspace.clients.find(row => row.id === item.clientId);
                      return <div className="record-row" key={item.id}><div className="record-icon peach"><Bell size={20} /></div><div className="record-main"><strong>{item.subject} · {client?.name ?? 'Client'}</strong><span>{item.message}</span><small>{prettyDate(item.due, language)} · {item.status === 'Done' ? 'Completed manually' : item.due <= today() ? 'Ready to send' : 'Upcoming'}</small></div><div className="row-actions membership-actions">{item.status === 'Pending' && <><button onClick={() => client && compose(client, item.message, item.subject)}><Mail size={15} /> Open email draft</button><button onClick={() => client && compose(client, item.message, item.subject, 'sms')}><Send size={15} /> Open SMS draft</button><button onClick={() => void completeReminder(item)}>Mark done</button></>}<button onClick={() => openModal('reminder', item)}>Edit</button><button onClick={() => void remove('reminder', item.id)} aria-label="Delete reminder"><Trash2 size={17} /></button></div></div>;
                    }) : <div className="empty-large">No reminders yet. Plan a personal follow-up for a client.</div>}
                  </section>
                  <p className="section-note">Mark a reminder done only after you have sent the message yourself.</p>
                  <section className="panel list-panel"><div className="list-toolbar"><div><span className="eyebrow">COMPOSE NOW</span><h2>Quick message</h2></div></div><div className="message-client-list">{workspace.clients.map(client => <div key={client.id}><strong>{client.name}</strong><div className="row-actions"><button onClick={() => compose(client, `Hi ${client.name.split(' ')[0]}! Just checking in. How are you feeling this week?`, 'Checking in')}><Mail size={15} /> Open email draft</button><button onClick={() => compose(client, `Hi ${client.name.split(' ')[0]}! Just checking in. How are you feeling this week?`, '', 'sms')}><MessageCircle size={15} /> Open SMS draft</button></div></div>)}</div></section>
                </>
              )}

              {section === 'Check-ins' && (
                <section className="panel list-panel">
                  <div className="list-toolbar">
                    <div>
                      <span className="eyebrow">A PERSONAL TOUCH</span>
                      <h2>Weekly check-ins</h2>
                    </div>
                    <span className="helper">
                      Private notes for your own records
                    </span>
                  </div>
                  {sortedCheckins.length ? (
                    sortedCheckins.map(item => (
                      <div className="record-row checkin-row" key={item.id}>
                        <div className="record-icon blue">
                          <Heart size={20} />
                        </div>
                        <div className="record-main">
                          <strong>
                            {clientName(item.clientId)}{' '}
                            <span className="energy">{item.energy}</span>
                          </strong>
                          <span>{item.note || 'No note added'}</span>
                        </div>
                        <span className="record-date">
                          {prettyDate(item.date, language)}
                        </span>
                        <div className="row-actions">
                          <button onClick={() => openModal('checkin', item)}>
                            Edit
                          </button>
                          <button
                            onClick={() => void remove('checkin', item.id)}
                            aria-label="Delete check-in"
                          >
                            <Trash2 size={17} />
                          </button>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="empty-large">
                      No check-ins recorded yet. Keep a short note after your
                      next conversation.
                    </div>
                  )}
                </section>
              )}

              {section === 'Settings' && (
                <div className="settings-grid">{mode === 'account' && <section className="panel settings-panel"><h2>{language === 'es' ? 'Perfil comercial' : 'Business profile'}</h2>{businessLoaded ? (<form onSubmit={saveBusiness} style={{display:'grid',gap:12}}>
  <label>{language === 'es' ? 'Tu nombre (coach)' : 'Your name (coach)'}<input required maxLength={120} value={businessProfile.coachName} onChange={e=>setBusinessProfile(p=>({...p,coachName:e.target.value}))}/></label>
  <label>{language === 'es' ? 'Nombre del negocio (opcional)' : 'Business name (optional)'}<input maxLength={120} placeholder={language === 'es' ? 'Tu entrenadora' : 'Your Coach'} value={businessProfile.name} onChange={e=>setBusinessProfile(p=>({...p,name:e.target.value}))}/></label>
  <label>{language === 'es' ? 'Color de marca' : 'Brand color'}<input type="color" value={businessProfile.brandColor} onChange={e=>setBusinessProfile(p=>({...p,brandColor:e.target.value}))}/></label>
  <label>{language === 'es' ? 'Firma de correo' : 'Email signature'}<textarea maxLength={1000} value={businessProfile.signature} onChange={e=>setBusinessProfile(p=>({...p,signature:e.target.value}))}/></label>
  <p>{language === 'es' ? 'Vista previa del remitente: ' : 'Sender preview: '}<strong>{businessProfile.name.trim() || (language === 'es' ? 'Tu entrenadora' : 'Your Coach')}</strong></p>
  <label>{language === 'es' ? 'Teléfono' : 'Phone number'}<input required type="tel" maxLength={40} value={businessProfile.phone} onChange={e=>setBusinessProfile(p=>({...p,phone:e.target.value}))}/></label>
  <label>{language === 'es' ? 'Correo de respuesta (cuenta verificada)' : 'Reply-to email (verified account)'}<input readOnly value={account?.email || ''}/></label>
  <button className="primary-button" disabled={businessBusy} type="submit">{language === 'es' ? 'Guardar' : 'Save'}</button>
  {businessNotice && <p role="status">{businessNotice}</p>}
</form>) : <p role="status">{businessNotice || 'Loading…'}</p>}</section>}
                  {false && isOwner && <section className="panel settings-panel" style={{ gridColumn: '1 / -1' }}>
                    <span className="eyebrow">OWNER · ADMIN ACCESS</span>
                    <h2>{language === 'es' ? 'Controla quién puede entrar' : 'Control who can join'}</h2>
                    <p>{language === 'es' ? 'Solo las personas que autorices aquí podrán acceder a su espacio. Crear una cuenta no da acceso automáticamente.' : 'Only people you approve here can access a workspace. Creating an account does not grant access.'}</p>
                    <form onSubmit={async event => {
                      event.preventDefault();
                      try {
                        await ownerAccess.invite(inviteEmail);
                        setInvites(await ownerAccess.listInvites());
                        setInviteEmail('');
                        setInviteNotice(language === 'es' ? 'Correo autorizado. La persona ya puede registrarse y confirmar su correo.' : 'Email approved. This person can now register and verify their email.');
                      } catch (cause) { setInviteNotice(cause instanceof Error ? cause.message : 'Could not approve email'); }
                    }} style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                      <input type="email" required value={inviteEmail} onChange={event => setInviteEmail(event.target.value)} placeholder="coach@example.com" aria-label="Email to approve" style={{ flex: 1, minWidth: 170, padding: 12 }} />
                      <button className="primary-button" type="submit">{language === 'es' ? 'Autorizar correo' : 'Approve email'}</button>
                    </form>
                    {inviteNotice && <p role="status">{inviteNotice}</p>}
                    {invites.map(item => <div key={item.email} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', marginTop: 12 }}>
                      <span>{item.email}</span>
                      <button type="button" onClick={async () => { try { await ownerAccess.revoke(item.email); setInvites(await ownerAccess.listInvites()); setInviteNotice(language === 'es' ? 'Acceso revocado' : 'Access revoked'); } catch (cause) { setInviteNotice(cause instanceof Error ? cause.message : 'Could not revoke access'); } }}>{language === 'es' ? 'Revocar' : 'Revoke'}</button>
                    </div>)}
                  </section>}
                  <section className="panel settings-panel">
                    <span className="eyebrow">{language === 'es' ? 'IDIOMA' : 'LANGUAGE'}</span>
                    <h2>{language === 'es' ? 'Elige cómo quieres ver la app' : 'Choose your language'}</h2>
                    <p>{language === 'es' ? 'Puedes cambiarlo cuando quieras. Tu preferencia se guarda en este dispositivo.' : 'Switch whenever you like. Your choice is saved on this device.'}</p>
                    <div className="language-switch" role="group" aria-label="Language / Idioma">
                      <button className={language === 'en' ? 'selected' : ''} aria-pressed={language === 'en'} onClick={() => setLanguage('en')}>English</button>
                      <button className={language === 'es' ? 'selected' : ''} aria-pressed={language === 'es'} onClick={() => setLanguage('es')}>Español</button>
                    </div>
                  </section>
                  <section className="panel settings-panel">
                    <span className="eyebrow">{language === 'es' ? 'AYUDA' : 'HELP'}</span>
                    <h2>{language === 'es' ? 'Pon la app en tu pantalla' : 'Add the app to your screen'}</h2>
                    <p>{language === 'es' ? 'Abre este mismo enlace en el dispositivo donde la quieres usar.' : 'Open this same link on the device where you want to use it.'}</p>
                    <div className="install-steps">
                      <div><strong>iPhone / iPad · Safari</strong><span>{language === 'es' ? 'Toca Compartir → Añadir a pantalla de inicio → Añadir.' : 'Tap Share → Add to Home Screen → Add.'}</span></div>
                      <div><strong>Android · Chrome</strong><span>{language === 'es' ? 'Toca el menú de tres puntos → Añadir a pantalla principal o Instalar app.' : 'Tap the three-dot menu → Add to Home screen or Install app.'}</span></div>
                      <div><strong>{language === 'es' ? 'Computadora · Chrome' : 'Computer · Chrome'}</strong><span>{language === 'es' ? 'Abre el menú de tres puntos → Transmitir, guardar y compartir → Instalar página como app.' : 'Open the three-dot menu → Cast, save, and share → Install page as app.'}</span></div>
                    </div>
                    <p className="settings-hint">{language === 'es' ? 'Tus registros privados se guardan en tu cuenta.' : 'Your private records are saved to your account.'}</p>
                  </section>
                  <section className="panel settings-panel">
                    <span className="eyebrow">{language === 'es' ? 'ACCESO A TU CUENTA' : 'YOUR ACCOUNT'}</span>
                    <h2>{language === 'es' ? 'Tu sesión se mantiene iniciada' : 'Stay signed in on this device'}</h2>
                    <p>{language === 'es' ? 'Coach Desk recordará tu acceso en este dispositivo mientras la sesión esté vigente. Si cierras sesión, borras los datos del navegador o cambias de navegador, tendrás que entrar otra vez.' : "Coach Desk remembers your login on this device while your session remains valid. Signing out, clearing browser data or switching browsers requires another sign-in."}</p>
                    <span className="account-identity">{account.email}</span>
                    <button className="secondary-button signout-button" type="button" onClick={async () => {
                      if (await confirmEmailAction(language==='es'?'Puedes volver a iniciar sesión cuando quieras.':'You can sign in again at any time.',language==='es'?'Cerrar sesión':'Sign out',language==='es'?'Salir':'Sign out')) {
                        void signOut();
                      }
                    }}><LogOut size={17}/>{language === 'es' ? 'Cerrar sesión' : 'Sign out'}</button>
                  </section>
                  <section className="panel settings-panel">
                    <span className="eyebrow">{language === 'es' ? 'LEGALES' : 'LEGAL'}</span>
                    <h2>{language === 'es' ? 'Tus datos y condiciones' : 'Your data and terms'}</h2>
                    <p>{language === 'es' ? 'Consulta cómo funciona este servicio y qué información guarda.' : 'Read how the service works and what information it keeps.'}</p>
                    <div className="legal-links"><a href="terms.html" target="_blank" rel="noopener noreferrer">{language === 'es' ? 'Términos y condiciones' : 'Terms & conditions'} <ExternalLink size={15} /></a><a href="privacy.html" target="_blank" rel="noopener noreferrer">{language === 'es' ? 'Política de privacidad' : 'Privacy policy'} <ExternalLink size={15} /></a></div>
                    <p className="settings-hint">{language === 'es' ? '¿Necesitas ayuda? Escríbenos a hello@thelaunchera.com.' : 'Need help? Email hello@thelaunchera.com.'}</p>
                  </section>
                </div>
              )}

              <footer className="content-footer">
                <span>© 2026 SELF LOVE GYM · THE LAUNCH ERA</span>
                <span>
                  <a href="terms.html" target="_blank" rel="noopener noreferrer">{language === 'es' ? 'TÉRMINOS' : 'TERMS'}</a>
                  {' · '}
                  <a href="privacy.html" target="_blank" rel="noopener noreferrer">{language === 'es' ? 'PRIVACIDAD' : 'PRIVACY'}</a>
                  {' · '}
                  <a href="mailto:hello@thelaunchera.com">{language === 'es' ? 'AYUDA' : 'SUPPORT'}</a>
                  {saving ? ' · SAVING…' : ''}
                </span>
              </footer>
            </div>
          </>
        )}
      </main>

      {createPortal(<>
      {moreOpen && <div className="more-menu" role="menu" aria-label={language === 'es' ? 'Otras secciones' : 'More sections'}>{nav.filter(item => ['Sessions', 'Workouts', 'Video Calls', 'Memberships', 'Messages', 'Check-ins', 'Settings'].includes(item.name)).map(({ name, Icon }) => <button key={name} role="menuitem" onClick={() => navigate(name)}><Icon size={18} />{language === 'es' ? ({ Sessions: 'Sesiones', Workouts: 'Rutinas', 'Video Calls': 'Videollamadas', Memberships: 'Membresías', Messages: 'Mensajes', 'Check-ins': 'Seguimientos', Settings: 'Ajustes' } as Record<string, string>)[name] : name}</button>)}</div>}
      <nav className="bottom-nav" aria-label="Mobile navigation">
        {nav.filter(item => ['Overview', 'Clients', 'Calendar', 'Payments'].includes(item.name)).map(({ name, Icon }) => (
          <button
            key={name}
            className={section === name ? 'active' : ''}
            onClick={() => navigate(name)}
          >
            <Icon size={20} />
            <span>{name}</span>
          </button>
        ))}
        <button className={moreOpen || ['Sessions', 'Workouts', 'Video Calls', 'Memberships', 'Messages', 'Check-ins', 'Settings'].includes(section) ? 'active' : ''} onClick={() => setMoreOpen(value => !value)} aria-expanded={moreOpen} aria-label={language === 'es' ? 'Más secciones' : 'More sections'}><MoreHorizontal size={20} /><span>{language === 'es' ? 'Más' : 'More'}</span></button>
      </nav>
      </>, document.body)}

      {workoutToast && !emailConfirmation && !modal && !businessPrompt && createPortal(<div className="slg-compact-toast" role="status" aria-live="polite"><span>{workoutToast}</span><button type="button" aria-label={language==="es"?"Cerrar aviso":"Dismiss notice"} onClick={()=>setWorkoutToast("")}><X size={14}/></button></div>,document.body)}
      {emailConfirmation && createPortal(
        <div className="slg-confirm-backdrop" onMouseDown={event => {if(event.target===event.currentTarget) closeEmailConfirmation(false);}}>
          <div className="slg-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="email-confirm-title" aria-describedby="email-confirm-message" onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();closeEmailConfirmation(false);} if(event.key==='Tab'){const buttons=event.currentTarget.querySelectorAll('button');if(buttons.length===2){event.preventDefault();(document.activeElement===buttons[0]?buttons[1]:buttons[0]).focus();}}}}>
            <h2 id="email-confirm-title">{emailConfirmation.title || (language==="es"?"Confirmar cambios":"Confirm changes")}</h2>
            <p id="email-confirm-message">{emailConfirmation.message}</p>
            <div className="slg-confirm-actions">
              <button autoFocus type="button" onClick={()=>closeEmailConfirmation(false)}>{language==="es"?"Cancelar":"Cancel"}</button>
              <button type="button" className={emailConfirmation.destructive?"is-destructive":"is-primary"} onClick={()=>closeEmailConfirmation(true)}>{emailConfirmation.action || (language==="es"?"Confirmar":"Confirm")}</button>
            </div>
          </div>
        </div>,document.body
      )}
      {businessPrompt && businessLoaded && mode === 'account' && !modal && (
        <div className="modal-backdrop" style={{zIndex:1000}}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="Business profile" style={{maxHeight:'85dvh',overflowY:'auto',padding:24}}>
            <h2>{language === 'es' ? 'Personaliza tu negocio' : 'Make it yours!'}</h2>
            <form onSubmit={saveBusiness} style={{display:'grid',gap:12}}>
  <label>{language === 'es' ? 'Tu nombre (coach)' : 'Your name (coach)'}<input required maxLength={120} value={businessProfile.coachName} onChange={e=>setBusinessProfile(p=>({...p,coachName:e.target.value}))}/></label>
  <label>{language === 'es' ? 'Nombre del negocio (opcional)' : 'Business name (optional)'}<input maxLength={120} placeholder={language === 'es' ? 'Tu entrenadora' : 'Your Coach'} value={businessProfile.name} onChange={e=>setBusinessProfile(p=>({...p,name:e.target.value}))}/></label>
  <label>{language === 'es' ? 'Color de marca' : 'Brand color'}<input type="color" value={businessProfile.brandColor} onChange={e=>setBusinessProfile(p=>({...p,brandColor:e.target.value}))}/></label>
  <label>{language === 'es' ? 'Firma de correo' : 'Email signature'}<textarea maxLength={1000} value={businessProfile.signature} onChange={e=>setBusinessProfile(p=>({...p,signature:e.target.value}))}/></label>
  <p>{language === 'es' ? 'Vista previa del remitente: ' : 'Sender preview: '}<strong>{businessProfile.name.trim() || (language === 'es' ? 'Tu entrenadora' : 'Your Coach')}</strong></p>
  <label>{language === 'es' ? 'Teléfono' : 'Phone number'}<input required type="tel" maxLength={40} value={businessProfile.phone} onChange={e=>setBusinessProfile(p=>({...p,phone:e.target.value}))}/></label>
  <label>{language === 'es' ? 'Correo de respuesta (cuenta verificada)' : 'Reply-to email (verified account)'}<input readOnly value={account?.email || ''}/></label>
  <button className="primary-button" disabled={businessBusy} type="submit">{language === 'es' ? 'Guardar' : 'Save'}</button>
  {businessNotice && <p role="status">{businessNotice}</p>}
</form>
            <button className="secondary-button" type="button" onClick={()=>setBusinessPrompt(false)}>{language === 'es' ? 'Más tarde' : 'Later'}</button>
          </div>
        </div>
      )}
      {modal && (
        <div
          className="modal-backdrop"
          onMouseDown={event => {
            if (event.target === event.currentTarget) setModal(null);
          }}
        >
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label={`${form.id ? 'Edit' : 'Add'} ${modal}`}
          >
            <div className="modal-heading">
              <div>
                <span className="eyebrow">COACH DESK</span>
                <h2>
                  {form.id ? 'Edit' : 'Add'}{' '}
                  {modal === 'checkin' ? 'check-in' : modal}
                </h2>
              </div>
              <button
                className="icon-button"
                onClick={() => setModal(null)}
                aria-label="Close"
              >
                <X size={20} />
              </button>
            </div>
            <form onSubmit={event => void submitForm(event)}>
              {modal === 'client' ? (
                <>
                  <label>
                    Client name
                    <input
                      maxLength={80}
                      value={form.name}
                      onChange={event =>
                        setForm({ ...form, name: event.target.value })
                      }
                      placeholder="e.g. Maya Brooks"
                    />
                  </label>
                  <label>
                    Focus / goal
                    <input
                      maxLength={100}
                      value={form.focus}
                      onChange={event =>
                        setForm({ ...form, focus: event.target.value })
                      }
                      placeholder="e.g. Build strength"
                    />
                  </label>
                  <div className="form-grid">
                    <label>
                      Joined
                      <input
                        type="date"
                        value={form.joined}
                        onChange={event =>
                          setForm({ ...form, joined: event.target.value })
                        }
                        required
                      />
                    </label>
                    <label>
                      Status
                      <select
                        value={form.status}
                        onChange={event =>
                          setForm({ ...form, status: event.target.value })
                        }
                      >
                        <option>Active</option>
                        <option>Paused</option>
                      </select>
                    </label>
                  </div>
                  <div className="form-grid"><label>Email for messages<input type="email" maxLength={120} value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} placeholder="client@example.com" /></label><label>Mobile phone<input type="tel" maxLength={40} value={form.phone} onChange={event => setForm({ ...form, phone: event.target.value })} placeholder="+1 555 000 0000" /></label></div>
                  <label>
                    Check-in day
                    <select
                      value={form.checkInDay}
                      onChange={event =>
                        setForm({ ...form, checkInDay: event.target.value })
                      }
                    >
                      {[
                        'Monday',
                        'Tuesday',
                        'Wednesday',
                        'Thursday',
                        'Friday',
                        'Saturday',
                        'Sunday',
                      ].map(day => (
                        <option key={day}>{day}</option>
                      ))}
                    </select>
                  </label>
                </>
              ) : (
                <>
                  <label>
                    Client
                    <select
                      value={form.clientId}
                      onChange={event =>
                        setForm({ ...form, clientId: event.target.value })
                      }
                      required
                    >
                      {workspace.clients.map(item => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {modal === 'session' && (
                    <>
                      <div className="form-grid">
                        <label>
                          Date
                          <input
                            type="date"
                            value={form.date}
                            onChange={event =>
                              setForm({ ...form, date: event.target.value })
                            }
                            required
                          />
                        </label>
                        <label>
                          {language === 'es' ? 'Hora de inicio' : 'Start time'}
                          <input
                            type="time"
                            step="900"
                            ref={sessionStartTimeRef}
                            defaultValue={form.startTime || ''}
                            required={!form.id}
                          />
                        </label>
                        <label>
                          Minutes
                          <input
                            type="number"
                            min="1"
                            max="600"
                            value={form.minutes}
                            onChange={event =>
                              setForm({ ...form, minutes: event.target.value })
                            }
                            required
                          />
                        </label>
                      </div>
                      <label>
                        Type
                        <select
                          value={form.type}
                          onChange={event =>
                            setForm({ ...form, type: event.target.value })
                          }
                        >
                          <option>Strength</option>
                          <option>Pilates</option>
                          <option>Mobility</option>
                          <option>Cardio</option>
                          <option>Other</option>
                        </select>
                      </label>
                      <label>{language==='es'?'Asistencia':'Attendance'}<select value={form.attendance||'Pending'} onChange={event=>setForm({...form,attendance:event.target.value})}><option value="Pending">{language==='es'?'Pendiente':'Pending'}</option><option value="Attended">{language==='es'?'Asistió':'Attended'}</option><option value="No show">{language==='es'?'No asistió':'No show'}</option><option value="Cancelled">{language==='es'?'Cancelada':'Cancelled'}</option></select></label>
                      <label>
                        Private note
                        <textarea
                          maxLength={240}
                          value={form.note}
                          onChange={event =>
                            setForm({ ...form, note: event.target.value })
                          }
                          placeholder="Optional note"
                        />
                      </label>
                    </>
                  )}
                  {modal === 'payment' && (
                    <>
                      <div className="form-grid">
                        <label>
                          Amount (USD)
                          <input
                            type="number"
                            min="0"
                            max="100000"
                            step="0.01"
                            value={form.amount}
                            onChange={event =>
                              setForm({ ...form, amount: event.target.value })
                            }
                            required
                          />
                        </label>
                        <label>
                          Due date
                          <input
                            type="date"
                            value={form.due}
                            onChange={event =>
                              setForm({ ...form, due: event.target.value })
                            }
                            required
                          />
                        </label>
                      </div>
                      <label>
                        Status
                        <select
                          value={form.status}
                          onChange={event =>
                            setForm({ ...form, status: event.target.value })
                          }
                        >
                          <option>Due</option>
                          <option>Paid</option>
                        </select>
                      </label>
                      {form.status === 'Paid' && <><div className="form-grid"><label>Paid with<select value={form.method} onChange={event => setForm({ ...form, method: event.target.value })}><option value="">Select method</option><option>Cash</option><option>Check</option>{form.method === 'Stripe' && <option disabled>Stripe</option>}<option>Transfer</option><option>Other</option></select></label><label>Date received<input type="date" value={form.paidAt || today()} onChange={event => setForm({ ...form, paidAt: event.target.value })} /></label></div>{form.method === 'Check' && <label>Check number (optional)<input maxLength={40} value={form.checkNumber} onChange={event => setForm({ ...form, checkNumber: event.target.value })} placeholder="e.g. 1042" /></label>}</>}
                      <p className="form-hint">
                        Manual record only. No charge is made here.
                      </p>
                    </>
                  )}
                  {modal === 'membership' && <><label>Membership name<input maxLength={80} value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} placeholder="e.g. Strong Start" required /></label><div className="form-grid"><label>Price (USD)<input type="number" step="0.01" min="0.01" max="100000" value={form.amount} onChange={event => setForm({ ...form, amount: event.target.value })} required /></label><label>Frequency<select value={form.interval} onChange={event => setForm({ ...form, interval: event.target.value })}><option>Monthly</option><option>Weekly</option></select></label></div><div className="form-grid"><label>Next review date<input type="date" value={form.nextDue} onChange={event => setForm({ ...form, nextDue: event.target.value })} required /></label><label>Status<select value={form.status} onChange={event => setForm({ ...form, status: event.target.value })}><option>Active</option><option>Paused</option></select></label></div><label>Stripe Payment Link<input type="url" maxLength={500} value={form.paymentLink} onChange={event => setForm({ ...form, paymentLink: event.target.value })} placeholder="https://buy.stripe.com/..." /></label><p className="form-hint">{language === 'es' ? 'Pega un Payment Link recurrente de tu propia cuenta de Stripe. Selecciona la misma frecuencia (semanal o mensual). Stripe procesa los pagos y las transferencias. Coach Desk no verifica la titularidad del enlace, la frecuencia ni los pagos.' : 'Paste a recurring Payment Link from your own Stripe account. Select the matching frequency (weekly or monthly). Stripe processes payments and payouts. Coach Desk does not verify link ownership, billing frequency or payments.'}</p></>}
                  {modal === 'reminder' && <><label>Subject<input maxLength={100} value={form.subject} onChange={event => setForm({ ...form, subject: event.target.value })} placeholder="e.g. Session tomorrow" required /></label><label>Message<textarea maxLength={1000} value={form.message} onChange={event => setForm({ ...form, message: event.target.value })} placeholder="Write a personal note..." required /></label><label>Remind me on<input type="date" value={form.due} onChange={event => setForm({ ...form, due: event.target.value })} required /></label><label>Status<select value={form.status} onChange={event => setForm({ ...form, status: event.target.value })}><option>Pending</option><option>Done</option></select></label><p className="form-hint">Appears in your reminder list. You must open the email or text composer and send it yourself.</p></>}
                  {modal === 'checkin' && (
                    <>
                      <label>
                        Date
                        <input
                          type="date"
                          value={form.date}
                          onChange={event =>
                            setForm({ ...form, date: event.target.value })
                          }
                          required
                        />
                      </label>
                      <label>
                        How did it feel?
                        <select
                          value={form.energy}
                          onChange={event =>
                            setForm({ ...form, energy: event.target.value })
                          }
                        >
                          <option>Feeling good</option>
                          <option>Finding my rhythm</option>
                          <option>Need some support</option>
                          <option>Taking it easy</option>
                        </select>
                      </label>
                      <label>
                        Conversation note
                        <textarea
                          maxLength={240}
                          value={form.note}
                          onChange={event =>
                            setForm({ ...form, note: event.target.value })
                          }
                          placeholder="What should you remember for next time?"
                        />
                      </label>
                    </>
                  )}
                </>
              )}
              {formError && (
                <p className="form-error" role="alert">
                  {formError}
                </p>
              )}
              <div className="modal-actions">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setModal(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="primary-button"
                  disabled={saving}
                >
                  {saving ? 'Saving…' : 'Save changes'}{' '}
                  <ArrowRight size={17} />
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App(){ return <LegacyCoachApp/>; }

