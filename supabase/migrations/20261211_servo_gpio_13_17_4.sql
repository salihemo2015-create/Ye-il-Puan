-- Non-destructive migration for existing live Supabase databases:
-- Updates recycling_events.servo_gpio constraint to accept the new physical Wemos D1 R32 pins (13, 17, 4)
-- without touching or deleting any existing student accounts, points, or historical recycling events.

alter table public.recycling_events
  drop constraint if exists recycling_events_servo_gpio_check;

alter table public.recycling_events
  add constraint recycling_events_servo_gpio_check
  check (servo_gpio in (13, 17, 4, 32, 33));
