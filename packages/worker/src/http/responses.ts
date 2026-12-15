export function json(body: unknown, status: number): Response {
  return Response.json(body, { status });
}

export function error(message: string, status: number): Response {
  return json({ error: message }, status);
}

/** Someone else's encounter answers exactly like one that doesn't exist. */
export const notFound = (): Response => error("Not found", 404);
