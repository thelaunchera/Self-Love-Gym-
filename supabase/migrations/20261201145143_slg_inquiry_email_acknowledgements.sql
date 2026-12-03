alter table public.slg_inquiries
  add column if not exists ack_status text not null default 'pending',
  add column if not exists ack_attempt_at timestamptz,
  add column if not exists ack_sent_at timestamptz,
  add column if not exists ack_provider_id text;
