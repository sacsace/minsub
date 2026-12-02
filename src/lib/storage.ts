import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decryptEntries, encryptEntries, encryptionKey } from "./encryption.mjs";
import { maxGalleryPhotos, videoUploadBytes, type Entry, type EntryPhoto, type Role } from "./types";

type PasswordHash = [string, string];
type Access = { root: PasswordHash; viewer: PasswordHash | null; viewerExpiresAt?: number };
const viewerPasswordLifetime = 30 * 24 * 60 * 60 * 1000;
const dataDir = process.env.RAILWAY_VOLUME_MOUNT_PATH || process.env.JOURNEY_DATA_DIR || join(process.cwd(), "data");
export const rail = Boolean(process.env.RAILWAY_ENVIRONMENT_ID || process.env.RAILWAY_VOLUME_MOUNT_PATH);
export const secureCookies = rail || process.env.JOURNEY_HTTPS === "1";
export const sessionAge = 8 * 60 * 60;
const authState = globalThis as typeof globalThis & {
  journeySessions?: Map<string, { role: Role; expires: number }>;
};
const sessions = authState.journeySessions ??= new Map();

function readJson<T>(name: string): T {
  return JSON.parse(readFileSync(join(dataDir, name), "utf8").replace(/^\uFEFF/, "")) as T;
}

function writeAtomic(name: string, value: string | Buffer) {
  const path = join(dataDir, name);
  const temp = path + ".tmp";
  writeFileSync(temp, value, { mode: 0o600 });
  renameSync(temp, path);
}

function readEncryptedEntries() {
  const key = encryptionKey(process.env.JOURNEY_ENCRYPTION_KEY);
  return JSON.parse(decryptEntries(readFileSync(join(dataDir, "entries.enc")), key).toString("utf8")) as Entry[];
}

function writeEncryptedEntries(entries: Entry[]) {
  const key = encryptionKey(process.env.JOURNEY_ENCRYPTION_KEY);
  writeAtomic("entries.enc", encryptEntries(Buffer.from(JSON.stringify(entries)), key));
}

function initializeEntries() {
  const legacy = join(dataDir, "entries.json");
  const encrypted = join(dataDir, "entries.enc");
  if (existsSync(encrypted)) {
    const entries = readEncryptedEntries();
    if (existsSync(legacy)) {
      if (JSON.stringify(entries) !== JSON.stringify(readJson<Entry[]>("entries.json"))) {
        throw new Error("Both legacy and encrypted timelines exist with different contents.");
      }
      unlinkSync(legacy);
    }
    return;
  }
  if (existsSync(legacy)) {
    const entries = readJson<Entry[]>("entries.json");
    if (!Array.isArray(entries)) throw new Error("Invalid legacy timeline.");
    writeEncryptedEntries(entries);
    if (JSON.stringify(entries) !== JSON.stringify(readEncryptedEntries())) {
      throw new Error("Encrypted timeline verification failed.");
    }
    unlinkSync(legacy);
    return;
  }
  writeEncryptedEntries([]);
}

function hash(password: string, salt: string): Buffer {
  return scryptSync(password, Buffer.from(salt, "hex"), 64);
}

function encode(password: string): PasswordHash {
  const salt = randomBytes(16).toString("hex");
  return [salt, hash(password, salt).toString("hex")];
}

export function initialize() {
  if (rail && (!process.env.RAILWAY_VOLUME_MOUNT_PATH || !existsSync(dataDir))) {
    throw new Error("Attach a Railway volume before starting Minsub Journey.");
  }
  encryptionKey(process.env.JOURNEY_ENCRYPTION_KEY);
  mkdirSync(dataDir, { recursive: true });
  initializeEntries();
  if (existsSync(join(dataDir, "access.json"))) return;
  const admin = process.env.JOURNEY_ROOT_PASSWORD;
  const viewer = process.env.JOURNEY_VIEWER_PASSWORD;
  if (!admin || !viewer || admin === viewer || [admin, viewer].some(value => value.length < 12 || value.length > 256)) {
    throw new Error("Set two distinct JOURNEY passwords of 12 to 256 characters in .env.local or Railway Variables.");
  }
  writeAtomic("access.json", JSON.stringify({ root: encode(admin), viewer: encode(viewer), viewerExpiresAt: Date.now() + viewerPasswordLifetime }));
}

function prune<T extends { expires: number }>(records: Map<string, T>, now: number) {
  for (const [id, record] of records) {
    if (record.expires <= now) records.delete(id);
  }
}

const lockWindow = 24 * 60 * 60 * 1000;
const loginAttemptsFile = "viewer-attempts.json";
type LoginAttempt = { count: number; expires: number };

function loginAttempts(now: number) {
  const entries = existsSync(join(dataDir, loginAttemptsFile))
    ? readJson<Record<string, LoginAttempt>>(loginAttemptsFile)
    : {};
  return new Map(Object.entries(entries).filter(([, attempt]) => attempt.expires > now));
}

function loginKey(role: Role, ip: string) {
  return createHmac("sha256", encryptionKey(process.env.JOURNEY_ENCRYPTION_KEY))
    .update(role + "-lock:" + ip).digest("hex");
}

export function loginRetryAfter(role: Role, ip: string) {
  if (!existsSync(join(dataDir, loginAttemptsFile))) return 0;
  const now = Date.now();
  const attempt = loginAttempts(now).get(loginKey(role, ip));
  return attempt && attempt.count >= 3 ? Math.ceil((attempt.expires - now) / 1000) : 0;
}

function saveLoginAttempts(records: Map<string, LoginAttempt>) {
  writeAtomic(loginAttemptsFile, JSON.stringify(Object.fromEntries(records)));
}

function viewerAccess(access: Access, now: number): Access {
  if (!access.viewer) return access;
  const expiresAt = access.viewerExpiresAt || statSync(join(dataDir, "access.json")).mtimeMs + viewerPasswordLifetime;
  if (expiresAt > now) return { ...access, viewerExpiresAt: expiresAt };
  const disabled = { root: access.root, viewer: null };
  writeAtomic("access.json", JSON.stringify(disabled));
  return disabled;
}

export function setViewerPassword(password: string) {
  if (password.length < 12 || password.length > 256) return false;
  const access = readJson<Access>("access.json");
  const [salt, expected] = access.root;
  if (timingSafeEqual(hash(password, salt), Buffer.from(expected, "hex"))) return false;
  writeAtomic("access.json", JSON.stringify({
    root: access.root,
    viewer: encode(password),
    viewerExpiresAt: Date.now() + viewerPasswordLifetime,
  }));
  for (const [token, session] of sessions) {
    if (session.role === "viewer") sessions.delete(token);
  }
  return true;
}

export function login(role: Role, password: string, ip: string) {
  const now = Date.now();
  const stored = readJson<Access>("access.json");
  const access = role === "viewer" ? viewerAccess(stored, now) : stored;
  const passwordHash = access[role];
  if (!passwordHash) return { status: 403 } as const;
  const id = loginKey(role, ip);
  const records = loginAttempts(now);
  const attempt = records.get(id);
  if (attempt && attempt.count >= 3) {
    return { status: 429, retryAfter: Math.ceil((attempt.expires - now) / 1000) } as const;
  }

  const [salt, expected] = passwordHash;
  if (!timingSafeEqual(hash(password, salt), Buffer.from(expected, "hex"))) {
    const count = (attempt?.count ?? 0) + 1;
    records.set(id, { count, expires: now + lockWindow });
    saveLoginAttempts(records);
    if (count >= 3) return { status: 429, retryAfter: lockWindow / 1000 } as const;
    return { status: 401 } as const;
  }
  if (records.delete(id)) saveLoginAttempts(records);
  prune(sessions, now);
  const token = randomBytes(32).toString("hex");
  const sessionExpiresAt = now + sessionAge * 1000;
  const passwordExpiresAt = role === "viewer" ? access.viewerExpiresAt : undefined;
  sessions.set(token, { role, expires: passwordExpiresAt ? Math.min(sessionExpiresAt, passwordExpiresAt) : sessionExpiresAt });
  return { status: 200, token } as const;
}

export function logout(token: string) {
  sessions.delete(token);
}

export function currentRole(token: string) {
  const session = sessions.get(token);
  if (session && session.expires > Date.now()) return session.role;
  sessions.delete(token);
  return null;
}

export function getEntries() {
  return readEncryptedEntries().sort((a, b) => b.date.localeCompare(a.date));
}

const fields = { title_ko: 120, title_en: 120, body_ko: 4000, body_en: 4000, url: 2000, website_links: 3000, location: 500, location_address: 500, clients_ko: 2000, clients_en: 2000, revenue_period: 80, facts_ko: 2500, facts_en: 2500, photo: 7 * 1024 * 1024 } as const;

const imageData = /^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

const pdfData = /^data:application\/pdf;base64,([A-Za-z0-9+/]+={0,2})$/;

function isPdfData(src: string) {
  const payload = pdfData.exec(src)?.[1];
  return Boolean(payload && payload.length % 4 === 0 &&
    /^%PDF-[0-9]\.[0-9]/.test(Buffer.from(payload.slice(0, 12), "base64").toString("ascii")));
}

function isVideoData(src: string) {
  const match = /^data:video\/(mp4|webm);base64,([A-Za-z0-9+/]+={0,2})$/.exec(src);
  if (!match || match[2].length % 4 !== 0) return false;
  const payload = match[2];
  const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
  if (payload.length / 4 * 3 - padding > videoUploadBytes) return false;
  const header = Buffer.from(payload.slice(0, 16), "base64");
  return match[1] === "mp4"
    ? header.length >= 12 && header.toString("ascii", 4, 8) === "ftyp"
    : header.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
}

function newGalleryAttachments(value: unknown): EntryPhoto[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxGalleryPhotos) throw new Error("Invalid gallery");
  return value.map((photo: unknown) => {
    if (!photo || typeof photo !== "object" || !("src" in photo) ||
        !("caption_ko" in photo) || !("caption_en" in photo)) throw new Error("Invalid gallery photo");
    const { src, caption_ko, caption_en } = photo;
    if (typeof src !== "string" || !(src.startsWith("data:video/") ? isVideoData(src) : src.length <= fields.photo && (imageData.test(src) || isPdfData(src))) ||
        typeof caption_ko !== "string" || caption_ko.length > 160 ||
        typeof caption_en !== "string" || caption_en.length > 160) throw new Error("Invalid gallery photo");
    return { src, caption_ko: caption_ko.trim(), caption_en: caption_en.trim() };
  });
}

function cleanEntry(input: Record<string, unknown>) {
  const record = {} as Entry;
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
    const value = input[key] ?? "";
    if (typeof value !== "string" || value.length > fields[key]) throw new Error("Invalid field");
    record[key] = value.trim();
  }
  for (const key of ["facts_ko", "facts_en"] as const) {
    const lines = record[key]?.split(/\r?\n/).filter(line => line.trim()) ?? [];
    if (lines.length > 12 || lines.some(line => !/^([^|]+)\|(.+)$/.test(line) || line.split("|").slice(0, 2).some(part => !part.trim()))) {
      throw new Error("Invalid table rows");
    }
  }
  if (!record.title_ko || !record.title_en || typeof input.date !== "string" ||
      (input.date !== "" && !/^(?!0000)[0-9]{4}(?:-(0[1-9]|1[0-2]))?$/.test(input.date))) throw new Error("Invalid entry");
  record.date = input.date;
  record.education = input.education === true;
  record.ongoing = !record.education && input.ongoing === true;
  if (input.birth_date !== undefined && input.birth_date !== "") {
    if (typeof input.birth_date !== "string" || !/^(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(input.birth_date)) {
      throw new Error("Invalid birth date");
    }
    const birth = new Date(input.birth_date + "T00:00:00Z");
    if (Number.isNaN(birth.valueOf()) || birth.toISOString().slice(0, 10) !== input.birth_date) {
      throw new Error("Invalid birth date");
    }
    record.birth_date = input.birth_date;
  }
  if (input.revenue_inr !== undefined && input.revenue_inr !== "") {
    if (typeof input.revenue_inr !== "string" || !/^[0-9]{1,15}$/.test(input.revenue_inr) ||
        Number(input.revenue_inr) <= 0 || !record.revenue_period) throw new Error("Invalid revenue");
    record.revenue_inr = Number(input.revenue_inr);
    record.revenue_minimum = input.revenue_minimum === true;
  }
  const links = record.website_links?.split(/\r?\n/).map(link => link.trim()).filter(Boolean) ?? [];
  if (links.length > 12) throw new Error("Too many websites");
  for (const link of [record.url, ...links].filter(Boolean)) {
    const url = new URL(link);
    if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password) throw new Error("Invalid URL");
  }
  record.website_links = [...new Set(links)].join("\n");
  if (record.photo && !imageData.test(record.photo)) {
    throw new Error("Invalid image");
  }
  record.gallery = newGalleryAttachments(input.gallery_additions);
  return record;
}

export function updateEntry(input: Record<string, unknown>) {
  const id = input.id;
  const remove = input.delete === true;
  if ((id !== undefined && (typeof id !== "string" || !id)) || (remove && !id)) return { status: 400 } as const;
  let item;
  try {
    if (!remove) item = cleanEntry(input);
  } catch {
    return { status: 400 } as const;
  }
  const records = getEntries();
  const index = records.findIndex(entry => entry.id === id);
  if (id && index === -1) return { status: 404 } as const;
  if (item) {
    item.id = typeof id === "string" ? id : randomBytes(16).toString("hex");
    const removals = input.gallery_removals ?? [];
    if (!Array.isArray(removals) || !removals.every(hash => typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash))) {
      return { status: 400 } as const;
    }
    const removalSet = new Set(removals);
    const previousEntry = records[index];
    const previous = previousEntry?.gallery ?? [];
    const retained = removalSet.size
      ? previous.filter(photo => !removalSet.has(createHash("sha256").update(photo.src).digest("hex")))
      : previous;
    if (input.photo === undefined) item.photo = previousEntry?.photo ?? "";
    const gallery = [...new Map([...retained, ...(item.gallery ?? [])].map(photo => [photo.src, photo])).values()];
    item.gallery = gallery;
    if (index === -1) records.unshift(item);
    else records[index] = { ...item, client_logos: records[index].client_logos };
  } else {
    records.splice(index, 1);
  }
  writeEncryptedEntries(records);
  return item
    ? { status: 200, entry: records[index === -1 ? 0 : index] } as const
    : { status: 200, deletedId: id as string } as const;
}
