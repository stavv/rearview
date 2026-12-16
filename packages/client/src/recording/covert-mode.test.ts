import { describe, expect, it } from "vitest";
import { clearCovertMode, isCovertMode, setCovertMode } from "./covert-mode";

function memoryStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}

describe("covert mode", () => {
  it("is on by default", () => {
    expect(isCovertMode(memoryStorage())).toBe(true);
  });

  it("remembers off and on, and is on again after clearing", () => {
    const storage = memoryStorage();
    setCovertMode(storage, false);
    expect(isCovertMode(storage)).toBe(false);
    setCovertMode(storage, true);
    expect(isCovertMode(storage)).toBe(true);
    setCovertMode(storage, false);
    clearCovertMode(storage);
    expect(isCovertMode(storage)).toBe(true);
  });
});
