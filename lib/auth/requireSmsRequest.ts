import { supabaseAdmin } from "@/lib/supabase/admin";

export type SmsRequestProfile = {
  id: string;
  role: string;
  canAccessIncognito: boolean;
  hasAccounting: boolean;
};

export async function requireSmsRequest(
  request: Request
): Promise<SmsRequestProfile | null> {
  const authorization = request.headers.get("authorization") || "";
  const accessToken = authorization.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length).trim()
    : "";

  if (!accessToken) return null;

  const {
    data: { user },
    error: authError,
  } = await supabaseAdmin.auth.getUser(accessToken);

  if (authError || !user) return null;

  const [{ data: profile, error: profileError }, { data: permission, error: permissionError }] =
    await Promise.all([
      supabaseAdmin.from("profiles").select("id, role, is_active").eq("id", user.id).maybeSingle(),
      supabaseAdmin
        .from("user_permissions")
        .select("sms, incognito_sales, accounting_access")
        .eq("user_id", user.id)
        .maybeSingle(),
    ]);

  if (profileError || permissionError || !profile || profile.is_active === false || permission?.sms !== true) {
    return null;
  }

  return {
    id: profile.id,
    hasAccounting: permission.accounting_access === "full",
    role: String(profile.role || "seller"),
    canAccessIncognito:
      profile.role === "admin" || permission?.incognito_sales === true,
  };
}

export async function canAccessSaleForSms(params: {
  userId: string;
  role: string;
  sellerId: string | null;
  isIncognito?: boolean;
  canAccessIncognito?: boolean;
}) {
  if (params.isIncognito && !params.canAccessIncognito) return false;
  const normalizedRole = params.role.toLowerCase();

  if (["admin", "owner", "cc"].includes(normalizedRole)) return true;
  if (params.sellerId === params.userId) return true;

  if (normalizedRole !== "manager" || !params.sellerId) return false;

  const { data: sellerProfile } = await supabaseAdmin
    .from("profiles")
    .select("manager_id")
    .eq("id", params.sellerId)
    .maybeSingle();

  return sellerProfile?.manager_id === params.userId;
}

export async function canAccessClientForSms(params: {
  userId: string;
  role: string;
  assignedUserId: string | null;
}) {
  const normalizedRole = params.role.toLowerCase();

  if (["admin", "owner", "cc"].includes(normalizedRole)) return true;
  if (params.assignedUserId === params.userId) return true;

  if (normalizedRole !== "manager" || !params.assignedUserId) return false;

  const { data: assignedProfile } = await supabaseAdmin
    .from("profiles")
    .select("manager_id")
    .eq("id", params.assignedUserId)
    .maybeSingle();

  return assignedProfile?.manager_id === params.userId;
}
