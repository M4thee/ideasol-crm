import { privateHeaders } from "@/lib/grants/portal/security";
export function GET() {
  return Response.json(
    { service: "ideasol-grant-portal" },
    { headers: privateHeaders },
  );
}
