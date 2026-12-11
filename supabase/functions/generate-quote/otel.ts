// Minimal OpenTelemetry log exporter: one OTLP/HTTP JSON log record per call, no SDK.
// Configure with the standard env vars (as function secrets):
//   OTEL_EXPORTER_OTLP_ENDPOINT  base URL (we POST to <base>/v1/logs) or a full .../v1/logs URL
//   OTEL_EXPORTER_OTLP_HEADERS   e.g. "Authorization=Bearer <token>" (comma-separated key=value)
// Unset endpoint = records still go to console (Supabase function logs), nothing is exported.

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const SERVICE = "qotd-generate-quote";
const base = Deno.env.get("OTEL_EXPORTER_OTLP_ENDPOINT")?.trim();
const url = base && (/\/v1\/logs\/?$/.test(base) ? base : `${base.replace(/\/+$/, "")}/v1/logs`);
const headers: Record<string, string> = Object.fromEntries(
  (Deno.env.get("OTEL_EXPORTER_OTLP_HEADERS") ?? "").split(",").filter((h) => h.includes("=")).map((h) => {
    const i = h.indexOf("=");
    return [h.slice(0, i).trim(), decodeURIComponent(h.slice(i + 1).trim())];
  }),
);

type Value = string | number | boolean;
const anyValue = (v: Value) =>
  typeof v === "boolean" ? { boolValue: v }
  : typeof v === "number" ? (Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v })
  : { stringValue: v };

const SEVERITY = { INFO: 9, WARN: 13, ERROR: 17 } as const;

export function emitLog(severity: keyof typeof SEVERITY, body: string, attrs: Record<string, Value | null | undefined>) {
  const clean = Object.entries(attrs).filter((e): e is [string, Value] => e[1] !== undefined && e[1] !== null);
  console.log(JSON.stringify({ severity, body, ...Object.fromEntries(clean) }));
  if (!url) return;

  const payload = {
    resourceLogs: [{
      resource: { attributes: [
        { key: "service.name", value: { stringValue: SERVICE } },
        { key: "deployment.environment", value: { stringValue: Deno.env.get("QOTD_ENV") ?? "production" } },
      ] },
      scopeLogs: [{
        scope: { name: "qotd" },
        logRecords: [{
          timeUnixNano: (BigInt(Date.now()) * 1_000_000n).toString(),
          severityNumber: SEVERITY[severity],
          severityText: severity,
          body: { stringValue: body },
          attributes: clean.map(([key, v]) => ({ key, value: anyValue(v) })),
        }],
      }],
    }],
  };
  const sent = fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(payload) })
    .then(async (r) => { if (!r.ok) console.error("otlp export", r.status, await r.text()); })
    .catch((e) => console.error("otlp export", e.message));
  // Let the export finish after the response is sent instead of slowing the visitor down.
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(sent);
}
