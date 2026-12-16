export function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

export function error(message: string, status: number): Response {
  return json({ error: message }, status);
}

/** A page that isn't in the client build: plain text, so a browser shows it. */
export const pageNotFound = (): Response =>
  new Response("Not found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });

/** Someone else's encounter answers exactly like one that doesn't exist. */
export const notFound = (): Response => error("Not found", 404);
