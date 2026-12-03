import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { loadWindowsKey } from "./windows-key.mjs";
import { applyTimelineRelease } from "./timeline-release.mjs";

loadWindowsKey();

const require = createRequire(import.meta.url);
const dev = process.argv[2] === "dev";
if (!dev && process.env.RAILWAY_VOLUME_MOUNT_PATH) {
  applyTimelineRelease(process.env.RAILWAY_VOLUME_MOUNT_PATH);
}
const child = spawn(process.execPath, [
  require.resolve("next/dist/bin/next"),
  ...(dev ? ["dev", "--webpack", "--hostname", "127.0.0.1"] : ["start", "--hostname", "0.0.0.0"]),
  "--port", process.env.PORT || "3001", ...process.argv.slice(dev ? 3 : 2),
], { stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", code => { process.exitCode = code ?? 1; });
