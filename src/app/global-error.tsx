"use client"

import { useEffect } from "react"

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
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
    <html lang="ar" dir="rtl">
      <body className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-900 p-4 font-sans">
        <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-lg p-6 text-center space-y-4">
          <div className="text-3xl">⚠️</div>
          <h2 className="text-lg font-black">تعذر تحميل الصفحة مؤقتاً</h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            حدث انقطاع عابر في الاتصال بالخادم. يرجى إعادة المحاولة أو تحديث التطبيق.
          </p>
          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={() => reset()}
              className="flex-1 py-2.5 px-4 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-bold text-sm cursor-pointer"
            >
              إعادة المحاولة
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="flex-1 py-2.5 px-4 rounded-xl border border-slate-300 hover:bg-slate-100 text-slate-800 font-bold text-sm cursor-pointer"
            >
              تحديث الصفحة
            </button>
          </div>
        </div>
      </body>
    </html>
  )
}
