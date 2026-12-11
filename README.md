# qotd — Quote of the Day

A single-page quote of the day on Supabase, with a "Write me one" button that asks Claude for an original quote.

| Piece | Where | Supabase feature |
|---|---|---|
| Quotes, today's pick, like counter, Claude usage cap | `supabase/migrations/` | Postgres, RLS, RPC functions |
| New quote at 00:00 UTC (plus a lazy pick on first visit) | migration, `cron.schedule` | pg_cron |
| Live ♥ counter for everyone on the page | `index.html` | Realtime |
| Vote on any quote (Top 10 / Shuffle), counts live | `20261210010000_votes.sql`, `index.html` | RPC, Realtime |
| Original quote from a visitor-picked cheap model (Claude Haiku 5.5, GPT-6 Luna, Gemini Flash Lite, gpt-oss-120b, Mistral Small 4, DeepSeek V4.1 Flash) via the Opper gateway, capped per day; each one is saved to `quotes` with the model as author | `supabase/functions/generate-quote/` | Edge Functions + secrets |
| The page | `index.html` (no build step) | supabase-js from esm.sh |

## Run it locally (needs Docker)

```fish
cd ~/src/github.com/rbg/qotd
supabase start            # prints API URL + anon key
supabase db reset         # applies the migration + seed.sql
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
supabase db query < supabase/seed.sql   # or paste seed.sql into the SQL editor
supabase secrets set OPPER_API_KEY=...
supabase functions deploy generate-quote
```

Then set `SUPABASE_URL` and `SUPABASE_ANON_KEY` in `index.html` to the hosted values and host the file anywhere static.

## Admin

Open the page with `?admin` (e.g. `https://qotd-one.vercel.app/?admin`), enter the admin token once, and every quote in the vote list gets a ★ that makes it today's quote (live for everyone; likes reset). Only the token's SHA-256 is in the database (`admin_token`); set or rotate it with:

```sql
delete from admin_token;
insert into admin_token (token_hash) values (encode(sha256(convert_to('<new token>', 'UTF8')), 'hex'));
```

## Knobs

- Models visitors can pick live in `MODELS` in `supabase/functions/generate-quote/index.ts` (cheap ones only; the first is the default). Prices per model: `curl https://api.opper.ai/v3/compat/models`.
- `QOTD_DAILY_CAP` (function secret, default 300): the maximum number of Claude generations per UTC day for the whole site.
- `QOTD_IP_DAILY_CAP` (function secret, default 5, set to 100 on the hosted project): generations per visitor IP per UTC day. Only a salted SHA-256 of the IP is stored (`gen_ip_usage`).
- Claude's voice lives in `SYSTEM` in `supabase/functions/generate-quote/index.ts`.
- Quotes live in `seed.sql` (local only) and `migrations/20261210020000_more_quotes.sql` (100 Shakespeare lines, 50 house jokes, 50 affirmations; ships with `db push`). Keep sourced quotes public-domain and well-attested.

## Ideas if there's time

- Sign in with a magic link so people can submit quotes into a moderation queue.
- Make a share-card PNG from an Edge Function.
