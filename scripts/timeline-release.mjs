import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { decryptEntries, encryptEntries, encryptionKey } from "../src/lib/encryption.mjs";
import { loadWindowsKey } from "./windows-key.mjs";

const releaseDir = fileURLToPath(new URL("../timeline-release/", import.meta.url));
const manifestPath = join(releaseDir, "manifest.json");
const chunkSize = 32 * 1024 * 1024;
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const chunkName = (index) => `part-${index}.enc`;

function atomicWrite(path, bytes) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temporary, bytes, { mode: 0o600, flag: "wx" });
  try {
    renameSync(temporary, path);
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}

function releaseKey() {
  const value = process.env.JOURNEY_RELEASE_KEY;
  if (!value || value.toLowerCase() === process.env.JOURNEY_ENCRYPTION_KEY?.toLowerCase()) {
    throw new Error("Set JOURNEY_RELEASE_KEY to a separate 64-digit hexadecimal secret.");
  }
  return encryptionKey(value);
}

function validateTimeline(bytes) {
  const records = JSON.parse(bytes.toString("utf8"));
  if (!Array.isArray(records) || records.some((entry) => !entry || typeof entry.id !== "string" || !entry.id)
      || new Set(records.map((entry) => entry.id)).size !== records.length) {
    throw new Error("Invalid timeline release records.");
  }
  return records.length;
}

function readRelease() {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (manifest.version !== 1 || !Number.isSafeInteger(manifest.parts) || manifest.parts < 1
      || !/^[a-f0-9]{64}$/.test(manifest.sha256)) {
    throw new Error("Invalid timeline release manifest.");
  }
  const parts = [];
  for (let index = 0; index < manifest.parts; index++) {
    const bytes = readFileSync(join(releaseDir, chunkName(index)));
    if (!bytes.length || bytes.length > chunkSize || (index < manifest.parts - 1 && bytes.length !== chunkSize)) {
      throw new Error("Invalid timeline release part size.");
    }
    parts.push(bytes);
  }
  const envelope = Buffer.concat(parts);
  if (digest(envelope) !== manifest.sha256) throw new Error("Timeline release checksum mismatch.");
  return { envelope, hash: manifest.sha256 };
}

export function exportTimelineRelease() {
  loadWindowsKey();
  const key = releaseKey();
  const dataDir = process.env.JOURNEY_DATA_DIR || join(process.cwd(), "data");
  const plaintext = decryptEntries(readFileSync(join(dataDir, "entries.enc")), encryptionKey(process.env.JOURNEY_ENCRYPTION_KEY));
  const count = validateTimeline(plaintext);
  if (existsSync(manifestPath) && decryptEntries(readRelease().envelope, key).equals(plaintext)) {
    console.log("Timeline release already matches development data.");
    return;
  }
  const envelope = encryptEntries(plaintext, key);
  const parts = Math.ceil(envelope.length / chunkSize);
  mkdirSync(releaseDir, { recursive: true });
  for (let index = 0; index < parts; index++) {
    atomicWrite(join(releaseDir, chunkName(index)), envelope.subarray(index * chunkSize, (index + 1) * chunkSize));
  }
  for (const name of readdirSync(releaseDir)) {
    const match = /^part-(\d+)\.enc$/.exec(name);
    if (match && Number(match[1]) >= parts) unlinkSync(join(releaseDir, name));
  }
  atomicWrite(manifestPath, JSON.stringify({ version: 1, parts, sha256: digest(envelope) }) + "\n");
  console.log(`Exported ${count} timeline entries with their attachments.`);
}

export function applyTimelineRelease(dataDir) {
  if (!existsSync(manifestPath)) return;
  const { envelope, hash } = readRelease();
  const marker = join(dataDir, "timeline-release.sha256");
  if (existsSync(marker) && readFileSync(marker, "utf8").trim() === hash) return;

  const plaintext = decryptEntries(envelope, releaseKey());
  const count = validateTimeline(plaintext);
  const storageKey = encryptionKey(process.env.JOURNEY_ENCRYPTION_KEY);
  const target = join(dataDir, "entries.enc");
  const previous = existsSync(target) ? readFileSync(target) : null;
  if (existsSync(join(dataDir, "entries.json"))) {
    throw new Error("Migrate the legacy timeline before applying a release.");
  }
  if (!previous || !decryptEntries(previous, storageKey).equals(plaintext)) {
    if (previous) writeFileSync(`${target}.backup-${Date.now()}-${randomUUID()}`, previous, { flag: "wx", mode: 0o600 });
    atomicWrite(target, encryptEntries(plaintext, storageKey));
  }
  atomicWrite(marker, hash + "\n");
  console.log(`Applied timeline release ${hash} (${count} entries).`);
}
