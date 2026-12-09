// Delivery persistence primitives. No scheduling or provider calls are enabled here.
export async function claimApprovedEmails(sql,limit=25){
 if(!Number.isInteger(limit)||limit<1||limit>25)throw Error('invalid_limit');
 // Expired locks are ambiguous: require review rather than blindly resending.
 await sql`update public.coach_email_queue set status='needs_review',locked_at=null,last_error='Expired delivery lock; reconcile provider before retry' where status='sending' and locked_at<now()-interval '15 minutes'`;
 return sql`with picked as (
 select q.id from public.coach_email_queue q
 where q.status in ('pending','failed') and q.approved_at is not null and q.approved_by=q.coach_id
 and q.next_attempt_at<=now() and q.attempt_count<3 and q.sent_at is null and q.provider_message_id is null
 and q.event_type in ('session_reminder','checkin_reminder')
 order by q.scheduled_at,q.created_at for update skip locked limit ${limit}
 ) update public.coach_email_queue q set status='sending',attempt_count=q.attempt_count+1,locked_at=now(),last_error=null
 from picked where q.id=picked.id returning q.id,q.coach_id,q.event_key,q.event_type,q.recipient,q.subject,q.body,q.locale,q.attempt_count,q.locked_at::text as lock_token`;
}
export async function recordAcceptedEmail(sql,item,providerId){
 if(typeof providerId!=='string'||!providerId||providerId.length>200)throw Error('invalid_provider_receipt');
 // Both writes succeed or roll back in the same SQL statement.
 const rows=await sql`with accepted as (
 update public.coach_email_queue set status='sent',sent_at=now(),provider_message_id=${providerId},locked_at=null,last_error=null
 where id=${item.id}::uuid and coach_id=${item.coach_id}::uuid and status='sending' and locked_at=${item.lock_token}::timestamptz
 and provider_message_id is null and sent_at is null returning coach_id,recipient,subject,provider_message_id,event_key,sent_at
 ) insert into public.coach_email_log(coach_id,recipient,subject,provider_message_id,event_key,status,sent_at)
 select coach_id,recipient,subject,provider_message_id,event_key,'sent',sent_at from accepted returning id`;
 if(rows.length!==1)throw Error('receipt_requires_reconciliation');
}
export async function holdEmailForReview(sql,item){
 return sql`update public.coach_email_queue set status='needs_review',locked_at=null,last_error='Delivery requires verification' where id=${item.id}::uuid and coach_id=${item.coach_id}::uuid and status='sending' and locked_at=${item.lock_token}::timestamptz returning id`;
}
