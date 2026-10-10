// Generates a fully synthetic stroke-consult audio clip with ElevenLabs TTS,
// for demoing "Voice drafts" without any real patient or real recording.
//
//   ELEVENLABS_API_KEY=... node scripts/synthetic-consult-audio.mjs [out.mp3]
//
// Optional: ELEVENLABS_VOICE_ID (default: a premade ElevenLabs voice).
import { writeFile } from "node:fs/promises";

const key = process.env.ELEVENLABS_API_KEY;
if (!key) {
  console.error("Set ELEVENLABS_API_KEY in your shell (never commit it).");
  process.exit(1);
}
const voice = process.env.ELEVENLABS_VOICE_ID || "21m00Tcm4TlvDq8ikWAM";
const out = process.argv[2] || "synthetic-consult.mp3";
const script = [
  "This is the emergency department at Highland Valley, calling about a synthetic stroke alert.",
  "Last known well was at about six thirty this evening.",
  "The CTA is done.",
  "It shows a large vessel occlusion in the left M1 segment.",
  "Can you see the patient on the video cart now?",
].join(" ");

const r = await fetch(
  `https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`,
  {
    method: "POST",
    headers: { "xi-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({ text: script, model_id: "eleven_multilingual_v2" }),
  },
);
if (!r.ok) {
  console.error("ElevenLabs error", r.status);
  process.exit(1);
}
await writeFile(out, Buffer.from(await r.arrayBuffer()));
console.log("Wrote", out, "- upload it with 'Upload consult audio' in the Encounter tab.");
