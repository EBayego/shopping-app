import { createClient } from "npm:@supabase/supabase-js@2.112.2";
import { VoiceHttpError, type VoiceDependencies } from "./voice-http.ts";

const actors = new WeakMap<
  Request,
  { reserve: (requestId: string, inputHash: string) => Promise<void> }
>();

function checkAccessError(error: { code?: string; message: string }): never {
  const status = /^PT(403|409|429|503)$/.test(error.code ?? "")
    ? Number(error.code!.slice(2))
    : 503;
  throw new VoiceHttpError(
    status,
    status === 503
      ? "No se pudo comprobar el acceso a IA. Reintenta."
      : error.message,
    status === 403
      ? "PREMIUM_REQUIRED"
      : status === 429
        ? "AI_QUOTA_EXHAUSTED"
        : status === 409
          ? "REQUEST_ALREADY_SENT"
          : "ACCESS_UNAVAILABLE",
  );
}

export const voiceDependencies: VoiceDependencies = {
  env: (name) => Deno.env.get(name),
  fetch: globalThis.fetch,
  async authorize(request) {
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !key)
      throw new VoiceHttpError(503, "El servicio AI no está configurado.");
    const client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input, init) =>
          fetch(input, { ...init, signal: AbortSignal.timeout(10_000) }),
      },
    });
    const token = request.headers
      .get("authorization")
      ?.replace(/^Bearer /i, "");
    if (!token)
      throw new VoiceHttpError(401, "Inicia sesión para utilizar AI.");
    const { data, error } = await client.auth.getUser(token);
    // SessionProvider/ensureAnonymousSession creates authenticated anonymous sessions.
    // Preserve that existing access model: getUser validates their JWT too, and the
    // service-only atomic quota below applies per user AND globally to paid calls.
    if (error || !data.user)
      throw new VoiceHttpError(401, "Inicia sesión para utilizar AI.");
    const access = await client.rpc("assert_voice_ai_access", {
      actor_id: data.user.id,
    });
    if (access.error) checkAccessError(access.error);
    const actorId = data.user.id;
    actors.set(request, {
      reserve: async (requestId, inputHash) => {
        const result = await client.rpc("reserve_premium_voice_request", {
          actor_id: actorId,
          request_id: requestId,
          input_hash: inputHash,
        });
        if (result.error) checkAccessError(result.error);
      },
    });
    const quota = await client.rpc("consume_voice_ai_quota", {
      actor_id: data.user.id,
      operation: "extract",
    });
    if (quota.error)
      throw new VoiceHttpError(
        503,
        "No se pudo comprobar el límite de AI. Revisa las migraciones del servidor.",
      );
    if (quota.data !== true)
      throw new VoiceHttpError(
        429,
        "Has alcanzado el límite temporal de AI. Puedes usar el modo local o intentarlo más tarde.",
      );
  },
  async reserveExtraction(request, requestId, transcript) {
    const actor = actors.get(request);
    if (!actor)
      throw new VoiceHttpError(401, "Inicia sesión para utilizar AI.");
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(transcript),
    );
    const inputHash = Array.from(new Uint8Array(digest), (value) =>
      value.toString(16).padStart(2, "0"),
    ).join("");
    await actor.reserve(requestId, inputHash);
  },
};
