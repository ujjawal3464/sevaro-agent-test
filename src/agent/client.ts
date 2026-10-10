/**
 * Browser side of the agent. Talks only to this site's own /api/agent/*
 * functions; third-party keys never reach the browser. Every call is optional:
 * if the agent is unavailable the deterministic app keeps working unchanged.
 */
export type AgentHealth = { configured: boolean; bedrock: boolean; elevenlabs: boolean };

const PASS_KEY = "encounter-guide:agent-pass";
export function savedPass(): string {
  try {
    return sessionStorage.getItem(PASS_KEY) || "";
  } catch {
    return "";
  }
}
export function savePass(p: string) {
  try {
    sessionStorage.setItem(PASS_KEY, p);
  } catch {
    /* session storage unavailable: passcode lives in memory only */
  }
}

export async function agentHealth(): Promise<AgentHealth | undefined> {
  try {
    const r = await fetch("/api/agent/health", { cache: "no-store" });
    if (!r.ok || !(r.headers.get("content-type") || "").includes("json")) return undefined;
    return (await r.json()) as AgentHealth;
  } catch {
    return undefined;
  }
}

async function call(path: string, pass: string, body: BodyInit, json = false): Promise<Response> {
  const headers: Record<string, string> = {
    "x-agent-token": pass,
    "x-synthetic-data": "true",
  };
  if (json) headers["content-type"] = "application/json";
  const r = await fetch("/api/agent/" + path, { method: "POST", headers, body });
  if (!r.ok) {
    let msg = `Agent request failed (${r.status}).`;
    try {
      msg = ((await r.json()) as { error?: string }).error || msg;
    } catch {
      /* non-JSON error body */
    }
    throw new Error(msg);
  }
  return r;
}

export async function ingestGuide(
  pass: string,
  file: File,
  meta: { hospitalId: string; name: string; timezone: string; version: string },
) {
  const form = new FormData();
  form.set("file", file);
  for (const [k, v] of Object.entries(meta)) form.set(k, v);
  const r = await call("ingest", pass, form);
  return (await r.json()) as {
    hospital: Record<string, unknown>;
    dropped: { field: string; reason: string }[];
    notes: string[];
  };
}

export async function routeQuestion(pass: string, question: string, fields: string[]) {
  const r = await call("route", pass, JSON.stringify({ question, fields }), true);
  return ((await r.json()) as { field: string | null }).field;
}

export async function transcribe(pass: string, audio: Blob, name: string) {
  const form = new FormData();
  form.set("audio", audio, name);
  const r = await call("stt", pass, form);
  return (await r.json()) as { text: string; speakers: string[] };
}

export async function speak(pass: string, text: string): Promise<void> {
  const r = await call("tts", pass, JSON.stringify({ text }), true);
  const url = URL.createObjectURL(await r.blob());
  const audio = new Audio(url);
  await new Promise<void>((resolve) => {
    audio.onended = audio.onerror = () => resolve();
    audio.play().catch(() => resolve());
  });
  URL.revokeObjectURL(url);
}
