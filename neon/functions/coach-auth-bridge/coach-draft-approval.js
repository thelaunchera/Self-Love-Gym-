// Owner-bound review approval. No provider calls or email delivery.
// The caller must derive the owner from the verified bridge session.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const email=/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const fail=(status,error)=>[status,{ok:false,error}];
export async function approveCoachNewClientDraft(sql,owner,data,{enabled=false}={}){
 if(enabled!==true)return fail(503,"draft_approval_unavailable");
 if(!uuid.test(owner??"")||!data||typeof data!=="object"||Array.isArray(data)||Object.keys(data).some(k=>!["id","recipient","subject","body","locale"].includes(k))||!uuid.test(data.id??"")||typeof data.recipient!=="string"||data.recipient.length>254||data.recipient!==data.recipient.trim().toLowerCase()||!email.test(data.recipient)||typeof data.subject!=="string"||!data.subject.trim()||data.subject.length>200||/[\r\n]/.test(data.subject)||typeof data.body!=="string"||!data.body.trim()||data.body.length>12000||!["en","es"].includes(data.locale))return fail(400,"invalid_draft_snapshot");
 // Compare the exact reviewed content in the same statement as the approval.
 // Do not approve edits not saved to the queue, ambiguous identities, historical
 // attempts, cancelled drafts, or drafts whose client or membership has changed.
 const rows=await sql`
 UPDATE public.coach_email_queue q
 SET status='pending',approved_at=now(),approved_by=q.coach_id,next_attempt_at=greatest(now(),q.scheduled_at),last_error=NULL,
 approved_design_snapshot=(SELECT settings FROM slg_private.coach_email_branding WHERE coach_id=q.coach_id AND template_key='default')
 WHERE q.coach_id=${owner}::uuid AND q.id=${data.id}::uuid
 AND q.event_type='new_client' AND q.status='needs_review'
 AND q.approved_at IS NULL AND q.approved_by IS NULL AND q.attempt_count=0
 AND q.locked_at IS NULL AND q.sent_at IS NULL AND q.provider_message_id IS NULL
 AND q.recipient=${data.recipient} AND q.subject=${data.subject} AND q.body=${data.body} AND q.locale=${data.locale}
 AND EXISTS (
  SELECT 1 FROM auth.users a
  JOIN slg_private.auth_identity_map m ON m.legacy_user_id=a.id AND m.mapping_status='verified'
  JOIN neon_auth."user" u ON u.id=m.neon_auth_user_id AND u."emailVerified"=true
   AND COALESCE(u.banned,false)=false AND lower(btrim(u.email))=lower(btrim(a.email))
  JOIN public.coach_email_preferences p ON p.coach_id=a.id AND p.new_client_followups=true
  JOIN public.coach_workspaces w ON w.user_id=a.id
  WHERE a.id=q.coach_id AND a.email_confirmed_at IS NOT NULL AND lower(btrim(a.email))<>q.recipient
  AND (SELECT count(*) FROM slg_private.auth_identity_map x WHERE x.legacy_user_id=a.id)=1
  AND (SELECT count(*) FROM slg_private.auth_identity_map x WHERE x.neon_auth_user_id=u.id)=1
  AND (SELECT count(*) FROM neon_auth."user" x WHERE lower(btrim(x.email))=lower(btrim(u.email)))=1
  AND EXISTS(SELECT 1 FROM public.coach_subscriptions s
   JOIN public.slg_billing_prices bp ON bp.stripe_price_id=s.price_id AND bp.status IN ('active','legacy')
   WHERE s.email=lower(btrim(a.email)) AND s.checkout_verified=true AND s.status IN ('active','trialing') AND s.current_period_end>now())
  AND (SELECT count(*) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(w.workspace->'clients')='array' THEN w.workspace->'clients' ELSE '[]'::jsonb END) c WHERE 'new_client:'||(c->>'id')=q.event_key)=1
  AND EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(w.workspace->'clients')='array' THEN w.workspace->'clients' ELSE '[]'::jsonb END) c
   WHERE 'new_client:'||(c->>'id')=q.event_key AND lower(btrim(c->>'email'))=q.recipient
   AND lower(btrim(COALESCE(c->>'status',''))) NOT IN ('paused','cancelled','canceled','inactive','archived'))
 )
 AND NOT EXISTS(SELECT 1 FROM public.coach_email_accounts a WHERE a.coach_id=q.coach_id AND lower(btrim(a.email))=q.recipient)
 AND NOT EXISTS(SELECT 1 FROM public.coach_email_log l WHERE l.coach_id=q.coach_id AND (l.event_key=q.event_key OR (lower(btrim(l.recipient))=q.recipient AND l.sent_at>=q.scheduled_at-interval '24 hours')))
 AND NOT EXISTS(SELECT 1 FROM slg_private.coach_email_deliveries l WHERE l.coach_id=q.coach_id AND lower(btrim(l.recipient))=q.recipient AND l.created_at>=q.scheduled_at-interval '24 hours' AND l.status IN ('pending','processing','sent','needs_review'))
 RETURNING q.id,q.status,q.approved_at
 `;
 if(rows.length!==1||rows[0].id!==data.id||rows[0].status!=="pending"||!rows[0].approved_at)return fail(409,"draft_changed_or_ineligible");
 return [200,{ok:true,id:rows[0].id,status:"pending",approved_at:rows[0].approved_at}];
}
