import { z } from "zod";
import { env, guard, json, safeError } from "../lib/common";

const body = z.object({ text: z.string().min(1).max(600) }).strict();

// POST {text} -> audio/mpeg. Used only for hard-stop alerts.
export default async (req: Request): Promise<Response> => {
  const blocked = guard(req, 10_000);
  if (blocked) return blocked;
  const key = env("ELEVENLABS_API_KEY");
  if (!key) return json(503, { error: "ElevenLabs not configured (ELEVENLABS_API_KEY)." });
  try {
    const parsed = body.safeParse(await req.json());
    if (!parsed.success) return json(400, { error: "Invalid speech payload." });
    // Default is ElevenLabs' public premade voice "Rachel".
    const voice = env("ELEVENLABS_VOICE_ID") || "21m00Tcm4TlvDq8ikWAM";
    const r = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`,
      {
        method: "POST",
        headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" },
        body: JSON.stringify({
          text: parsed.data.text,
          model_id: env("ELEVENLABS_TTS_MODEL") || "eleven_multilingual_v2",
        }),
      },
    );
    if (!r.ok) return json(502, { error: `ElevenLabs text-to-speech failed (${r.status}).` });
    return new Response(r.body, {
      status: 200,
      headers: { "content-type": "audio/mpeg", "cache-control": "no-store" },
    });
  } catch (e) {
    return safeError(e);
  }
};

export const config = { path: "/api/agent/tts" };
