import { existsSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

export function loadWindowsKey() {
  if (process.platform !== "win32" || process.env.JOURNEY_ENCRYPTION_KEY) return;
  const directory = process.env.JOURNEY_DATA_DIR || join(process.cwd(), "data");
  const file = join(directory, "key.dpapi");
  if (!existsSync(file)) return;
  const key = execFileSync("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-Command",
    "$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.Security; " +
    "$blob = [IO.File]::ReadAllBytes($env:MS_JOURNEY_KEY_FILE); " +
    "$key = [Security.Cryptography.ProtectedData]::Unprotect($blob, $null, 'CurrentUser'); " +
    "[Console]::Write([BitConverter]::ToString($key).Replace('-', '').ToLowerInvariant())",
  ], { encoding: "utf8", env: { ...process.env, MS_JOURNEY_KEY_FILE: file }, windowsHide: true });
  process.env.JOURNEY_ENCRYPTION_KEY = key.trim();
}
