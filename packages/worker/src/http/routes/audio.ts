import { audioKey } from "../../config";
import { notFound } from "../responses";

/** GET: one stored window as audio/wav. R2 is never public; this is the only way to read it. */
export async function getAudio(
  env: Env,
  uid: string,
  encounterId: string,
  seq: number,
): Promise<Response> {
  if (!(await env.ENCOUNTER_SESSION.getByName(encounterId).ownedBy(uid)))
    return notFound();
  const object = await env.AUDIO.get(audioKey(encounterId, seq));
  if (object === null) return notFound();
  return new Response(object.body, {
    headers: {
      "content-type": "audio/wav",
      "cache-control": "private, max-age=3600",
      etag: object.httpEtag,
    },
  });
}
