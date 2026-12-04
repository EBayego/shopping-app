import {
  publishPolicy,
  readPolicy,
  readTarget,
  repairBilling,
} from "./config.js";

try {
  const [action, ...args] = process.argv.slice(2);
  const target = readTarget(args, process.env);
  if (action === "configure")
    console.info(await publishPolicy(target, readPolicy(process.env, target)));
  else if (action === "reconcile") console.info(await repairBilling(target));
  else throw new Error("Usa configure o reconcile.");
} catch (error) {
  // Never print raw fetch errors; they may include authorization headers or URLs.
  console.error(
    error instanceof Error && error.name !== "TypeError"
      ? error.message
      : "No se pudo contactar con el servidor de compras.",
  );
  process.exitCode = 1;
}
