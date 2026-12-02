import { grantActor, GrantError, grantErrorResponse } from "@/lib/grants/auth";
import { GrantOneDrive } from "@/lib/grants/onedrive";
import { grantsKey } from "@/lib/grants/secret";
import { grantPassword } from "@/lib/grants/secret";
import { randomUUID } from "node:crypto";
export const runtime = "nodejs";
export const maxDuration = 120;
export async function GET(request: Request) {
  try {
    const actor = await grantActor(request);
    if (!actor.canCheckConnection)
      throw new GrantError(
        "Ta kontrola jest dostępna administratorowi i właścicielowi z uprawnieniem Dotacje — edycja.",
        403,
      );
    grantsKey();
    const drive = await GrantOneDrive.connect();
    return Response.json(
      {
        connected: true,
        folderName: drive.root.name,
        passwordProtection:
          "Weryfikowana osobno dla każdego podfolderu przed wysyłką.",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return grantErrorResponse(e);
  }
}
export async function POST(request: Request) {
  let drive: GrantOneDrive | null = null,
    id: string | null = null;
  try {
    const actor = await grantActor(request);
    if (!actor.canCheckConnection)
      throw new GrantError(
        "Ta kontrola jest dostępna administratorowi i właścicielowi z uprawnieniem Dotacje — edycja.",
        403,
      );
    grantsKey();
    drive = await GrantOneDrive.connect();
    const folder = await drive.createFolder(`test-${randomUUID()}`);
    id = folder.id;
    const link = await drive.protect(id, grantPassword());
    await drive.changeProtectedPassword(id, link.linkId, grantPassword());
    await drive.removeEmptyTestFolder(id);
    id = null;
    return Response.json(
      { connected: true, folderName: drive.root.name },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return grantErrorResponse(e);
  } finally {
    if (drive && id) await drive.removeEmptyTestFolder(id).catch(() => {});
  }
}
