import { ShieldAlert } from "lucide-react"
import { getSupportDashboardData } from "@/features/support/actions"
import { SupportConsole } from "@/features/support/components/support-console"

export const dynamic = "force-dynamic"
export const revalidate = 0

export default async function SupportPage() {
  const data = await getSupportDashboardData()

  if (!data.authorized) {
    return (
      <div dir="rtl" className="container mx-auto px-4 py-24 text-center max-w-md">
        <ShieldAlert className="w-14 h-14 text-destructive mx-auto mb-3" />
        <h1 className="text-xl font-black text-destructive mb-1.5">صلاحيات غير كافية</h1>
        <p className="text-xs sm:text-sm text-muted-foreground">
          هذه اللوحة مخصصة لموظفي الدعم الفني والإدارة فقط. يرجى تسجيل الدخول بحساب مخوّل.
        </p>
      </div>
    )
  }

  return <SupportConsole initialData={data} />
}
