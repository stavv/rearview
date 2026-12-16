import { describe, expect, it } from "vitest";
import { parseJsonReply } from "../../src/ai/json-reply";

describe("parseJsonReply", () => {
  it("returns an already parsed reply as it is", () => {
    const value = { items: [] };
    expect(parseJsonReply(value)).toBe(value);
  });

  it("parses a plain JSON string", () => {
    expect(parseJsonReply(' {"items":[]} ')).toEqual({ items: [] });
  });

  it("parses JSON inside a code fence, with or without a language", () => {
    expect(parseJsonReply('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonReply("```\n[1,2]\n```")).toEqual([1, 2]);
  });

  it("throws when the reply is not JSON", () => {
    expect(() => parseJsonReply("Here is the overview: none.")).toThrow();
  });
});
