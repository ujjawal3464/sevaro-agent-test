import { z } from "zod";
import {
  type Context,
  type Event,
  type Hospital,
  type Known,
  type Result,
  type Step,
  freshContext,
  registry,
  steps,
} from "../domain";

/**
 * Proposed Sevaro Synapse integration contract.
 *
 * Sevaro has not published a field-event API for the hackathon, so this is the
 * contract we would ask Sevaro to implement (see docs/SEVARO_INTEGRATION.md).
 * Everything inside the companion talks to Synapse only through this file:
 * when Sevaro provides real callbacks, only the transport changes.
 *
 * Privacy: the envelope carries an opaque encounter token, never a patient
 * name, MRN or date of birth. Identity resolution stays inside Synapse.
 */
export const contractVersion = "synapse.event/0.1-proposed" as const;

const knownSchema = z.union([
  z.object({ state: z.literal("known"), value: z.unknown() }).strict(),
  z.object({ state: z.literal("unknown") }).strict(),
  z
    .object({
      state: z.literal("not_applicable"),
      reason: z.string().max(500).optional(),
    })
    .strict(),
]);

// Keys that would indicate patient identity leaking into the guidance layer.
const identityKeys = /^(patient|name|first_?name|last_?name|mrn|dob|birth|ssn|address|phone|email)/i;

export const envelopeSchema = z
  .object({
    contract: z.literal(contractVersion),
    eventId: z.string().min(1).max(100),
    encounterToken: z.string().min(8).max(100),
    hospitalId: z.string().min(1).max(100),
    sequence: z.number().int().positive(),
    type: z.enum([
      "encounter.opened",
      "step.opened",
      "field.changed",
      "field.focused",
      "completion.requested",
    ]),
    occurredAt: z.string().datetime({ offset: true }),
    consultType: z.string().max(60).optional(),
    encounterType: z.string().max(60).optional(),
    step: z.enum(steps).optional(),
    field: z
      .object({ id: z.string().min(1).max(100), value: knownSchema })
      .strict()
      .optional(),
    synthetic: z.literal(true),
  })
  .strict()
  .superRefine((x, ctx) => {
    if (
      (x.type === "field.changed" || x.type === "field.focused") &&
      !x.field
    )
      ctx.addIssue({ code: "custom", message: "Field events need a field." });
    if (x.type === "step.opened" && !x.step)
      ctx.addIssue({ code: "custom", message: "step.opened needs a step." });
    if (x.field && identityKeys.test(x.field.id))
      ctx.addIssue({
        code: "custom",
        message: "Patient identity fields are not accepted by the guidance layer.",
      });
  });
export type SynapseEnvelope = z.infer<typeof envelopeSchema>;

/** Fields this hospital's guide can reason about: built-in plus imported mappings. */
export function acceptedFieldIds(h: Hospital): Set<string> {
  return new Set([
    ...registry.map((f) => f.id),
    ...(h.mappings || []).map((m) => m.fieldId),
  ]);
}

/**
 * Translate one Synapse envelope into the engine's internal context + event.
 * Rejects out-of-order, cross-hospital and unknown-field events instead of
 * guessing, so guidance can never be shown against the wrong encounter state.
 */
export function translateEnvelope(
  input: unknown,
  h: Hospital,
  current: Context | undefined,
): { next: Context; event: Event } {
  const env = envelopeSchema.parse(input);
  if (env.hospitalId !== h.id)
    throw new Error("Synapse event is for a different hospital guide.");
  const base: Context =
    env.type === "encounter.opened"
      ? {
          ...freshContext(h),
          id: env.encounterToken,
          instant: new Date(env.occurredAt).toISOString(),
          consultType: env.consultType || "Stroke",
          encounterType: env.encounterType || "Acute",
        }
      : (() => {
          if (!current || current.id !== env.encounterToken)
            throw new Error("No open encounter for this Synapse token.");
          if (env.sequence !== current.revision + 1)
            throw new Error(
              `Out-of-order Synapse event: expected sequence ${current.revision + 1}, got ${env.sequence}.`,
            );
          return current;
        })();
  if (env.type === "encounter.opened" && env.sequence !== 1)
    throw new Error("encounter.opened must be sequence 1.");
  if (env.field && !acceptedFieldIds(h).has(env.field.id))
    throw new Error(`Unknown caselog field "${env.field.id}" for ${h.id}.`);
  const fieldStep = env.field
    ? (registry.find((f) => f.id === env.field!.id)?.step ??
      h.mappings?.find((m) => m.fieldId === env.field!.id)?.step)
    : undefined;
  const step: Step =
    env.type === "completion.requested"
      ? "sign_off"
      : env.step || fieldStep || base.step;
  const next: Context = {
    ...base,
    step,
    instant: new Date(env.occurredAt).toISOString(),
  };
  const type: Event["type"] = {
    "encounter.opened": "encounter_opened",
    "step.opened": "step_changed",
    "field.changed": "field_changed",
    "field.focused": "field_focused",
    "completion.requested": "completion_requested",
  }[env.type] as Event["type"];
  return {
    next,
    event: {
      id: env.eventId,
      encounterId: next.id,
      revision: next.revision + 1,
      type,
      fieldId: env.field?.id,
      value: env.field?.value as Known | undefined,
      occurredAt: next.instant,
    },
  };
}

/** Outbound payload Synapse would render. Citations are ids + locators only. */
export type GuidanceCard = {
  contract: typeof contractVersion;
  encounterToken: string;
  sequence: number;
  resultId: string;
  tier: Result["tier"];
  status: Result["primaryStatus"];
  flags: string[];
  title: string;
  message: string;
  blocksCompletion: boolean;
  anchorField?: string;
  citations: { sourceId: string; field: string; version: string; locator?: string }[];
};
export function toGuidanceCards(c: Context, results: Result[]): GuidanceCard[] {
  return results.map((r) => ({
    contract: contractVersion,
    encounterToken: c.id,
    sequence: c.revision,
    resultId: r.id,
    tier: r.tier,
    status: r.primaryStatus,
    flags: r.flags,
    title: r.title,
    message: r.message,
    blocksCompletion: r.blocksCompletion,
    anchorField: r.anchor,
    citations: r.citations.map((s) => ({
      sourceId: s.id,
      field: s.field,
      version: s.version,
      locator: (s as { locator?: string }).locator,
    })),
  }));
}

/**
 * Mock Synapse host. Plays a scripted, fully synthetic encounter as a stream of
 * contract envelopes, the way the real Synapse caselog would emit them.
 */
export function mockSynapseLvoScript(
  h: Hospital,
  localStart: string,
  token = "enc-" + crypto.randomUUID().slice(0, 12),
): SynapseEnvelope[] {
  const t0 = new Date(localStart).getTime();
  const at = (min: number) => new Date(t0 + min * 60000).toISOString();
  let seq = 0;
  const base = () => ({
    contract: contractVersion,
    eventId: crypto.randomUUID(),
    encounterToken: token,
    hospitalId: h.id,
    sequence: ++seq,
    synthetic: true as const,
  });
  return [
    { ...base(), type: "encounter.opened", occurredAt: at(0), consultType: "Stroke", encounterType: "Acute" },
    { ...base(), type: "step.opened", occurredAt: at(1), step: "history" },
    { ...base(), type: "field.changed", occurredAt: at(2), field: { id: "last_known_well_status", value: { state: "known", value: "Known" } } },
    { ...base(), type: "step.opened", occurredAt: at(4), step: "imaging" },
    { ...base(), type: "field.changed", occurredAt: at(5), field: { id: "cta_done", value: { state: "known", value: true } } },
    { ...base(), type: "field.changed", occurredAt: at(6), field: { id: "lvo_present", value: { state: "known", value: true } } },
    { ...base(), type: "completion.requested", occurredAt: at(9) },
  ];
}
