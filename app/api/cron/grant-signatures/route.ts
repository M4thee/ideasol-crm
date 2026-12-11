import { timingSafeEqual } from "node:crypto";
import { verifyNextUpload } from "@/lib/grants/signatures/verify";
export const runtime = "nodejs";
export const maxDuration = 120;
export async function GET(request: Request) {
  const expected =
      process.env.CRON_SECRET && `Bearer ${process.env.CRON_SECRET}`,
    actual = request.headers.get("authorization") || "";
  if (
    !expected ||
    Buffer.byteLength(actual) !== Buffer.byteLength(expected) ||
    !timingSafeEqual(Buffer.from(actual), Buffer.from(expected))
  )
    return new Response("Unauthorized", { status: 401 });
  try {
    const results = await Promise.all([verifyNextUpload(), verifyNextUpload()]);
    return Response.json(
      { processed: results.filter(Boolean).length },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({ error: "Verification deferred" }, { status: 503 });
  }
}
