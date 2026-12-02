import { isIP } from "node:net";
import { NextRequest, NextResponse } from "next/server";
import { currentRole, getEntries, initialize, login, logout, rail, secureCookies, sessionAge, setViewerPassword, updateEntry, loginRetryAfter } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Base64 expands a 10 MiB video to roughly 13.34 MiB before JSON metadata.
const limit = 14 * 1024 * 1024;
const headers = { "Cache-Control": "no-store" };
const result = (status: number, body: object = {}) => NextResponse.json(body, { status, headers });

function clientIp(request: NextRequest) {
  const forwarded = rail ? request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() : undefined;
  return forwarded && isIP(forwarded) ? forwarded : "local";
}

function locked(retryAfter: number) {
  return NextResponse.json({ retryAfter }, { status: 429, headers: { ...headers, "Retry-After": String(retryAfter) } });
}

export function GET(request: NextRequest) {
  if (request.nextUrl.pathname !== "/api/timeline") return result(404);
  const role = currentRole(request.cookies.get("journey")?.value ?? "");
  if (role) return result(200, { role, entries: getEntries() });
  const loginRole = request.nextUrl.searchParams.get("viewer") === "1" ? "viewer" : "root";
  const retryAfter = loginRetryAfter(loginRole, clientIp(request));
  if (retryAfter) return locked(retryAfter);
  return result(401);
}

async function readPayload(request: NextRequest) {
  const stream = request.body?.getReader();
  if (!stream) return { status: 400 } as const;
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await stream.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await stream.cancel();
        return { status: 413 } as const;
      }
      chunks.push(value);
    }
    const payload: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return { status: 400 } as const;
    return { status: 200, payload: payload as Record<string, unknown> } as const;
  } catch {
    return { status: 400 } as const;
  }
}

function setSession(response: NextResponse, token: string) {
  response.cookies.set("journey", token, {
    httpOnly: true, secure: secureCookies, sameSite: "strict", path: "/", maxAge: token ? sessionAge : 0,
  });
  return response;
}

export async function POST(request: NextRequest) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return result(403);
  const path = request.nextUrl.pathname;
  if (path !== "/api/login" && path !== "/api/logout" && path !== "/api/entries" && path !== "/api/viewer-password") return result(404);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return result(415);
  const token = request.cookies.get("journey")?.value ?? "";
  if (path === "/api/logout") {
    logout(token);
    return setSession(result(200), "");
  }
  const needsAdmin = path === "/api/entries" || path === "/api/viewer-password";
  if (needsAdmin && currentRole(token) !== "root") return result(403);
  const parsed = await readPayload(request);
  if (parsed.status !== 200) return result(parsed.status);
  const input = parsed.payload;
  if (needsAdmin && currentRole(token) !== "root") return result(403);
  if (path === "/api/entries") {
    const { status, ...body } = updateEntry(input);
    return result(status, body);
  }
  if (path === "/api/viewer-password") {
    return result(typeof input.password === "string" && setViewerPassword(input.password) ? 200 : 400);
  }
  const { role, password } = input;
  if ((role !== "root" && role !== "viewer") || typeof password !== "string" || password.length > 256) return result(400);
  try {
    initialize();
  } catch {
    return result(503);
  }
  const attempt = login(role, password, clientIp(request));
  if (attempt.status === 429 && attempt.retryAfter) return locked(attempt.retryAfter);
  if (attempt.status !== 200) return result(attempt.status);
  logout(token);
  return setSession(result(200), attempt.token);
}
