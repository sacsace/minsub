import { initialize } from "@/lib/storage";

export const dynamic = "force-dynamic";

export function GET() {
  try {
    initialize();
    return Response.json({ status: "ok" });
  } catch (error) {
    console.error(error);
    return Response.json({ status: "unavailable" }, { status: 503 });
  }
}
