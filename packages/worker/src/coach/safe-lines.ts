/**
 * Universal safe lines: safety advice that needs no law behind it. When no corpus section
 * covers a turn, these are the only lines the LLM may choose, by ID; it never writes them.
 */
export const SAFE_LINES = {
  calm: "Stay calm, keep your hands visible, and avoid sudden moves.",
  no_resist:
    "Don't physically resist, even if something seems wrong. A lawyer can challenge it later.",
  short_answers: "Speak slowly and politely, and keep your answers short.",
} as const;

export type SafeLineId = keyof typeof SAFE_LINES;

export const SAFE_LINE_IDS = Object.keys(SAFE_LINES).filter(
  (id): id is SafeLineId => id in SAFE_LINES,
);
