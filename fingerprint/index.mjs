import { configureSuiteDir } from "../session-reset/store.mjs";
import { startService } from "./lib/server.mjs";

let started = null;

export async function SuitePage(input, options = {}) {
  if (!started) {
    const port = Number(options.port);
    started = startService({
      port: Number.isInteger(port) && port > 0 && port < 65536 ? port : undefined,
      configDir: input?.directory,
      dataDir: configureSuiteDir(input?.directory),
      options,
      log(level, message) {
        input?.client?.app?.log?.({ body: { service: "magpie-plugin-suite", level, message } });
      },
    }).catch((error) => {
      started = null;
      throw error;
    });
  }
  await started;
  return {};
}
