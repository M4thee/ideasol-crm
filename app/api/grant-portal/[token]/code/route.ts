import {
  loadPortal,
  requireOrigin,
  portalError,
} from "@/lib/grants/portal/server";
import { privateHeaders } from "@/lib/grants/portal/security";
import { requestOtp, limitOtpIp, OtpWaitError } from "@/lib/grants/portal/otp";
export const runtime = "nodejs";
export const maxDuration = 40;
export async function POST(
  request: Request,
  context: { params: Promise<{ token: string }> },
) {
  try {
    requireOrigin(request);
    await limitOtpIp(request, "send");
    const p = await loadPortal((await context.params).token);
    return Response.json(await requestOtp(p), { headers: privateHeaders });
  } catch (e) {
    const response = portalError(e);
    if (e instanceof OtpWaitError)
      response.headers.set("Retry-After", String(e.retryAfter));
    return response;
  }
}
