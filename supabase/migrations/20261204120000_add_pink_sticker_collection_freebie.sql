alter table public.slg_freebie_orders drop constraint if exists slg_freebie_orders_freebie_key_check;

alter table public.slg_freebie_orders
  add constraint slg_freebie_orders_freebie_key_check
  check (freebie_key = any (array['free_workout_app'::text, 'better_eating'::text, 'pink_sticker_collection'::text]));
