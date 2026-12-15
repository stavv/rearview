/** Extracts the token from `Authorization: Bearer <token>`. */
export function bearerToken(request: Request): string | null {
  const match = request.headers
    .get("authorization")
    ?.match(/^Bearer\s+(\S+)$/i);
  return match?.[1] ?? null;
}
