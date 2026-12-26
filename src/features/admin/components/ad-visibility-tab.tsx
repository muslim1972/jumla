"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { CheckCircle2, AlertCircle, LayoutTemplate, Loader2, Save, Eye, EyeOff } from "lucide-react"
import {
  AD_PAGE_DEFINITIONS,
  normalizeAdVisibilityConfig,
  type AdPageKey,
  type AdVisibilityConfig,
} from "@/lib/ad-visibility"
import { updateAdVisibilitySettings } from "@/features/admin/actions"
import { cn } from "@/lib/utils"

interface AdVisibilityTabProps {
  initialConfig?: AdVisibilityConfig | null
}

export function AdVisibilityTab({ initialConfig }: AdVisibilityTabProps) {
  const router = useRouter()
  const [config, setConfig] = useState<Record<AdPageKey, { top: boolean; bottom: boolean }>>(() =>
    normalizeAdVisibilityConfig(initialConfig)
  )
  const [selectedPage, setSelectedPage] = useState<AdPageKey>("guest_home")
  const [isSaving, setIsSaving] = useState(false)
  const [status, setStatus] = useState<{ type: "success" | "error"; text: string } | null>(null)

  const currentRule = config[selectedPage]
  const currentDef = AD_PAGE_DEFINITIONS.find((d) => d.key === selectedPage)!

  const toggleRule = (field: "top" | "bottom", value: boolean) => {
    setStatus(null)
    setConfig((prev) => ({
      ...prev,
      [selectedPage]: {
        ...prev[selectedPage],
        [field]: value,
      },
    }))
  }

  const handleSave = async () => {
    setIsSaving(true)
    setStatus(null)
    try {
      const res = await updateAdVisibilitySettings(config)
      if (res.error) {
        setStatus({ type: "error", text: res.error })
      } else {
        setStatus({
          type: "success",
          text: "تم حفظ أماكن ظهور الإعلانات وتطبيقها فوراً على كافة الصفحات ✓",
        })
        router.refresh()
      }
    } catch {
      setStatus({ type: "error", text: "حدث خطأ غير متوقع أثناء الحفظ" })
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="max-w-4xl mx-auto space-y-4 animate-in fade-in duration-300">
      <Card className="border border-border/60 shadow-premium">
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-brand-orange/15 text-brand-orange">
              <LayoutTemplate className="w-5 h-5" />
            </span>
            <div>
              <CardTitle className="text-base sm:text-lg font-black text-foreground">
                التحكم بظهور الإعلانات في صفحات التطبيق
              </CardTitle>
              <CardDescription className="text-xs text-muted-foreground mt-0.5">
                اختر أي صفحة وحدد إظهار أو إخفاء الإعلان العلوي والسفلي؛ تتحرر مساحة الصفحة تلقائياً عند الإخفاء.
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-5">
          {status && (
            <div
              className={cn(
                "p-3 rounded-xl text-xs font-bold flex items-center gap-2 border",
                status.type === "error"
                  ? "bg-red-500/10 border-red-500/25 text-red-600"
                  : "bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300"
              )}
            >
              {status.type === "error" ? (
                <AlertCircle className="w-4 h-4 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              )}
              <span>{status.text}</span>
            </div>
          )}

          {/* اختيار الصفحة + مربعا الاختيار */}
          <div className="rounded-2xl border border-border/70 bg-muted/20 p-4 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="ad-page-select" className="text-xs font-black text-foreground">
                اختر الصفحة المطلوبة
              </Label>
              <Select
                value={selectedPage}
                onValueChange={(val) => {
                  if (val) setSelectedPage(val as AdPageKey)
                }}
              >
                <SelectTrigger id="ad-page-select" className="w-full bg-background h-10 text-xs sm:text-sm font-bold" dir="rtl">
                  <SelectValue placeholder="اختر الصفحة" />
                </SelectTrigger>
                <SelectContent dir="rtl">
                  {AD_PAGE_DEFINITIONS.map((page) => (
                    <SelectItem key={page.key} value={page.key} className="text-xs sm:text-sm font-bold">
                      {page.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">{currentDef.description}</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label
                className={cn(
                  "flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-all",
                  currentRule.top
                    ? "bg-brand-orange/10 border-brand-orange/40"
                    : "bg-background border-border/70 hover:bg-muted/40"
                )}
              >
                <input
                  type="checkbox"
                  checked={currentRule.top}
                  onChange={(e) => toggleRule("top", e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-brand-orange rounded cursor-pointer shrink-0"
                />
                <div className="space-y-0.5">
                  <span className="text-xs sm:text-sm font-black text-foreground block">
                    إظهار الإعلان العلوي
                  </span>
                  <span className="text-[11px] text-muted-foreground block">
                    الشريط الإعلاني المدفوع أعلى الصفحة
                  </span>
                </div>
              </label>

              <label
                className={cn(
                  "flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-all",
                  currentRule.bottom
                    ? "bg-purple-500/10 border-purple-500/40"
                    : "bg-background border-border/70 hover:bg-muted/40"
                )}
              >
                <input
                  type="checkbox"
                  checked={currentRule.bottom}
                  onChange={(e) => toggleRule("bottom", e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-purple-600 rounded cursor-pointer shrink-0"
                />
                <div className="space-y-0.5">
                  <span className="text-xs sm:text-sm font-black text-foreground block">
                    إظهار الإعلان السفلي
                  </span>
                  <span className="text-[11px] text-muted-foreground block">
                    سلايدر البانرات الترويجية أسفل الشاشة
                  </span>
                </div>
              </label>
            </div>

            <div className="flex justify-end pt-1">
              <Button
                type="button"
                onClick={handleSave}
                disabled={isSaving}
                className="bg-brand-orange hover:bg-brand-orange/90 text-white font-black text-xs sm:text-sm h-9 px-6 rounded-xl cursor-pointer gap-2 shadow-2xs"
              >
                {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                حفظ إعدادات الظهور
              </Button>
            </div>
          </div>

          {/* ملخص سريع لجميع الصفحات */}
          <div className="space-y-2">
            <h3 className="text-xs font-black text-muted-foreground">
              نظرة سريعة على كافة الصفحات (اضغط على أي صفحة لتعديلها)
            </h3>
            <div className="divide-y divide-border/50 rounded-xl border border-border/60 bg-background overflow-hidden">
              {AD_PAGE_DEFINITIONS.map((page) => {
                const rule = config[page.key]
                const isSelected = selectedPage === page.key
                return (
                  <button
                    key={page.key}
                    type="button"
                    onClick={() => setSelectedPage(page.key)}
                    className={cn(
                      "w-full px-3 py-2.5 flex items-center justify-between gap-2 text-right transition-colors cursor-pointer",
                      isSelected ? "bg-brand-orange/5" : "hover:bg-muted/40"
                    )}
                  >
                    <span className={cn("text-xs font-bold truncate", isSelected ? "text-brand-orange" : "text-foreground")}>
                      {page.label}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border",
                          rule.top
                            ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25"
                            : "bg-muted text-muted-foreground border-border/60"
                        )}
                      >
                        {rule.top ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                        علوي
                      </span>
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border",
                          rule.bottom
                            ? "bg-purple-500/10 text-purple-700 dark:text-purple-300 border-purple-500/25"
                            : "bg-muted text-muted-foreground border-border/60"
                        )}
                      >
                        {rule.bottom ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                        سفلي
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
