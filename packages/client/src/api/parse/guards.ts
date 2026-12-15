import type { ParseResult } from "@rearview/shared";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
): value is T {
  return allowed.some((item) => item === value);
}

export function fail<T>(error: string): ParseResult<T> {
  return { ok: false, error };
}

export function parseList<T>(
  value: unknown,
  what: string,
  parseItem: (item: unknown) => ParseResult<T>,
): ParseResult<T[]> {
  if (!Array.isArray(value)) return fail(`summary ${what} is not a list`);
  const items: T[] = [];
  for (const item of value) {
    const parsed = parseItem(item);
    if (!parsed.ok) return parsed;
    items.push(parsed.value);
  }
  return { ok: true, value: items };
}
