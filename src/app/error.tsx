"use client"

import { useEffect } from "react"
import { Button } from "@/components/ui/button"
import { AlertTriangle, RefreshCw, Home } from "lucide-react"

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("App route error:", error)
    const msg = String(error?.message || "")
    const isStaleChunkOrAction =
      error?.name === "ChunkLoadError" ||
      msg.includes("ChunkLoadError") ||
      msg.includes("Loading chunk") ||
      msg.includes("Failed to fetch dynamically imported module") ||
      msg.includes("Failed to find Server Action")
    if (isStaleChunkOrAction && typeof window !== "undefined") {
      try {
        const last = Number(sessionStorage.getItem("jm_chunk_recover_ts") || "0")
        if (Date.now() - last > 15000) {
          sessionStorage.setItem("jm_chunk_recover_ts", String(Date.now()))
          window.location.reload()
        }
      } catch {
        // Ignore storage errors
      }
    }
  }, [error])

  return (
    <div className="flex flex-col items-center justify-center min-h-[60vh] px-4 text-center" dir="rtl">
      <div className="w-full max-w-md p-6 rounded-2xl bg-card border border-border shadow-lg space-y-4">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-amber-500/10 text-amber-600 flex items-center justify-center">
          <AlertTriangle className="w-7 h-7" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-lg font-black text-foreground">تعذر تحميل الصفحة مؤقتاً</h2>
          <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
            حدث انقطاع عابر أثناء الاتصال بالخادم أو تبديل الجلسة. يرجى المحاولة مرة أخرى.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2 pt-2">
          <Button
            onClick={() => reset()}
            className="flex-1 font-bold gap-2 bg-[var(--brand-orange)] hover:bg-[var(--brand-orange)]/90 text-white"
          >
            <RefreshCw className="w-4 h-4" />
            إعادة المحاولة
          </Button>
          <Button
            variant="outline"
            onClick={() => window.location.replace("/")}
            className="flex-1 font-bold gap-2"
          >
            <Home className="w-4 h-4" />
            تحديث الرئيسية
          </Button>
        </div>
      </div>
    </div>
  )
}
