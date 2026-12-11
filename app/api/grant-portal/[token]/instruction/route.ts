import { authorizedPortal, portalError } from "@/lib/grants/portal/server";
import { privateHeaders } from "@/lib/grants/portal/security";
import { portalInstructionPdf } from "@/lib/grants/portal/instruction";
export const runtime = "nodejs";
export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> },
) {
  try {
    await authorizedPortal(request, (await context.params).token);
    return new Response(await portalInstructionPdf(), {
      headers: {
        ...privateHeaders,
        "Content-Type": "application/pdf",
        "Content-Disposition":
          'attachment; filename="Instrukcja-podpisania-PME2.pdf"',
      },
    });
  } catch (e) {
    return portalError(e);
  }
}
