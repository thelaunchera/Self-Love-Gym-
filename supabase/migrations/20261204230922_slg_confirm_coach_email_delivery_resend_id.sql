create function public.slg_confirm_coach_email_delivery(p_request_id uuid,p_resend_id text) returns jsonb language plpgsql security invoker set search_path='' as $fn$
declare j slg_private.coach_email_deliveries%rowtype;
begin
 if p_resend_id is null or p_resend_id !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then raise exception 'INVALID_RESEND_ID'; end if;
 select * into j from slg_private.coach_email_deliveries where id=p_request_id for update;
 if not found then raise exception 'DELIVERY_NOT_FOUND'; end if;
 if j.status='sent' and j.resend_id=p_resend_id then return jsonb_build_object('status','sent','resend_id',j.resend_id); end if;
 if j.status<>'processing' or j.resend_id is not null then raise exception 'INVALID_DELIVERY_STATE'; end if;
 update slg_private.coach_email_deliveries set status='sent',resend_id=p_resend_id where id=j.id;
 return jsonb_build_object('status','sent','resend_id',p_resend_id);
end $fn$;
revoke all on function public.slg_confirm_coach_email_delivery(uuid,text) from public,anon,authenticated;
grant execute on function public.slg_confirm_coach_email_delivery(uuid,text) to service_role;
create unique index slg_coach_email_resend_id_unique on slg_private.coach_email_deliveries(resend_id) where resend_id is not null;
