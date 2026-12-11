# qotd — Quote of the Day

**Live: https://qotd-one.vercel.app** · Built solo at Supabase Builder Day Austin, 10 December 2026.

A quote of the day you can vote on. A new quote is picked every midnight from 250+ quotes (Shakespeare, classics, house-written jokes and earnest daily affirmations). Everyone sees likes and votes update live. Hit **Write me one** and a model of your choice writes an original quote on any theme. That quote is saved, so it can be voted up and become a future quote of the day.

![qotd screenshot](img/screenshot.png)

## Features

- **Quote of the day** picked at 00:00 UTC by pg_cron (lazily on first visit too), no repeats within 90 days, with a live ♥ counter (one like per person per day).
- **Voting** on every quote: Top 10, Shuffle and All tabs (All lists every quote to scroll through), one vote per quote per person (enforced in the database), counts update live for everyone.
- **Write me one**: pick one of six cheap models (Claude Haiku 5.5, GPT-6 Luna, Gemini Flash Lite, gpt-oss-120b, Mistral Small 4, DeepSeek V4.1 Flash) via the [Opper.ai](https://opper.ai) gateway. Optional theme. A random theme plus the newest quotes go into the prompt so it doesn't repeat itself. New quotes land on top of the vote list.
- **No sign-up**: every visitor is signed in silently with Supabase anonymous auth, so votes and likes are tied to a real user id without a login screen.
- **Who's here**: "N here now" next to the date, live via Realtime Presence.
- **Telemetry**: each quote generation emits one OpenTelemetry log record (outcome, model, tokens, cost, latency) over OTLP/HTTP.
- **Cost guards**: per-visitor-IP daily cap (only a salted hash of the IP is stored), a site-wide daily cap, and a server-side model allowlist so nobody can pick an expensive model.
- **Admin**: open `?admin`, enter the token once, then ★ any quote to make it today's quote, live for everyone.

## How it's built

| Piece | Where | Supabase feature |
|---|---|---|
| Quotes, votes, today's pick, likes, usage caps, admin token hash | `supabase/migrations/` | Postgres, RLS, RPC functions |
| Silent sign-in; one vote / like per user | `index.html` (`signInAnonymously`), `20261211020000_auth_votes_likes.sql` | Auth (anonymous) |
| "N here now" | `index.html` (`room` channel) | Realtime Presence |
| New quote at 00:00 UTC | `20261210000000_qotd.sql` (`cron.schedule`) | pg_cron |
| Live ♥ counter, live vote counts, live promote | `index.html` | Realtime |
| Browse all quotes | `index.html` (`quotes` select; RLS allows reads) | PostgREST |
| Quote writer: model allowlist, caps, Opper call, save | `supabase/functions/generate-quote/` | Edge Functions + secrets |
| Generation telemetry | `supabase/functions/generate-quote/otel.ts` | Edge Functions (OTLP/HTTP JSON) |
| The page | `index.html` (one file, no build step), hosted on Vercel | supabase-js from esm.sh |

Visitors never write to tables directly. `votes` and `likes` hold one row per user (primary keys stop repeats), and RLS lets each user read only their own rows. Every write goes through a `security definer` function: `vote_quote`, `like_today`, `promote_quote`, plus `claim_generation` and `claim_ip_generation` (Edge Function only).

## Run it locally (needs Docker)

```fish
cd ~/src/github.com/rbg/qotd
supabase start            # prints API URL + anon key
supabase db reset         # applies the migrations + seed.sql
```

Paste the printed anon key into `SUPABASE_ANON_KEY` in `index.html`. Then put your Opper API key (platform.opper.ai → Settings → API keys) in a local env file and serve the function:

```fish
echo "OPPER_API_KEY=..." > supabase/functions/.env
supabase functions serve generate-quote --env-file supabase/functions/.env
```

Then open the page:

```fish
python3 -m http.server 8000; # then browse http://localhost:8000
```

## Ship it to a hosted project

```fish
supabase link --project-ref <ref>
supabase db push
# Dashboard: Authentication → Sign In / Providers → Allow anonymous sign-ins (needed before the page can vote)
supabase db query < supabase/seed.sql   # or paste seed.sql into the SQL editor
supabase secrets set OPPER_API_KEY=...
supabase functions deploy generate-quote
```

Then set `SUPABASE_URL` and `SUPABASE_ANON_KEY` in `index.html` to the hosted values and host the file anywhere static. This repo is connected to Vercel, so each push to `main` redeploys the page.

## Admin

Open the page with `?admin` (e.g. `https://qotd-one.vercel.app/?admin`) and enter the admin token once. Every quote in the vote list then gets a ★ that makes it today's quote (live for everyone; likes reset). Only the token's SHA-256 is in the database (`admin_token`). Set or rotate it with:

```sql
delete from admin_token;
insert into admin_token (token_hash) values (encode(sha256(convert_to('<new token>', 'UTF8')), 'hex'));
```

## Knobs

- Models visitors can pick are in `MODELS` in `supabase/functions/generate-quote/index.ts` (cheap ones only; the first is the default). Prices per model: `curl https://api.opper.ai/v3/compat/models`.
- `QOTD_DAILY_CAP` (function secret, default 300): generations per UTC day for the whole site.
- `QOTD_IP_DAILY_CAP` (function secret, default 5, set to 100 on the hosted project): generations per visitor IP per UTC day. Only a salted SHA-256 of the IP is stored (`gen_ip_usage`).
- `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_EXPORTER_OTLP_HEADERS` (function secrets, e.g. `Authorization=Bearer <token>`): where generation telemetry goes. Unset, records only go to the function log.
- The writer's voice is `SYSTEM`, and the fallback themes are `THEMES`, both in `supabase/functions/generate-quote/index.ts`.
- Quotes live in `seed.sql` (41 classics) and `migrations/20261210020000_more_quotes.sql` (100 Shakespeare lines, 50 house jokes, 50 affirmations; ships with `db push`). Keep sourced quotes public-domain and well-attested.

## Ideas if there's time

- Upgrade anonymous users to a magic-link sign-in so people can submit quotes into a moderation queue.
- Make a share-card PNG from an Edge Function.
