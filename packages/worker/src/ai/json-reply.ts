/**
 * The JSON in a model reply. Workers AI returns an object when the reply is pure JSON, and a
 * string otherwise; a string may be wrapped in a Markdown code fence. Throws if it isn't JSON.
 */
export function parseJsonReply(response: unknown): unknown {
  if (typeof response !== "string") return response;
  const text = response.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  return JSON.parse(fenced?.[1] ?? text);
}
