import { redirect } from "next/navigation"
import { createClient } from "@/utils/supabase/server"
import { getAppSettings } from "@/lib/app-context"
import { AwaitingApprovalClient } from "./awaiting-approval-client"

export const dynamic = "force-dynamic"
export const revalidate = 0

export default async function AwaitingApprovalPage({
  searchParams,
}: {
  searchParams: Promise<{ name?: string; phone?: string; role?: string }>
}) {
  const params = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  let name = params.name || "مستخدمنا العزيز"
  let phone = params.phone || ""
  let role = params.role || "guest"
  let approvalStatus: "pending" | "approved" | "rejected" = "pending"

  if (user) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("full_name, phone, role, approval_status")
      .eq("id", user.id)
      .maybeSingle()

    if (profile) {
      name = profile.full_name || name
      phone = profile.phone || phone
      role = profile.role || role

      if (profile.approval_status === "approved") {
        if (role === "merchant") redirect("/dashboard")
        if (role === "admin") redirect("/admin")
        if (role === "support" || role === "call_center") redirect("/support")
        if (role === "materials") redirect("/materials")
        redirect("/")
      }

      if (profile.approval_status === "rejected") {
        approvalStatus = "rejected"
      }
    }
  }

  const ROLE_NAMES: Record<string, string> = {
    guest: "مشتري / صاحب ماركت",
    merchant: "تاجر جملة",
    member: "عضو تطبيق",
    delivery: "مندوب توصيل",
    materials: "إدارة المواد",
    support: "موظف دعم",
    call_center: "Call Center",
  }
  const roleName = ROLE_NAMES[role] || role

  const settings = await getAppSettings()
  const supportPhone = settings?.support_phone || "07800000000"
  const whatsappNumber = settings?.whatsapp_number || supportPhone

  const whatsappMessage = encodeURIComponent(
    `السلام عليكم، قمت بإنشاء حساب جديد في تطبيق جملتي:\nالاسم: ${name}\nرقم الهاتف: ${phone}\nالصفة: ${roleName}\nأرجو التكرم بمراجعة وتفعيل الحساب.`
  )
  const cleanWhatsappNumber = whatsappNumber.replace(/\D/g, "").replace(/^0/, "964")
  const whatsappUrl = `https://wa.me/${cleanWhatsappNumber}?text=${whatsappMessage}`

  async function handleSignOut() {
    "use server"
    const sb = await createClient()
    await sb.auth.signOut()
    redirect("/login")
  }

  return (
    <AwaitingApprovalClient
      userId={user?.id ?? null}
      initialName={name}
      initialPhone={phone}
      initialRole={role}
      initialStatus={approvalStatus}
      whatsappUrl={whatsappUrl}
      signOutAction={handleSignOut}
    />
  )
}
