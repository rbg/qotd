-- Quote of the Day: quotes, a daily pick with a live like counter, and a cap on Claude generations.

create table public.quotes (
  id         bigint generated always as identity primary key,
  body       text not null,
  author     text not null,
  created_at timestamptz not null default now()
);

create table public.daily_pick (
  day      date primary key,
  quote_id bigint not null references public.quotes(id),
  likes    integer not null default 0
);

-- One row per UTC day: how many Claude generations were served (cost guard).
create table public.gen_usage (
  day date primary key,
  n   integer not null default 0
);

alter table public.quotes     enable row level security;
alter table public.daily_pick enable row level security;
alter table public.gen_usage  enable row level security;

-- Anyone may read quotes and picks; nobody writes directly (only through the functions below).
create policy "read quotes" on public.quotes     for select to anon, authenticated using (true);
create policy "read picks"  on public.daily_pick for select to anon, authenticated using (true);
-- gen_usage: no policies, so only service_role (which bypasses RLS) can touch it.

-- Pick today's quote if not picked yet; skips anything shown in the last 90 days.
create or replace function public.pick_daily()
returns public.daily_pick
language plpgsql security definer set search_path = public
as $$
declare
  today date := (now() at time zone 'utc')::date;
  r public.daily_pick;
begin
  insert into daily_pick (day, quote_id)
  select today, q.id
  from quotes q
  where q.id not in (select quote_id from daily_pick where day > today - 90)
  order by random()
  limit 1
  on conflict (day) do nothing;

  -- Fewer than 90 quotes and all used recently: fall back to any quote.
  insert into daily_pick (day, quote_id)
  select today, id from quotes order by random() limit 1
  on conflict (day) do nothing;

  select * into r from daily_pick where day = today;
  return r;
end $$;

-- Page entry point: today's quote (picking lazily, so it works even before cron fires).
create or replace function public.today()
returns table (day date, likes integer, body text, author text)
language sql security definer set search_path = public
as $$
  select p.day, p.likes, q.body, q.author
  from public.pick_daily() p join quotes q on q.id = p.quote_id
$$;

create or replace function public.like_today()
returns integer
language sql security definer set search_path = public
as $$
  update daily_pick set likes = likes + 1
  where day = (now() at time zone 'utc')::date
  returning likes
$$;

-- Edge Function calls this before each Claude request; false = daily cap reached.
create or replace function public.claim_generation(cap integer)
returns boolean
language sql security definer set search_path = public
as $$
  insert into gen_usage (day, n) values ((now() at time zone 'utc')::date, 1)
  on conflict (day) do update set n = gen_usage.n + 1
  returning n <= cap
$$;

revoke execute on function public.pick_daily(), public.claim_generation(integer) from public, anon, authenticated;
grant  execute on function public.today(), public.like_today() to anon, authenticated;

-- Live like counter on the page.
alter publication supabase_realtime add table public.daily_pick;

-- Pick the new quote at 00:00 UTC.
create extension if not exists pg_cron;
select cron.schedule('qotd-daily', '0 0 * * *', 'select public.pick_daily()');
