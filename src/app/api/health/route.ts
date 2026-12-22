import { systemDb } from "@/server/db";

export const dynamic = "force-dynamic";
export async function GET() {
  try {
    await systemDb.$queryRaw`SELECT 1`;
    return Response.json({ status: "ok" });
  } catch {
    return Response.json({ status: "database unavailable" }, { status: 503 });
  }
}
