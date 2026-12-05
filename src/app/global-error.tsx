"use client"

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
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
