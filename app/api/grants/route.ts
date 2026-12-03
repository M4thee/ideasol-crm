import { PROGRESS_FIELDS } from "@/lib/grants/progress";
import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  grantActor,
  grantErrorResponse,
  grantJson,
  GrantError,
  uuid,
} from "@/lib/grants/auth";
import { grantAttorneyData } from "@/lib/grants/attorneys";
import { grantSource } from "@/lib/grants/source";
export const runtime = "nodejs";
export async function GET(request: Request) {
  try {
    const actor = await grantActor(request, "view");
    const clientId = new URL(request.url).searchParams.get("clientId") || "";
    if (!uuid(clientId))
      throw new GrantError("Otwórz Dotacje na karcie klienta.");
    const client = await actor.db
      .from("clients")
      .select("id")
      .eq("id", clientId)
      .maybeSingle();
    if (client.error || !client.data)
      throw new GrantError("Nie masz dostępu do tego klienta.", 403);
    const { data, error } = await actor.db
      .from("grant_case_progress")
      .select(PROGRESS_FIELDS)
      .eq("client_id", clientId)
      .order("created_at", { ascending: false });
    if (error)
      throw new GrantError("Nie udało się pobrać spraw dotacyjnych.", 503);
    let processes: Record<string, unknown> = {};
    if (actor.canEdit && data?.length) {
      const details = await actor.db
        .from("grant_cases")
        .select("id,status,completed_at,source_meta")
        .eq("client_id", clientId)
        .in(
          "id",
          data.map((item) => item.case_id),
        );
      if (details.error)
        throw new GrantError("Nie udało się pobrać listy procesów.", 503);
      processes = Object.fromEntries(
        (details.data || []).map((item) => [
          item.id,
          {
            status: item.status,
            completedAt: item.completed_at,
            saleNumber:
              item.source_meta?.saleFolderName ||
              item.source_meta?.saleNumber ||
              null,
          },
        ]),
      );
    }
    return Response.json(
      {
        cases: data || [],
        processes,
        canEdit: actor.canEdit,
        isAdmin: actor.isAdmin,
        canCheckConnection: actor.canCheckConnection,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return grantErrorResponse(e);
  }
}
export async function POST(request: Request) {
  try {
    const actor = await grantActor(request),
      body = await grantJson(request);
    if (
      body.program !== "pme2" ||
      typeof body.clientId !== "string" ||
      !uuid(body.clientId)
    )
      throw new GrantError("Wybierz program i klienta.");
    const c = await actor.db
      .from("clients")
      .select("id")
      .eq("id", body.clientId)
      .maybeSingle();
    if (c.error || !c.data)
      throw new GrantError("Nie masz dostępu do tego klienta.", 403);
    if (
      body.requestId !== undefined &&
      (typeof body.requestId !== "string" || !uuid(body.requestId))
    )
      throw new GrantError("Niepoprawny identyfikator operacji.", 422);
    const id =
      typeof body.requestId === "string" ? body.requestId : randomUUID();
    const findExisting = async () => {
      const existing = await actor.db
        .from("grant_cases")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (existing.error)
        throw new GrantError("Nie udało się sprawdzić zapisu procesu.", 503);
      if (
        existing.data &&
        (existing.data.created_by !== actor.id ||
          existing.data.client_id !== body.clientId ||
          existing.data.program !== body.program ||
          (typeof body.saleId === "string" &&
            existing.data.source_sale_id !== body.saleId))
      )
        throw new GrantError(
          "Ta operacja została już wykorzystana. Odśwież listę.",
          409,
        );
      return existing.data;
    };
    const existing = await findExisting();
    if (existing)
      return Response.json(
        { case: existing },
        { headers: { "Cache-Control": "no-store" } },
      );
    const source = await grantSource(
      actor,
      body.clientId,
      typeof body.saleId === "string" ? body.saleId : null,
    );
    const data = await grantAttorneyData(source.data);
    const result = await supabaseAdmin
      .from("grant_cases")
      .insert({
        id,
        client_id: body.clientId,
        source_sale_id: source.source.saleId || null,
        source_meta: { ...source.source, warnings: source.warnings },
        program: body.program,
        storage_layout: 2,
        data,
        created_by: actor.id,
        updated_by: actor.id,
      })
      .select("*")
      .single();
    if (result.error?.code === "23505") {
      const existing = await findExisting();
      if (existing)
        return Response.json(
          { case: existing },
          { headers: { "Cache-Control": "no-store" } },
        );
      throw new GrantError(
        "Nie udało się rozpocząć kolejnego procesu. Odśwież listę.",
        409,
      );
    }
    if (result.error)
      throw new GrantError("Nie udało się zapisać sprawy.", 503);
    return Response.json(
      { case: result.data },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return grantErrorResponse(e);
  }
}
