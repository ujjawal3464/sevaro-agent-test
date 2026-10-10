/**
 * Free-text question routing. The deterministic resolver always runs first.
 * Only when it cannot match a field does the model get asked ONE thing:
 * which of this hospital's existing guide fields the question is about.
 * The model never writes the answer; the engine answers with citations.
 */
export function buildRoutePrompt(question: string, fields: string[]): string {
  return [
    "A teleneurologist asked a question about one hospital's workflow guide.",
    "Pick the single guide field that answers it, from this exact list:",
    ...fields.map((f) => "- " + f),
    "",
    'Return ONLY JSON: {"field": "<exact name from the list>"} or {"field": null} if none fits.',
    "Do not answer the question.",
    "",
    "Question: " + question.slice(0, 500),
  ].join("\n");
}

export function parseRoute(modelText: string, allowed: string[]): string | undefined {
  const match = modelText.match(/\{[\s\S]*\}/);
  if (!match) return undefined;
  try {
    const v = JSON.parse(match[0]) as { field?: unknown };
    return typeof v.field === "string" && allowed.includes(v.field)
      ? v.field
      : undefined;
  } catch {
    return undefined;
  }
}
