import { seedHospitals } from "../../src/data";
import { buildIngestPrompt, ingestMetaSchema, toImportBundle } from "../../src/agent/guideIngest";
import { bedrockReady, converse, docName, guard, json, safeError } from "../lib/common";

// POST multipart: file (pdf | txt | md), hospitalId, name, timezone, version
export default async (req: Request): Promise<Response> => {
  const blocked = guard(req, 4_500_000);
  if (blocked) return blocked;
  const missing = bedrockReady();
  if (missing) return json(503, { error: `Bedrock not configured (${missing}).` });
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return json(400, { error: "Attach a guide file." });
    const meta = ingestMetaSchema.safeParse({
      hospitalId: form.get("hospitalId"),
      name: form.get("name"),
      timezone: form.get("timezone"),
      version: form.get("version"),
      sourceName: file.name.slice(0, 200),
    });
    if (!meta.success) return json(400, { error: "Check hospital id, name, timezone and version." });
    try {
      Intl.DateTimeFormat("en-US", { timeZone: meta.data.timezone });
    } catch {
      return json(400, { error: "Timezone must be an IANA zone like America/Chicago." });
    }
    const canonical = [...new Set(seedHospitals.flatMap((h) => h.fields.map((f) => f.field)))];
    const isPdf = /\.pdf$/i.test(file.name) || file.type === "application/pdf";
    const bytes = new Uint8Array(await file.arrayBuffer());
    const text = isPdf ? undefined : new TextDecoder().decode(bytes);
    const modelText = await converse(buildIngestPrompt(canonical), [
      isPdf
        ? { document: { format: "pdf", name: docName(file.name), source: { bytes } } }
        : { text: "GUIDE DOCUMENT:\n" + text!.slice(0, 200_000) },
      { text: "Extract every guide field now. JSON only." },
    ], 8000);
    const result = toImportBundle(modelText, meta.data, text);
    return json(200, result);
  } catch (e) {
    return safeError(e);
  }
};

export const config = { path: "/api/agent/ingest" };
