import { it, expect, beforeEach, describe } from "vitest";
import { seedHospitals } from "../src/data";
import { freshContext, type Result } from "../src/domain";
import { previewImport } from "../src/imports";
import { toImportBundle } from "../src/agent/guideIngest";
import { buildRoutePrompt, parseRoute } from "../src/agent/questionRoute";
import { batchFromTranscript, extractDrafts, speakableHardStops } from "../src/agent/voice";
import { approvedTranscriptValues } from "../src/transcript";
import { guard } from "../netlify/lib/common";

const meta = {
  hospitalId: "ORBIT-77",
  name: "Fictional Pine Hollow Hospital",
  timezone: "America/Denver",
  version: "ai-v1",
  sourceName: "pine-hollow.txt",
};
const guideText = `Pine Hollow site guide. Reviewed 2026-02-10.
LVO Protocol: Not thrombectomy capable. ED provider activates transfer center to Fictional Summit Stroke Center.
CT Perfusion: No.
Interpreter connection procedure: Call fictional language desk SYN-901.`;

it("ingester keeps only quotes found in the source and feeds the existing import preview", () => {
  const model = JSON.stringify({
    fields: [
      { field: "LVO Protocol", value: "Not thrombectomy capable. ED provider activates transfer center to Fictional Summit Stroke Center.", quote: "ED provider activates transfer center to Fictional Summit Stroke Center.", page: null, lastVerified: "2026-02-10" },
      { field: "CT Perfusion", value: "No", quote: "CT Perfusion: No.", lastVerified: null },
      { field: "Interpreter connection procedure", value: "Call fictional language desk SYN-901", quote: "Call fictional language desk SYN-901." },
      { field: "EEG", value: "24/7", quote: "EEG available 24/7" }, // invented by the model
      { field: "CT Perfusion", value: "Yes", quote: "CT Perfusion: No." }, // duplicate
      { field: "MRI", value: "Yes", quote: "Interpreter connection procedure", lastVerified: "2025-01-01" }, // date not in doc
    ],
  });
  const r = toImportBundle("Here you go:\n" + model, meta, guideText);
  expect(r.hospital.fields.map((f) => f.field)).toEqual([
    "LVO Protocol",
    "CT Perfusion",
    "Interpreter connection procedure",
    "MRI",
  ]);
  expect(r.dropped.map((d) => d.field)).toEqual(["EEG", "CT Perfusion"]);
  const mri = r.hospital.fields.find((f) => f.field === "MRI")!;
  expect(mri.lastVerified).toBeUndefined(); // never invented
  expect(r.hospital.fields[0].lastVerified).toBe("2026-02-10");
  const preview = previewImport(JSON.stringify(r.hospital), "json");
  expect(preview.errors).toEqual([]);
  expect(preview.hospitals[0].id).toBe("ORBIT-77");
});

it("ingester refuses model-supplied identity and malformed output", () => {
  expect(() => toImportBundle("no json here", meta, guideText)).toThrow();
  expect(() => toImportBundle('{"fields":[]}', { ...meta, hospitalId: "bad id!" }, guideText)).toThrow();
});

it("PDF extractions are marked unverified instead of trusted", () => {
  const r = toImportBundle(
    JSON.stringify({ fields: [{ field: "CT Perfusion", value: "No", quote: "CT Perfusion: No.", page: 3 }] }),
    { ...meta, sourceName: "guide.pdf" },
  );
  expect(String(r.hospital.fields[0].locator)).toContain("verify quote");
  expect(r.notes[0]).toMatch(/could not be machine-verified/);
});

it("router accepts only a field from the hospital's own list", () => {
  const fields = ["Thrombolytic Mix Model", "EEG"];
  expect(buildRoutePrompt("who mixes the clot buster?", fields)).toContain("- EEG");
  expect(parseRoute('{"field":"Thrombolytic Mix Model"}', fields)).toBe("Thrombolytic Mix Model");
  expect(parseRoute('{"field":"Pharmacy hours"}', fields)).toBeUndefined();
  expect(parseRoute("garbage", fields)).toBeUndefined();
  expect(parseRoute('{"field":null}', fields)).toBeUndefined();
});

it("voice drafts handle negation, questions, history and contradictions conservatively", () => {
  const at = "2026-03-18T00:30:00Z";
  const pick = (t: string) =>
    Object.fromEntries(extractDrafts(t, at).map((d) => [d.fieldId, d.value]));
  expect(pick("The CTA is done. It shows a large vessel occlusion in the left M1.")).toEqual({
    cta_done: true,
    lvo_present: true,
  });
  expect(pick("CTA completed, no large vessel occlusion seen.")).toEqual({
    cta_done: true,
    lvo_present: false,
  });
  expect(pick("Is there an LVO? We should check for LVO.")).toEqual({});
  expect(pick("She had a prior LVO last year.")).toEqual({});
  expect(pick("Last known well was at about six thirty this evening.")).toEqual({
    last_known_well_status: "Known",
  });
  expect(pick("Last known well is unknown, family found her this morning.")).toEqual({
    last_known_well_status: "Unknown",
  });
  // contradictory statements are left for the doctor
  expect(pick("CTA shows an LVO. Correction, there is no LVO.")).toEqual({});
});

it("voice batch binds to the encounter and still needs per-fact approval", () => {
  const h = seedHospitals.find((x) => x.id === "SYN-006")!;
  const c = freshContext(h);
  const b = batchFromTranscript("CTA is back and shows an LVO.", c, "elevenlabs-scribe:test");
  if ("none" in b) throw new Error("expected drafts");
  expect(() => approvedTranscriptValues(b, c, [])).toThrow();
  const lvoId = b.candidates.find((x) => x.fieldId === "lvo_present")!.id;
  expect(approvedTranscriptValues(b, c, [lvoId])).toEqual({
    lvo_present: { state: "known", value: true },
  });
  expect("none" in batchFromTranscript("Good evening, can you hear me?", c, "x")).toBe(true);
});

it("only hard stops are spoken, once each", () => {
  const base = { hospitalId: "SYN-001", version: "v", flags: [], citations: [], rationale: "", effectiveInstant: "", missingRequirements: [], primaryStatus: "answered" } as const;
  const results = [
    { ...base, id: "a", title: "Video Eval Location", message: "Patient room", tier: "info", blocksCompletion: false },
    { ...base, id: "b", title: "LVO Protocol", message: "Transfer", tier: "advisory", blocksCompletion: false },
    { ...base, id: "c", title: "Charge Entry", message: "Record encounter charge.", tier: "hard_stop", blocksCompletion: true },
  ] as unknown as Result[];
  const spoken = new Set<string>();
  const first = speakableHardStops(results, spoken, "Cedar Ridge");
  expect(first).toHaveLength(1);
  expect(first[0]).toContain("Charge Entry");
  expect(speakableHardStops(results, spoken, "Cedar Ridge")).toHaveLength(0);
});

describe("server guard", () => {
  beforeEach(() => {
    process.env.AGENT_DEMO_TOKEN = "demo-pass";
  });
  const req = (h: Record<string, string>, method = "POST") =>
    new Request("https://x/api", { method, headers: h });
  it("requires POST, passcode and synthetic-data confirmation", () => {
    expect(guard(req({}, "GET"), 10)!.status).toBe(405);
    expect(guard(req({ "x-synthetic-data": "true" }), 10)!.status).toBe(401);
    expect(guard(req({ "x-agent-token": "demo-pass" }), 10)!.status).toBe(400);
    expect(
      guard(req({ "x-agent-token": "demo-pass", "x-synthetic-data": "true", "content-length": "999" }), 10)!.status,
    ).toBe(413);
    expect(guard(req({ "x-agent-token": "demo-pass", "x-synthetic-data": "true" }), 10)).toBeUndefined();
  });
});
