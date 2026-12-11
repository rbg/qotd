-- Voting on any quote: a counter per quote, an RPC to bump it, and live updates.

alter table public.quotes add column votes integer not null default 0;

-- shortcut: anyone can call this repeatedly (the page only dedupes in localStorage); add auth + a votes table if spam shows up.
create or replace function public.vote_quote(qid bigint)
returns integer
language sql security definer set search_path = public
as $$
  update quotes set votes = votes + 1 where id = qid returning votes
$$;

-- PostgREST can't order by random(), so random picks for the voting list come through here.
create or replace function public.random_quotes(n integer default 10)
returns setof public.quotes
language sql stable security definer set search_path = public
as $$
  select * from quotes order by random() limit least(greatest(n, 1), 50)
$$;

grant execute on function public.vote_quote(bigint), public.random_quotes(integer) to anon, authenticated;

alter publication supabase_realtime add table public.quotes;
