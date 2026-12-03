alter table public.slg_inquiries add column if not exists follow_up_at timestamptz, add column if not exists last_response_at timestamptz;
