// POST { theme?: string } -> { body: string, author: "Claude" }
// Writes one original quote with Claude. Capped per UTC day so a public page can't run up the bill.
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

const DAILY_CAP = Number(Deno.env.get("QOTD_DAILY_CAP") ?? "300");
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });

const anthropic = new Anthropic(); // ANTHROPIC_API_KEY from `supabase secrets set`
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const SYSTEM = `You write one original, meaningful quote for a "quote of the day" page.
It must be your own words: never quote, paraphrase or attribute to a real person.
12 to 30 words, plain and memorable, no hashtags, no emoji.
Reply with the quote text only, without quotation marks.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const { theme } = await req.json().catch(() => ({}));
  // Trust boundary: theme goes into the prompt, so keep it short and plain.
  const topic = typeof theme === "string" ? theme.replace(/[^\p{L}\p{N} ,'-]/gu, "").trim().slice(0, 60) : "";

  const { data: allowed, error } = await db.rpc("claim_generation", { cap: DAILY_CAP });
  if (error) return json({ error: "usage check failed" }, 500);
  if (!allowed) return json({ error: "Claude is out of quotes for today — come back tomorrow." }, 429);

  try {
    const msg = await anthropic.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      output_config: { effort: "low" }, // a one-liner doesn't need deep thought
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      messages: [{ role: "user", content: topic ? `Theme: ${topic}` : "Any theme you find worth saying today." }],
    });
    if (msg.stop_reason === "refusal") return json({ error: "Claude passed on that theme. Try another." }, 422);

    const body = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim().replace(/^["“]|["”]$/g, "");
    if (!body) return json({ error: "empty reply" }, 502);
    return json({ body, author: "Claude" });
  } catch (e) {
    if (e instanceof Anthropic.APIError) return json({ error: `Claude API error ${e.status ?? ""}`.trim() }, 502);
    throw e;
  }
});
