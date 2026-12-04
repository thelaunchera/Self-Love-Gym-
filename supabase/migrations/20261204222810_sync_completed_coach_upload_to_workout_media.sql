create or replace function slg_private.complete_coach_media_upload(p_request_id uuid,p_drive_file_id text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_row public.slg_coach_media_requests%rowtype;
  v_workspace_updated boolean := false;
begin
  if p_request_id is null or p_drive_file_id !~ '^[A-Za-z0-9_-]{10,200}$' then
    raise exception 'Invalid upload completion payload' using errcode='22023';
  end if;

  update public.slg_coach_media_requests
     set status='completed',completed_at=now(),content_base64=null,
         drive_file_id=p_drive_file_id,error_code=null
   where id=p_request_id and action='upload' and status='processing'
   returning * into v_row;

  if v_row.id is null then
    select * into v_row from public.slg_coach_media_requests
     where id=p_request_id and action='upload' and status='completed'
       and drive_file_id=p_drive_file_id;
  end if;
  if v_row.id is null then
    raise exception 'Upload request is not processing or already completed for another file';
  end if;

  update public.coach_workspaces w
     set workspace = jsonb_set(
       w.workspace,'{workouts}',
       coalesce((
         select jsonb_agg(
           case when workout.value->>'id' in (
             select x.value->>'id'
               from jsonb_array_elements(coalesce(w.workspace->'workouts','[]'::jsonb)) x(value)
               cross join lateral jsonb_array_elements(coalesce(x.value->'media','[]'::jsonb)) m(value)
              where m.value->>'request_id'=p_request_id::text
           )
           then jsonb_set(
             workout.value,'{media}',
             coalesce((
               select jsonb_agg(
                 case when media.value->>'request_id'=p_request_id::text
                   then jsonb_set(jsonb_set(media.value,'{status}','"completed"'::jsonb,true),
                                  '{drive_file_id}',to_jsonb(p_drive_file_id),true)
                   else media.value end
                 order by media.ordinality
               )
               from jsonb_array_elements(coalesce(workout.value->'media','[]'::jsonb))
                    with ordinality as media(value,ordinality)
             ),'[]'::jsonb),true
           )
           else workout.value end
           order by workout.ordinality
         )
         from jsonb_array_elements(coalesce(w.workspace->'workouts','[]'::jsonb))
              with ordinality as workout(value,ordinality)
       ),'[]'::jsonb),true
     )
   where w.user_id=v_row.coach_id
     and exists(
       select 1 from jsonb_array_elements(coalesce(w.workspace->'workouts','[]'::jsonb)) x(value)
       cross join lateral jsonb_array_elements(coalesce(x.value->'media','[]'::jsonb)) m(value)
       where m.value->>'request_id'=p_request_id::text
     );
  v_workspace_updated := found;

  return jsonb_build_object('request_id',v_row.id,'status','completed',
    'drive_file_id',v_row.drive_file_id,'workspace_media_updated',v_workspace_updated);
end;
$function$;