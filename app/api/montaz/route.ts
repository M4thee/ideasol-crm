import { crewTrial, handle } from "@/lib/scheduling/server";

export async function POST(request: Request) {
  return handle(request, crewTrial);
}
