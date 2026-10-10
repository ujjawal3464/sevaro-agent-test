import { env, guard, json, safeError } from "../lib/common";

// POST multipart: audio (synthetic consult recording) -> {text, words}
export default async (req: Request): Promise<Response> => {
  const blocked = guard(req, 4_500_000);
  if (blocked) return blocked;
  const key = env("ELEVENLABS_API_KEY");
  if (!key) return json(503, { error: "ElevenLabs not configured (ELEVENLABS_API_KEY)." });
  try {
    const form = await req.formData();
    const audio = form.get("audio");
    if (!(audio instanceof File)) return json(400, { error: "Attach an audio file." });
    const up = new FormData();
    up.set("file", audio, audio.name || "consult.webm");
    up.set("model_id", env("ELEVENLABS_STT_MODEL") || "scribe_v2");
    up.set("diarize", "true");
    up.set("tag_audio_events", "false");
    up.set("language_code", "en");
    const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
      method: "POST",
      headers: { "xi-api-key": key },
      body: up,
    });
    if (!r.ok) return json(502, { error: `ElevenLabs speech-to-text failed (${r.status}).` });
    const data = (await r.json()) as { text?: string; words?: { text: string; speaker_id?: string; type?: string }[] };
    return json(200, {
      text: (data.text || "").slice(0, 50_000),
      speakers: [...new Set((data.words || []).map((w) => w.speaker_id).filter(Boolean))],
    });
  } catch (e) {
    return safeError(e);
  }
};

export const config = { path: "/api/agent/stt" };
