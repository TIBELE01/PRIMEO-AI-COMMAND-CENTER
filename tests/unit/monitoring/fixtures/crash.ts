import {
  createBackendErrorReporter,
  installProcessHandlers,
} from "@primeo/integrations/monitoring";

const write = (level: string) => (object: Record<string, unknown>, message: string) =>
  process.stdout.write(`${JSON.stringify({ level, message, ...object })}\n`);
const logger = { error: write("error"), fatal: write("fatal") };
const { reporter } = createBackendErrorReporter({ source: "workers", logger });
installProcessHandlers({ reporter, logger });

const mode = process.argv[2];
setTimeout(() => {
  if (mode === "exception")
    throw new Error(`plantage réel ${"sb_secret_" + "abcdefghijklmnop123456"}`);
  if (mode === "rejection") void Promise.reject(new Error("rejet réel"));
}, 10);
setTimeout(() => process.stdout.write("survécu\n"), 3000);
