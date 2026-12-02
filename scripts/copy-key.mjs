import { execFileSync } from "node:child_process";
import { loadWindowsKey } from "./windows-key.mjs";

if (process.platform !== "win32") throw new Error("This command uses the Windows clipboard.");
loadWindowsKey();
const key = process.env.JOURNEY_ENCRYPTION_KEY;
if (!key || !/^[a-f0-9]{64}$/i.test(key)) throw new Error("No valid Minsub Journey key is available.");
execFileSync("powershell.exe", [
  "-NoProfile", "-NonInteractive", "-Command",
  "$ErrorActionPreference = 'Stop'; Set-Clipboard -Value ([Console]::In.ReadToEnd())",
], { input: key, windowsHide: true });
console.log("Minsub Journey encryption key copied to the Windows clipboard.");
