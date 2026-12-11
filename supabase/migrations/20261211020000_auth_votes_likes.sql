-- Auth: every visitor is a Supabase user (anonymous sign-in), so votes and likes are one per user,
-- enforced here instead of in the browser.

create table public.votes (
  user_id    uuid   not null references auth.users(id) on delete cascade,
  quote_id   bigint not null references public.quotes(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, quote_id)
);

create table public.likes (
  day     date not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (day, user_id)
);

alter table public.votes enable row level security;
alter table public.likes enable row level security;

-- Users can see only their own votes and likes (so the page can show what they already did); writes go through the functions below.
create policy "own votes" on public.votes for select to authenticated using (user_id = auth.uid());
create policy "own likes" on public.likes for select to authenticated using (user_id = auth.uid());

-- Returns the new vote count, or null if this user already voted for this quote.
create or replace function public.vote_quote(qid bigint)
returns integer
language plpgsql security definer set search_path = public
as $$
declare n integer;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  insert into votes (user_id, quote_id) values (auth.uid(), qid) on conflict do nothing;
  if not found then return null; end if;
  update quotes set votes = votes + 1 where id = qid returning votes into n;
  return n;
end $$;

-- Returns the new like count, or null if this user already liked today's quote.
create or replace function public.like_today()
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  today date := (now() at time zone 'utc')::date;
  n integer;
begin
  if auth.uid() is null then raise exception 'sign in required' using errcode = '42501'; end if;
  insert into likes (day, user_id) values (today, auth.uid()) on conflict do nothing;
  if not found then return null; end if;
  update daily_pick set likes = likes + 1 where day = today returning likes into n;
  return n;
end $$;

-- Promoting a new quote resets today's likes, so clear who liked too (everyone can like the new one).
create or replace function public.promote_quote(qid bigint, token text)
returns void
language plpgsql security definer set search_path = public
as $$
declare today date := (now() at time zone 'utc')::date;
begin
  if not exists (select 1 from admin_token where token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex')) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (select 1 from quotes where id = qid) then
    raise exception 'no such quote' using errcode = 'P0002';
  end if;
  insert into daily_pick (day, quote_id) values (today, qid)
  on conflict (day) do update set quote_id = excluded.quote_id, likes = 0;
  delete from likes where day = today;
end $$;

-- Voting and liking now need a signed-in (possibly anonymous) user.
revoke execute on function public.vote_quote(bigint), public.like_today() from public, anon;
grant  execute on function public.vote_quote(bigint), public.like_today() to authenticated;
