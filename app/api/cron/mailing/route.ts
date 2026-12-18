import { timingSafeEqual } from "node:crypto";
import { processMailing } from "@/lib/mailing/delivery";

export const runtime = "nodejs";
export const maxDuration = 120;
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const expected = Buffer.from("Bearer " + secret);
  const actual = Buffer.from(request.headers.get("authorization") || "");
  if (
    !secret ||
    process.env.VERCEL_ENV !== "production" ||
    actual.length !== expected.length ||
    !timingSafeEqual(actual, expected)
  )
    return new Response("Unauthorized", { status: 401 });
  try {
    return Response.json(
      { processed: await processMailing() },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json(
      { error: "Przerwano przetwarzanie kolejki." },
      { status: 503 },
    );
  }
}
