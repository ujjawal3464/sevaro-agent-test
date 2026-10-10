import {
  BedrockRuntimeClient,
  ConverseCommand,
  type ContentBlock,
} from "@aws-sdk/client-bedrock-runtime";

/**
 * Shared helpers for the agent functions. All third-party keys live ONLY in
 * Netlify environment variables, never in the browser bundle or the repo.
 *
 * Env vars (see docs/AGENT_SETUP.md):
 *   AGENT_DEMO_TOKEN            passcode the app sends; stops strangers burning credits
 *   BEDROCK_REGION              e.g. us-east-1
 *   BEDROCK_ACCESS_KEY_ID       IAM user limited to bedrock:InvokeModel
 *   BEDROCK_SECRET_ACCESS_KEY
 *   BEDROCK_MODEL_ID            model or inference profile id with Bedrock access granted
 *   ELEVENLABS_API_KEY
 *   ELEVENLABS_VOICE_ID         optional, voice for spoken hard stops
 *   ELEVENLABS_STT_MODEL        optional, default scribe_v2
 *   ELEVENLABS_TTS_MODEL        optional, default eleven_multilingual_v2
 * (Netlify reserves AWS_* names, hence the BEDROCK_* prefix.)
 */
export const env = (k: string) => process.env[k]?.trim() || undefined;

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/** Returns an error Response, or undefined when the request may proceed. */
export function guard(req: Request, maxBytes: number): Response | undefined {
  if (req.method !== "POST") return json(405, { error: "POST only" });
  const token = env("AGENT_DEMO_TOKEN");
  if (!token) return json(503, { error: "Agent not configured (AGENT_DEMO_TOKEN missing)." });
  if (req.headers.get("x-agent-token") !== token)
    return json(401, { error: "Wrong or missing agent passcode." });
  if (req.headers.get("x-synthetic-data") !== "true")
    return json(400, { error: "Synthetic data only. Confirm in the app before sending." });
  const len = Number(req.headers.get("content-length") || "0");
  if (len > maxBytes) return json(413, { error: `Upload too large (max ${Math.round(maxBytes / 1e6)} MB).` });
  return undefined;
}

export function bedrockReady(): string | undefined {
  for (const k of ["BEDROCK_REGION", "BEDROCK_ACCESS_KEY_ID", "BEDROCK_SECRET_ACCESS_KEY", "BEDROCK_MODEL_ID"])
    if (!env(k)) return k;
  return undefined;
}

export async function converse(
  system: string,
  content: ContentBlock[],
  maxTokens = 4000,
): Promise<string> {
  const client = new BedrockRuntimeClient({
    region: env("BEDROCK_REGION"),
    credentials: {
      accessKeyId: env("BEDROCK_ACCESS_KEY_ID")!,
      secretAccessKey: env("BEDROCK_SECRET_ACCESS_KEY")!,
      // Temporary credentials (e.g. AWS Workshop Studio "Get AWS CLI credentials")
      // also need the session token; they expire, so refresh them before demos.
      ...(env("BEDROCK_SESSION_TOKEN")
        ? { sessionToken: env("BEDROCK_SESSION_TOKEN") }
        : {}),
    },
  });
  const out = await client.send(
    new ConverseCommand({
      modelId: env("BEDROCK_MODEL_ID"),
      system: [{ text: system }],
      messages: [{ role: "user", content }],
      inferenceConfig: { maxTokens, temperature: 0 },
    }),
  );
  return (out.output?.message?.content || [])
    .map((b) => ("text" in b ? b.text : ""))
    .join("");
}

/** Bedrock document names allow letters, digits, spaces, hyphens, parens, brackets. */
export function docName(name: string): string {
  return (
    name
      .replace(/\.[a-z0-9]+$/i, "")
      .replace(/[^A-Za-z0-9 ()[\]-]+/g, "-")
      .replace(/\s+/g, " ")
      .slice(0, 100) || "guide"
  );
}

export function safeError(e: unknown): Response {
  // Never echo upstream bodies or keys; give the person an actionable hint.
  const msg = e instanceof Error ? e.name + ": " + e.message : "Unknown error";
  return json(502, { error: msg.replace(/[A-Za-z0-9/+]{30,}/g, "[redacted]").slice(0, 300) });
}
