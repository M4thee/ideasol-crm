import { handle, manageTrial } from "@/lib/scheduling/server";

export const maxDuration = 120;

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  return handle(request, (body) => manageTrial(request, id, body));
}
export const POST = GET;
