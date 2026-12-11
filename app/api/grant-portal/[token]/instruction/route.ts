import { authorizedPortal, portalError } from "@/lib/grants/portal/server";
import { privateHeaders } from "@/lib/grants/portal/security";
import { portalInstructionPdf } from "@/lib/grants/portal/instruction";
export const runtime = "nodejs";
export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> },
) {
  try {
    const portal = await authorizedPortal(
      request,
      (await context.params).token,
    );
    return new Response(
      await portalInstructionPdf(portal.mode === "collection"),
      {
        headers: {
          ...privateHeaders,
          "Content-Type": "application/pdf",
          "Content-Disposition":
            portal.mode === "collection"
              ? 'attachment; filename="Instrukcja-uzupelnienia-PME2.pdf"'
              : 'attachment; filename="Instrukcja-podpisania-PME2.pdf"',
        },
      },
    );
  } catch (e) {
    return portalError(e);
  }
}
