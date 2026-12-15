/**
 * Deletes every stop of the user (open ones too), then the list. Each stop is deleted before
 * it leaves the list, so a failure part way leaves the rest listed and a retry finishes the job.
 */
export async function deleteAccount(env: Env, uid: string): Promise<Response> {
  const account = env.USER_ACCOUNT.getByName(uid);
  for (const id of await account.allStopIds()) {
    const result = await env.ENCOUNTER_SESSION.getByName(id).deleteStop(uid, {
      force: true,
    });
    // not_found: already deleted, or never created; either way nothing is left to delete.
    if (!result.ok && result.reason !== "not_found") {
      throw new Error(`Stop ${id} was not deleted: ${result.reason}`);
    }
    await account.removeStop(id);
  }
  return new Response(null, { status: 204 });
}
