-- Alert history for the OculusMining digital twin.
--
-- The twin is a public static site, so the browser talks to this table with
-- the public (anon) key. Row-level security keeps that safe enough for a demo:
-- anyone can read and add alerts, an open alert can be closed exactly once,
-- and nothing can be edited after closing or deleted.

create table public.alert_events (
  id          uuid primary key default gen_random_uuid(),
  -- Id the live session gave the alert (EVT-1001…); unique only within a session.
  alert_id    text not null check (char_length(alert_id) <= 40),
  -- One browser tab running the twin.
  session_id  text not null check (char_length(session_id) <= 64),
  kind        text not null check (char_length(kind) <= 40),
  title       text not null check (char_length(title) <= 200),
  detail      text not null default '' check (char_length(detail) <= 1000),
  severity    text not null check (severity in ('critical', 'warning', 'info')),
  zone        text not null check (zone in ('pit', 'haul', 'plant', 'port')),
  entity_id   text check (char_length(entity_id) <= 40),
  camera_id   text check (char_length(camera_id) <= 40),
  source      text not null default '' check (char_length(source) <= 200),
  confidence  real check (confidence between 0 and 1),
  pos_x       real,
  pos_z       real,
  auto_clear  boolean not null default false,
  raised_at   timestamptz not null,
  -- Closure: set once, by an operator acknowledging or by the condition ending.
  closed_by   text check (closed_by in ('operator', 'auto')),
  closed_at   timestamptz,
  close_note  text check (char_length(close_note) <= 300),
  active_s    integer check (active_s >= 0),
  created_at  timestamptz not null default now(),
  constraint closed_consistent check ((closed_by is null) = (closed_at is null))
);

create index alert_events_raised_at_idx on public.alert_events (raised_at desc);
create index alert_events_open_idx on public.alert_events (raised_at desc) where closed_at is null;
create index alert_events_entity_idx on public.alert_events (entity_id, raised_at desc);
create unique index alert_events_session_alert_idx on public.alert_events (session_id, alert_id);

alter table public.alert_events enable row level security;

create policy "alert history is readable by anyone"
  on public.alert_events for select
  to anon, authenticated
  using (true);

create policy "alerts can be recorded open"
  on public.alert_events for insert
  to anon, authenticated
  -- Recent alerts only (a tab may replay a queue after being offline for a while).
  with check (closed_at is null and raised_at between now() - interval '2 days' and now() + interval '5 minutes');

create policy "open alerts can be closed once"
  on public.alert_events for update
  to anon, authenticated
  using (closed_at is null)
  with check (closed_at is not null);

-- Only the closure columns may change; there is no delete grant.
revoke all on public.alert_events from anon, authenticated;
grant select, insert on public.alert_events to anon, authenticated;
grant update (closed_by, closed_at, close_note, active_s) on public.alert_events to anon, authenticated;
