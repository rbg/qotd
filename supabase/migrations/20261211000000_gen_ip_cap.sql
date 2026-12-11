-- Per-visitor cap on Claude generations: count per (UTC day, hashed IP). Raw IPs are never stored.

create table public.gen_ip_usage (
  day     date not null,
  ip_hash text not null,
  n       integer not null default 0,
  primary key (day, ip_hash)
);

alter table public.gen_ip_usage enable row level security;
-- No policies: only service_role (the Edge Function) can touch it.

-- Edge Function calls this before each Claude request; false = this visitor hit today's cap.
create or replace function public.claim_ip_generation(ip_hash text, cap integer)
returns boolean
language sql security definer set search_path = public
as $$
  insert into gen_ip_usage (day, ip_hash, n) values ((now() at time zone 'utc')::date, ip_hash, 1)
  on conflict (day, ip_hash) do update set n = gen_ip_usage.n + 1
  returning n <= cap
$$;

revoke execute on function public.claim_ip_generation(text, integer) from public, anon, authenticated;
