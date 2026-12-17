# Corpus rules

Each folder here is one jurisdiction's corpus (`corpus.json`) and its checked sources (`SOURCES.md`).
The format is checked by `packages/worker/src/corpus/parse.ts`.

## Writing a section

- Use only real, citable law. Put every source the text relies on in `source`, and add a line to `SOURCES.md` with the URL and the date you checked it.
- Write in Simplified English, in 1–3 short sentences: what the law says and what the driver can say or do.
- **No "stay calm" or "keep your hands visible" reminders.** Don't write "calmly", "stay calm", "move slowly" or "keep your hands visible" in a section. The app gives this reminder once, in its start and failure lines. Speak about safety only where it is the point of the section, for example "don't physically resist" a search.
- Tags are the words an officer or driver would really say ("can i see your phone"). Avoid short tags that match normal speech about other things (for example "visa" or "ice").
- Add a retrieval test for each new section in `packages/worker/test/corpus/corpus-content.test.ts`.
