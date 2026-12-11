-- Admin: promote any quote to today's quote of the day, guarded by a token whose SHA-256 lives here.
-- The token itself is never stored; set the hash out of band:
--   insert into admin_token (token_hash) values (encode(sha256(convert_to('<token>', 'UTF8')), 'hex'));

create table public.admin_token (
  token_hash text primary key
);

alter table public.admin_token enable row level security;
-- No policies: only security definer functions and service_role can read it.

create or replace function public.promote_quote(qid bigint, token text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not exists (select 1 from admin_token where token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex')) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (select 1 from quotes where id = qid) then
    raise exception 'no such quote' using errcode = 'P0002';
  end if;
  insert into daily_pick (day, quote_id) values ((now() at time zone 'utc')::date, qid)
  on conflict (day) do update set quote_id = excluded.quote_id, likes = 0;
end $$;

revoke execute on function public.promote_quote(bigint, text) from public;
grant execute on function public.promote_quote(bigint, text) to anon, authenticated;
