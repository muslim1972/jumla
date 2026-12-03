"use client"

import { useEffect, useState, useCallback } from "react"
import { createClient } from "@/utils/supabase/client"
import { Card, CardContent, CardFooter, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Clock, ShieldCheck, MessageCircle, ArrowRight, CheckCircle2, XCircle, Loader2 } from "lucide-react"

interface AwaitingApprovalClientProps {
  userId: string | null
  initialName: string
  initialPhone: string
  initialRole: string
  initialStatus: "pending" | "approved" | "rejected"
  whatsappUrl: string
  signOutAction: () => Promise<void>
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

function getTargetDestination(role: string): string {
  if (role === "merchant") return "/dashboard"
  if (role === "admin") return "/admin"
  if (role === "support" || role === "call_center") return "/support"
  if (role === "materials") return "/materials"
  return "/"
}

export function AwaitingApprovalClient({
  userId,
  initialName,
  initialPhone,
  initialRole,
  initialStatus,
  whatsappUrl,
  signOutAction,
}: AwaitingApprovalClientProps) {
  const [status, setStatus] = useState<"pending" | "approved" | "rejected">(initialStatus)
  const [role, setRole] = useState(initialRole)

  const checkApprovalStatus = useCallback(async () => {
    if (!userId) return
    try {
      const supabase = createClient()
      const { data } = await supabase
        .from("profiles")
        .select("approval_status, role")
        .eq("id", userId)
        .maybeSingle()

      if (!data) return
      const nextRole = data.role || role
      setRole(nextRole)

      if (data.approval_status === "approved") {
        setStatus("approved")
        window.location.replace(getTargetDestination(nextRole))
      } else if (data.approval_status === "rejected") {
        setStatus("rejected")
      }
    } catch (err) {
      console.error("Failed to check approval status:", err)
    }
  }, [userId, role])

  useEffect(() => {
    if (!userId) return

    if (status === "approved") {
      window.location.replace(getTargetDestination(role))
      return
    }

    const supabase = createClient()

    // 1. الاستماع اللحظي لتحديثات جدول profiles + جدول notifications
    const channel = supabase
      .channel(`awaiting-approval-${userId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "profiles",
          filter: `id=eq.${userId}`,
        },
        (payload) => {
          const updated = payload.new as { approval_status?: string; role?: string } | null
          if (!updated) return
          const nextRole = updated.role || role
          setRole(nextRole)
          if (updated.approval_status === "approved") {
            setStatus("approved")
            window.location.replace(getTargetDestination(nextRole))
          } else if (updated.approval_status === "rejected") {
            setStatus("rejected")
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${userId}`,
        },
        () => {
          // عند وصول أي إشعار تفعيل من الإدارة، نتحقق فوراً من حالة الحساب
          void checkApprovalStatus()
        }
      )
      .subscribe()

    // 2. التحقق الفوري عند عودة المستخدم للتبويب أو تركيز النافذة
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        void checkApprovalStatus()
      }
    }
    window.addEventListener("focus", handleVisibilityOrFocus)
    document.addEventListener("visibilitychange", handleVisibilityOrFocus)

    // 3. فحص احتياطي خفيف كل 10 ثوانٍ لضمان الاستجابة حتى في حال انقطاع الـ WebSocket
    const pollInterval = setInterval(() => {
      void checkApprovalStatus()
    }, 10000)

    return () => {
      supabase.removeChannel(channel)
      window.removeEventListener("focus", handleVisibilityOrFocus)
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus)
      clearInterval(pollInterval)
    }
  }, [userId, status, role, checkApprovalStatus])

  const roleName = ROLE_NAMES[role] || role

  return (
    <div className="w-full py-1" dir="rtl">
      <Card className="w-full max-w-md mx-auto shadow-xl border-border/50 overflow-hidden">
        <div
          className={`h-2 ${
            status === "approved"
              ? "bg-emerald-500"
              : status === "rejected"
              ? "bg-destructive"
              : "bg-gradient-to-r from-amber-500 via-brand-orange to-brand-blue"
          }`}
        />

        <CardHeader className="text-center pb-2 pt-5">
          {status === "approved" ? (
            <>
              <div className="mx-auto w-14 h-14 bg-emerald-500/10 text-emerald-600 rounded-2xl flex items-center justify-center mb-2.5 shadow-inner">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <CardTitle className="text-xl sm:text-2xl font-black text-emerald-600">
                تم تفعيل حسابك بنجاح!
              </CardTitle>
              <CardDescription className="text-xs sm:text-sm text-muted-foreground mt-1 flex items-center justify-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                <span>جاري نقلك إلى حسابك الآن...</span>
              </CardDescription>
            </>
          ) : status === "rejected" ? (
            <>
              <div className="mx-auto w-14 h-14 bg-destructive/10 text-destructive rounded-2xl flex items-center justify-center mb-2.5 shadow-inner">
                <XCircle className="w-8 h-8" />
              </div>
              <CardTitle className="text-xl sm:text-2xl font-black text-destructive">
                لم تتم الموافقة على الحساب
              </CardTitle>
              <CardDescription className="text-xs sm:text-sm text-muted-foreground mt-1">
                يمكنك التواصل مع الإدارة عبر واتساب للاستفسار
              </CardDescription>
            </>
          ) : (
            <>
              <div className="mx-auto w-14 h-14 bg-amber-500/10 text-amber-600 rounded-2xl flex items-center justify-center mb-2.5 shadow-inner">
                <Clock className="w-8 h-8 animate-pulse" />
              </div>
              <CardTitle className="text-xl sm:text-2xl font-black text-foreground">
                تم استلام طلبك بنجاح! ⏳
              </CardTitle>
              <CardDescription className="text-xs sm:text-sm text-muted-foreground mt-1">
                حسابك قيد المراجعة والتفعيل من قبل إدارة جملتي
              </CardDescription>
            </>
          )}
        </CardHeader>

        <CardContent className="space-y-3 pt-2">
          {/* بطاقة تفاصيل الحساب */}
          <div className="bg-muted/40 p-3.5 rounded-xl border border-border/50 space-y-2 text-xs sm:text-sm">
            <div className="flex justify-between items-center">
              <span className="text-muted-foreground">الاسم الكامل:</span>
              <span className="font-bold text-foreground">{initialName}</span>
            </div>
            {initialPhone && (
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground">رقم الهاتف:</span>
                <span className="font-mono font-bold text-foreground" dir="ltr">{initialPhone}</span>
              </div>
            )}
            <div className="flex justify-between items-center">
              <span className="text-muted-foreground">نوع الحساب:</span>
              <span className="font-bold text-brand-blue bg-brand-blue/10 px-2 py-0.5 rounded-md">
                {roleName}
              </span>
            </div>
            <div className="flex justify-between items-center pt-2 border-t border-border/40">
              <span className="text-muted-foreground">حالة الحساب:</span>
              {status === "approved" ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/30">
                  تم التفعيل ✓
                </span>
              ) : status === "rejected" ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-destructive bg-destructive/10 px-2 py-0.5 rounded-full border border-destructive/30">
                  مرفوض
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 dark:text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded-full border border-amber-500/30">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-ping" />
                  بانتظار موافقة الإدارة
                </span>
              )}
            </div>
          </div>

          {status === "pending" && (
            <div className="p-3 bg-blue-500/10 border border-blue-500/20 rounded-xl flex items-start gap-2.5 text-xs text-blue-800 dark:text-blue-300">
              <ShieldCheck className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                نحرص في تطبيق <strong>جملتي</strong> على التحقق من صحة الحسابات لضمان بيئة تجارية آمنة وموثوقة بين التجار وأصحاب الماركت. ستفتح صفحتك تلقائياً فور التفعيل.
              </p>
            </div>
          )}
        </CardContent>

        <CardFooter className="flex flex-col gap-2 pb-5">
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full"
          >
            <Button className="w-full font-bold text-xs sm:text-sm h-10 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl gap-2 shadow-md shadow-emerald-600/20">
              <MessageCircle className="w-4 h-4" />
              تواصل مع الإدارة عبر واتساب للتعجيل
            </Button>
          </a>

          <form action={signOutAction} className="w-full">
            <Button type="submit" variant="outline" className="w-full font-bold text-xs sm:text-sm h-10 rounded-xl gap-1.5 border-border/60 cursor-pointer hover:bg-muted">
              <ArrowRight className="w-4 h-4" />
              تسجيل الخروج والعودة لشاشة الدخول
            </Button>
          </form>
        </CardFooter>
      </Card>
    </div>
  )
}
