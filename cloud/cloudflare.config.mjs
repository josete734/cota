import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./worker.mjs" with { type: "cf-worker" };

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
    },
  },
});
