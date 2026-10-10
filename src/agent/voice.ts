import { type Context, type Result } from "../domain";
import { type TranscriptBatch, validateTranscriptBatch } from "../transcript";

/**
 * Voice-in: speech-to-text output (ElevenLabs Scribe) becomes *draft*
 * caselog facts. Extraction is a small deterministic grammar, not a model,
 * so it is predictable and testable. Drafts still require the doctor to
 * approve each one, and they can never touch charge / confirmation gates
 * (the transcript schema forbids those fields).
 */
type Draft = TranscriptBatch["candidates"][number];

const NEG = /\b(no|not|without|negative for|no evidence of|ruled out|absent)\b/i;
const HISTORICAL = /\b(previous|prior|history of|last (year|month|week)|old)\b/i;

function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Returns the assertion for a mention, or undefined when it must be skipped. */
function assertionFor(sentence: string, mention: RegExp): "affirmed" | "negated" | undefined {
  if (sentence.endsWith("?") || HISTORICAL.test(sentence)) return undefined;
  const at = sentence.search(mention);
  if (at < 0) return undefined;
  // negation cue in the same clause, before the mention
  const clause = sentence.slice(0, at).split(/[,;:]| but | however /i).pop() || "";
  if (NEG.test(clause)) return "negated";
  // An affirmation needs an explicit finding verb; "check for LVO" is not a finding.
  return AFFIRM.test(sentence) ? "affirmed" : undefined;
}
const AFFIRM =
  /\b(shows?|showed|showing|has|have|there is|there's|confirms?|confirmed|positive for|present|seen|identified|found|done|completed|performed|finished|resulted|is back|came back)\b/i;

export function extractDrafts(text: string, occurredAt: string): Draft[] {
  const found = new Map<string, Draft[]>();
  const push = (d: Draft) =>
    found.set(d.fieldId, [...(found.get(d.fieldId) || []), d]);
  for (const s of sentences(text).slice(0, 400)) {
    const lvo = /\b(large vessel occlusion|LVO)\b/i;
    const a = assertionFor(s, lvo);
    if (a)
      push({
        id: "stt-lvo-" + found.size,
        fieldId: "lvo_present",
        value: a === "affirmed",
        speaker: "hospital_provider",
        quote: s.slice(0, 1000),
        assertion: a,
        occurredAt,
      });
    const cta = /\b(CTA|CT angiogra(m|phy))\b/i;
    if (/\b(done|completed|performed|finished|back|resulted)\b/i.test(s) || NEG.test(s)) {
      const b = assertionFor(s, cta);
      if (b)
        push({
          id: "stt-cta-" + found.size,
          fieldId: "cta_done",
          value: b === "affirmed",
          speaker: "hospital_provider",
          quote: s.slice(0, 1000),
          assertion: b,
          occurredAt,
        });
    }
    if (/\blast (known|seen) well\b/i.test(s) && !s.endsWith("?")) {
      if (/\b(unknown|not known|don'?t know|unclear|no one knows)\b/i.test(s))
        push({
          id: "stt-lkw-" + found.size,
          fieldId: "last_known_well_status",
          value: "Unknown",
          speaker: "hospital_provider",
          quote: s.slice(0, 1000),
          assertion: "explicit_unknown",
          occurredAt,
        });
      // Speech-to-text often writes times as words ("six thirty", "noon").
      else if (
        /\b(at|was|around|about)\b.*(\d|\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|noon|midnight)\b)/i.test(
          s,
        )
      )
        push({
          id: "stt-lkw-" + found.size,
          fieldId: "last_known_well_status",
          value: "Known",
          speaker: "hospital_provider",
          quote: s.slice(0, 1000),
          assertion: "affirmed",
          occurredAt,
        });
    }
  }
  const out: Draft[] = [];
  for (const drafts of found.values()) {
    // Contradictory statements about the same fact are left for the doctor,
    // not auto-reconciled. Repeated agreeing statements keep the latest one.
    const values = new Set(drafts.map((d) => JSON.stringify(d.value)));
    if (values.size === 1) out.push(drafts[drafts.length - 1]);
  }
  return out;
}

export function batchFromTranscript(
  text: string,
  c: Context,
  sourceId: string,
): TranscriptBatch | { none: string } {
  const candidates = extractDrafts(text, c.instant);
  if (!candidates.length)
    return {
      none: "No supported caselog facts (LVO, CTA done, last known well) were stated clearly. Nothing was drafted.",
    };
  return validateTranscriptBatch(
    {
      encounterId: c.id,
      hospitalId: c.hospitalId,
      guideVersion: c.guideVersion,
      revision: c.revision,
      sourceId,
      receivedAt: new Date().toISOString(),
      synthetic: true,
      candidates,
    },
    c,
  );
}

/**
 * Voice-out: only hard stops are spoken. Info and advisory stay silent on
 * purpose; audio is the most interruptive channel, so it is reserved for
 * what blocks completion. Returns text to speak for results not yet spoken.
 */
export function speakableHardStops(
  results: Result[],
  alreadySpoken: Set<string>,
  hospitalName: string,
): string[] {
  return results
    .filter((r) => r.tier === "hard_stop" || r.blocksCompletion)
    .filter((r) => !alreadySpoken.has(r.id + "|" + r.message))
    .map((r) => {
      alreadySpoken.add(r.id + "|" + r.message);
      return `${hospitalName}. Required before sign off: ${r.title}. ${r.message}`.slice(0, 600);
    });
}
