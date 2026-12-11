// GET -> [{ id, label }]: the models a visitor may pick.
// POST { theme?: string, model?: string } -> { id: number | null, body: string, author: <model label> }
// Writes one original quote via the Opper gateway and saves it to quotes. Capped per UTC day so a public page can't run up the bill.
import { createClient } from "npm:@supabase/supabase-js@2";

const DAILY_CAP = Number(Deno.env.get("QOTD_DAILY_CAP") ?? "300");
const IP_DAILY_CAP = Number(Deno.env.get("QOTD_IP_DAILY_CAP") ?? "5");
const SALT = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!; // secret, so stored hashes can't be reversed by guessing IPs
// Trust boundary: visitors may only pick from these cheap models (USD per 1M output tokens in comments).
// effort is set only where the model supports reasoning; a one-liner doesn't need deep thought.
const MODELS: Record<string, { label: string; effort?: string }> = {
  "anthropic/claude-haiku-5-5": { label: "Claude Haiku 5.5", effort: "low" }, // 0.50, default
  "openai/gpt-6-luna": { label: "GPT-6 Luna", effort: "low" }, // 0.50
  "gemini/gemini-flash-lite-latest": { label: "Gemini Flash Lite" }, // 0.40
  "groq/gpt-oss-120b": { label: "gpt-oss-120b" }, // 0.60
  "mistral/mistral-small-2603": { label: "Mistral Small 4" }, // 0.66
  "deepseek/deepseek-v4.1-flash-1017": { label: "DeepSeek V4.1 Flash", effort: "low" }, // 1.20
};
const DEFAULT_MODEL = "anthropic/claude-haiku-5-5";
const OPPER_URL = "https://api.opper.ai/v3/compat/chat/completions";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const SYSTEM = `You write one original, meaningful quote for a "quote of the day" page.
It must be your own words: never quote, paraphrase or attribute to a real person.
12 to 30 words, plain and memorable, no hashtags, no emoji.
Reply with the quote text only, without quotation marks.
If recent quotes are listed, yours must differ from all of them in idea, imagery and opening words.`;

// With no theme, the same prompt every time made models repeat themselves; a random theme varies it.
const THEMES = [
  "curiosity", "friendship", "patience", "courage", "failure", "craft", "rest", "kindness", "change", "home",
  "learning", "time", "humor", "gratitude", "risk", "solitude", "teamwork", "the ocean", "gardens", "mornings",
  "music", "maps", "weather", "cooking", "cities", "trees", "starting over", "listening", "small wins", "the night sky",
];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method === "GET") return json(Object.entries(MODELS).map(([id, m]) => ({ id, label: m.label })));
  if (req.method !== "POST") return json({ error: "GET or POST only" }, 405);

  const key = Deno.env.get("OPPER_API_KEY"); // from `supabase secrets set`
  if (!key) return json({ error: "Quote writer isn't configured yet." }, 503);

  const { theme, model = DEFAULT_MODEL } = await req.json().catch(() => ({}));
  if (typeof model !== "string" || !Object.hasOwn(MODELS, model)) return json({ error: "unknown model" }, 400);
  const m = MODELS[model];
  // Trust boundary: theme goes into the prompt, so keep it short and plain.
  const topic = typeof theme === "string" ? theme.replace(/[^\p{L}\p{N} ,'-]/gu, "").trim().slice(0, 60) : "";

  // Per-visitor cap. Only a salted hash of the IP is stored.
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim();
  if (!ip) return json({ error: "can't identify caller" }, 400);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(SALT + ip));
  const ipHash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  const { data: ipOk, error: ipErr } = await db.rpc("claim_ip_generation", { ip_hash: ipHash, cap: IP_DAILY_CAP });
  if (ipErr) return json({ error: "usage check failed" }, 500);
  if (!ipOk) return json({ error: `That's your ${IP_DAILY_CAP} quotes for today — come back tomorrow.` }, 429);

  const { data: allowed, error } = await db.rpc("claim_generation", { cap: DAILY_CAP });
  if (error) return json({ error: "usage check failed" }, 500);
  if (!allowed) return json({ error: "The quote writer is out of quotes for today — come back tomorrow." }, 429);

  // Newest quotes (in practice the latest generated ones) so the model avoids near-repeats.
  const { data: recent } = await db.from("quotes").select("body").order("id", { ascending: false }).limit(8);
  const avoid = (recent ?? []).map((r) => `- ${r.body}`).join("\n");
  const prompt = `Theme: ${topic || THEMES[Math.floor(Math.random() * THEMES.length)]}` +
    (avoid ? `\n\nRecent quotes (do not repeat or echo these):\n${avoid}` : "");

  const res = await fetch(OPPER_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      ...(m.effort && { reasoning_effort: m.effort }),
      max_tokens: 4000,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: prompt },
      ],
    }),
  });
  if (!res.ok) {
    console.error("opper", res.status, await res.text());
    return json({ error: `LLM gateway error ${res.status}` }, 502);
  }

  const out = await res.json();
  const choice = out.choices?.[0];
  if (choice?.finish_reason === "content_filter") return json({ error: `${m.label} passed on that theme. Try another.` }, 422);
  const body = String(choice?.message?.content ?? "").trim().replace(/^["“]|["”]$/g, "");
  if (!body) return json({ error: "empty reply" }, 502);

  // Keep every generated quote so it can be voted on and picked as a future quote of the day.
  const { data: saved, error: saveErr } = await db.from("quotes").insert({ body, author: m.label }).select("id").single();
  if (saveErr) console.error("save quote", saveErr.message); // still show the quote; it just isn't kept
  return json({ id: saved?.id ?? null, body, author: m.label });
});
