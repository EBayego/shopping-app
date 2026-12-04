export type Environment = "development" | "staging" | "production";
export type Variables = Readonly<Record<string, string | undefined>>;
export interface Target {
  environment: Environment;
  url: string;
  key: string;
}

export function readTarget(args: readonly string[], env: Variables): Target {
  if (
    args.length !== 2 ||
    args[0] !== "--environment" ||
    !["development", "staging", "production"].includes(args[1] ?? "")
  )
    throw new Error("Indica --environment development|staging|production.");
  const environment = args[1] as Environment;
  if (env.APP_ENV !== environment)
    throw new Error("APP_ENV no coincide con el entorno solicitado.");
  const value = env.SUPABASE_URL?.trim();
  const expected = env.PREMIUM_EXPECTED_SUPABASE_URL?.trim();
  if (!value || !expected || value !== expected)
    throw new Error(
      "SUPABASE_URL debe coincidir exactamente con PREMIUM_EXPECTED_SUPABASE_URL.",
    );
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/" ||
    (environment !== "development" && (url.protocol !== "https:" || local)) ||
    (url.protocol !== "https:" &&
      !(environment === "development" && local && url.protocol === "http:"))
  )
    throw new Error("El destino de Supabase no es válido para este entorno.");
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!key) throw new Error("Falta SUPABASE_SERVICE_ROLE_KEY (solo servidor).");
  return { environment, url: url.origin, key };
}
export function readPolicy(env: Variables, target: Target) {
  if (
    env.PREMIUM_ENFORCEMENT_ENABLED !== "true" &&
    env.PREMIUM_ENFORCEMENT_ENABLED !== "false"
  )
    throw new Error(
      "PREMIUM_ENFORCEMENT_ENABLED debe ser true o false; no se ha publicado ningún cambio.",
    );
  const enabled = env.PREMIUM_ENFORCEMENT_ENABLED === "true";
  const billingEnvironment = env.BILLING_ENVIRONMENT;
  if (
    billingEnvironment !==
    (target.environment === "production" ? "production" : "sandbox")
  )
    throw new Error(
      "BILLING_ENVIRONMENT debe ser production en producción y sandbox en desarrollo/staging.",
    );
  const limitText = env.PREMIUM_AI_MONTHLY_LIMIT ?? "50";
  const monthlyLimit = Number(limitText);
  if (
    !/^\d+$/.test(limitText) ||
    !Number.isInteger(monthlyLimit) ||
    monthlyLimit < 1 ||
    monthlyLimit > 10000
  )
    throw new Error(
      "PREMIUM_AI_MONTHLY_LIMIT debe ser un entero entre 1 y 10000.",
    );
  if (enabled && env.PREMIUM_BILLING_READY !== "true")
    throw new Error(
      "Antes de activar cobros confirma productos, credenciales y pruebas sandbox con PREMIUM_BILLING_READY=true.",
    );
  return {
    enabled,
    monthly_limit: monthlyLimit,
    billing_environment: billingEnvironment,
  };
}
async function post(
  target: Target,
  path: string,
  body: unknown,
  request: typeof fetch,
): Promise<unknown> {
  const response = await request(`${target.url}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: target.key,
      Authorization: `Bearer ${target.key}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok)
    throw new Error(
      `El servidor rechazó la operación (${response.status}). Revisa la configuración del entorno.`,
    );
  return await response.json();
}
export async function publishPolicy(
  target: Target,
  policy: ReturnType<typeof readPolicy>,
  request: typeof fetch = fetch,
) {
  const published = await post(
    target,
    "/rest/v1/rpc/publish_premium_policy",
    policy,
    request,
  );
  const current = await post(
    target,
    "/rest/v1/rpc/get_premium_policy",
    {},
    request,
  );
  if (
    typeof current !== "object" ||
    current === null ||
    !("version" in current) ||
    typeof published !== "object" ||
    published === null ||
    !("version" in published) ||
    !("enforcement_enabled" in current) ||
    current.enforcement_enabled !== policy.enabled ||
    !("monthly_ai_limit" in current) ||
    current.monthly_ai_limit !== policy.monthly_limit ||
    !("billing_environment" in current) ||
    current.billing_environment !== policy.billing_environment ||
    current.version !== published.version
  )
    throw new Error(
      "No se pudo confirmar la política publicada. Comprueba el estado del servidor antes de reintentar.",
    );
  return {
    environment: target.environment,
    destination: target.url,
    enabled: policy.enabled,
    version: current.version,
  };
}
export async function repairBilling(
  target: Target,
  request: typeof fetch = fetch,
) {
  return post(
    target,
    "/functions/v1/billing-reconcile",
    { repair: true },
    request,
  );
}
