import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./worker.mjs" with { type: "cf-worker" };

const { COTA_VPC_SERVICE, COTA_PEER_ID, COTA_OWNER_HASH } = process.env;
if (
  [COTA_VPC_SERVICE, COTA_PEER_ID, COTA_OWNER_HASH].some(Boolean) &&
  (!COTA_VPC_SERVICE || !COTA_PEER_ID || !COTA_OWNER_HASH)
)
  throw new Error("Incomplete remote host configuration.");
export default defineConfig({
  worker: {
    name: "cota-studio",
    compatibilityDate: "2026-11-04",
    entrypoint,
    domains: ["entrena.cometapp.org"],
    triggers: [triggers.fetch({ pattern: "app.cometapp.org/cota-sso/*", zone: "cometapp.org" })],
    assets: { runWorkerFirst: true, notFoundHandling: "none" },
    env: {
      ASSETS: bindings.assets(),
      COMETA: bindings.worker({ worker: "cometa-app" }),
      COTA_SESSION_KEY: bindings.secret(),
      ...(COTA_VPC_SERVICE
        ? {
            COTA_MACHINE: bindings.vpcService({ id: COTA_VPC_SERVICE }),
            COTA_REMOTE: bindings.json({
              peer: COTA_PEER_ID,
              owner: COTA_OWNER_HASH,
              ...(process.env.COTA_RESET_OWNER === COTA_OWNER_HASH && process.env.COTA_RESET_ID
                ? { reset: process.env.COTA_RESET_ID }
                : {}),
            }),
          }
        : {}),
    },
  },
});
