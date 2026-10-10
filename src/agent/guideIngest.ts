import { z } from "zod";

/**
 * Guide ingester: turns an unfamiliar hospital guide (PDF or text) into the
 * app's existing import JSON. The model only *extracts*; it never decides
 * guidance. Output still goes through previewImport() and a human Activate.
 *
 * Hallucination controls:
 *  - hospital id, name, timezone and version come from the person, not the model
 *  - every field must carry a verbatim quote; for text input the quote must
 *    appear in the source text or the field is dropped and reported
 *  - verification dates are only kept if the quote/document states them
 */
export type IngestMeta = {
  hospitalId: string;
  name: string;
  timezone: string;
  version: string;
  sourceName: string;
};

export const ingestMetaSchema = z
  .object({
    hospitalId: z.string().regex(/^[A-Za-z0-9._-]{2,40}$/),
    name: z.string().min(2).max(200),
    timezone: z.string().min(3).max(60),
    version: z.string().min(1).max(100),
    sourceName: z.string().min(1).max(200),
  })
  .strict();

const extractedSchema = z.object({
  fields: z
    .array(
      z.object({
        field: z.string().min(1).max(200),
        value: z.string().min(1).max(12000),
        quote: z.string().min(1).max(12000),
        page: z.union([z.number().int().positive(), z.null()]).optional(),
        lastVerified: z
          .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.null()])
          .optional(),
      }),
    )
    .max(500),
});

export function buildIngestPrompt(canonicalFields: string[]): string {
  return [
    "You extract hospital workflow rules from a synthetic teleneurology site guide.",
    "Return ONLY a JSON object: {\"fields\":[{\"field\",\"value\",\"quote\",\"page\",\"lastVerified\"}]}.",
    "Rules:",
    "- One entry per distinct guide field / rule in the document.",
    "- If a field matches one of these canonical names, use the canonical name exactly: " +
      canonicalFields.join("; ") +
      ".",
    "- Otherwise use the document's own label for the field.",
    "- value: the rule as written, lightly cleaned. Keep schedules, hours, days, phone/extension and named people/roles exactly.",
    "- quote: the exact verbatim text from the document that supports the value. Never paraphrase the quote.",
    "- page: the page number if known, else null.",
    "- lastVerified: YYYY-MM-DD only if the document states a verification/review date for that field or the whole guide; else null. Never guess.",
    "- Do not add medical advice, defaults or fields that are not in the document.",
    "- If the document says a service is not available, record that as the value (e.g. \"No\").",
  ].join("\n");
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();

function firstJsonObject(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Model returned no JSON.");
  return JSON.parse(text.slice(start, end + 1));
}

export type IngestResult = {
  hospital: {
    id: string;
    name: string;
    timezone: string;
    version: string;
    fields: Record<string, unknown>[];
  };
  dropped: { field: string; reason: string }[];
  notes: string[];
};

/**
 * Convert model output into the import contract. `sourceText` is the plain
 * text of the uploaded guide when available (text uploads); PDFs are marked as
 * quote-unverified and must be checked by a person in the preview step.
 */
export function toImportBundle(
  modelText: string,
  meta: IngestMeta,
  sourceText?: string,
): IngestResult {
  const m = ingestMetaSchema.parse(meta);
  const parsed = extractedSchema.parse(firstJsonObject(modelText));
  const haystack = sourceText ? norm(sourceText) : undefined;
  const seen = new Set<string>();
  const dropped: IngestResult["dropped"] = [];
  const fields: Record<string, unknown>[] = [];
  parsed.fields.forEach((f, i) => {
    const key = norm(f.field);
    if (seen.has(key)) {
      dropped.push({ field: f.field, reason: "duplicate field in extraction" });
      return;
    }
    if (haystack && !haystack.includes(norm(f.quote))) {
      dropped.push({ field: f.field, reason: "quote not found in source text" });
      return;
    }
    // A verification date is only kept when the document itself contains it.
    const verified =
      f.lastVerified && (!haystack || haystack.includes(f.lastVerified))
        ? f.lastVerified
        : undefined;
    seen.add(key);
    fields.push({
      id: `${m.hospitalId}:guide:ai-${i}`,
      hospitalId: m.hospitalId,
      field: f.field,
      raw: f.value,
      sourceKind: "guide",
      version: m.version,
      ...(verified ? { lastVerified: verified } : {}),
      sourceName: m.sourceName,
      locator:
        (f.page ? `p${f.page} · ` : "") +
        f.field +
        (haystack ? " · quote verified" : " · AI extracted, verify quote"),
      extractionQuote: f.quote,
      extractedBy: "bedrock-guide-ingester",
    });
  });
  const notes = [
    haystack
      ? "Every kept field's quote was found verbatim in the uploaded text."
      : "PDF input: quotes could not be machine-verified. Check each field against the document before activating.",
    "Missing verification dates stay unknown; they are never defaulted.",
  ];
  return {
    hospital: {
      id: m.hospitalId,
      name: m.name,
      timezone: m.timezone,
      version: m.version,
      fields,
    },
    dropped,
    notes,
  };
}
