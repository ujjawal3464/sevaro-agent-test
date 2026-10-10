import { z } from "zod";
import { buildRoutePrompt, parseRoute } from "../../src/agent/questionRoute";
import { bedrockReady, converse, guard, json, safeError } from "../lib/common";

const body = z
  .object({
    question: z.string().min(2).max(500),
    fields: z.array(z.string().min(1).max(200)).min(1).max(500),
  })
  .strict();

// POST {question, fields} -> {field | null}. The model only picks a field name.
export default async (req: Request): Promise<Response> => {
  const blocked = guard(req, 100_000);
  if (blocked) return blocked;
  const missing = bedrockReady();
  if (missing) return json(503, { error: `Bedrock not configured (${missing}).` });
  try {
    const parsed = body.safeParse(await req.json());
    if (!parsed.success) return json(400, { error: "Invalid question payload." });
    const { question, fields } = parsed.data;
    const text = await converse(
      "You map a question to one field name from a list. JSON only.",
      [{ text: buildRoutePrompt(question, fields) }],
      100,
    );
    return json(200, { field: parseRoute(text, fields) ?? null });
  } catch (e) {
    return safeError(e);
  }
};

export const config = { path: "/api/agent/route" };
