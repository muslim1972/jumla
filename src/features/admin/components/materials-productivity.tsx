"use client"

import { useState, useEffect, useCallback, useMemo } from "react"
import { Search, Loader2, Users, TrendingUp, Award, AlertCircle, User, Store } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { DateInput } from "@/components/ui/date-input"
import {
  getAllEmployeesProductivity,
  type EmployeeCategory,
  type ProductivityRecord,
} from "@/features/admin/actions/employee-productivity-actions"
import { cn } from "@/lib/utils"

type CategoryFilter = "all" | EmployeeCategory

const CATEGORY_TABS: { key: CategoryFilter; label: string }[] = [
  { key: "all", label: "الكل" },
  { key: "support", label: "الدعم الفني" },
  { key: "materials", label: "إدارة المواد" },
  { key: "delivery", label: "التوصيل" },
  { key: "merchant_staff", label: "موظفو التجار" },
]

export function MaterialsProductivity() {
  const [startDate, setStartDate] = useState(() => {
    const d = new Date()
    d.setDate(1)
    return d.toISOString().split("T")[0]
  })

  const [endDate, setEndDate] = useState(() => {
    return new Date().toISOString().split("T")[0]
  })

  const [records, setRecords] = useState<ProductivityRecord[]>([])
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all")
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchProductivity = useCallback(async () => {
    if (!startDate || !endDate) return

    setIsLoading(true)
    setError(null)
    try {
      const data = await getAllEmployeesProductivity(startDate, endDate)
      setRecords(data)
    } catch (e: any) {
      setError(e.message || "حدث خطأ أثناء جلب البيانات")
    } finally {
      setIsLoading(false)
    }
  }, [startDate, endDate])

  useEffect(() => {
    fetchProductivity()
  }, [fetchProductivity])

  const countsByCategory = useMemo(() => {
    const counts: Record<CategoryFilter, number> = {
      all: records.length,
      materials: 0,
      support: 0,
      delivery: 0,
      merchant_staff: 0,
      other: 0,
    }
    for (const r of records) {
      counts[r.category] = (counts[r.category] || 0) + 1
    }
    return counts
  }, [records])

  const filteredRecords = useMemo(() => {
    if (categoryFilter === "all") return records
    return records.filter((r) => r.category === categoryFilter)
  }, [records, categoryFilter])

  const totalActions = useMemo(
    () => filteredRecords.reduce((sum, r) => sum + r.primaryScore, 0),
    [filteredRecords]
  )

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-brand-blue" />
            تقييم أداء موظفي المنصة
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            متابعة إنتاجية جميع الموظفين (الدعم الفني، إدارة المواد، التوصيل، وموظفي التجار) لحساب الأجور والمكافآت.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 bg-muted/30 p-2 rounded-xl border">
          <DateInput
            value={startDate}
            onChange={setStartDate}
            ariaLabel="من تاريخ"
            clearable={false}
            className="h-9 w-[140px] text-xs bg-background"
          />
          <span className="text-muted-foreground text-sm">إلى</span>
          <DateInput
            value={endDate}
            onChange={setEndDate}
            ariaLabel="إلى تاريخ"
            clearable={false}
            className="h-9 w-[140px] text-xs bg-background"
          />
          <Button
            size="sm"
            onClick={fetchProductivity}
            disabled={isLoading}
            className="h-9 px-4 bg-brand-blue hover:bg-brand-blue/90 text-white shadow-sm cursor-pointer"
          >
            {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
          </Button>
        </div>
      </div>

      {/* شريط تصنيف الموظفين */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {CATEGORY_TABS.map((tab) => {
          const isActive = categoryFilter === tab.key
          const count = countsByCategory[tab.key] || 0
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setCategoryFilter(tab.key)}
              className={cn(
                "px-3 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shrink-0 border",
                isActive
                  ? "bg-brand-blue text-white border-brand-blue shadow-xs"
                  : "bg-card text-muted-foreground border-border hover:text-foreground"
              )}
            >
              <span>{tab.label}</span>
              <span
                className={cn(
                  "px-1.5 py-0.2 rounded-full text-[10px] font-black tabular-nums",
                  isActive ? "bg-white/20 text-white" : "bg-muted text-foreground"
                )}
              >
                {count}
              </span>
            </button>
          )
        })}
      </div>

      {error && (
        <div className="p-4 bg-red-500/10 text-red-600 rounded-xl flex items-center gap-2 text-sm font-bold">
          <AlertCircle className="w-5 h-5 shrink-0" />
          {error}
        </div>
      )}

      {!isLoading && filteredRecords.length > 0 && (
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
          <Card className="bg-gradient-to-br from-brand-blue/5 to-transparent border-brand-blue/20">
            <CardHeader className="pb-1.5 pt-3 px-4">
              <CardTitle className="text-xs font-bold text-muted-foreground flex items-center gap-1.5">
                <Users className="w-4 h-4 text-brand-blue" />
                عدد الموظفين
              </CardTitle>
            </CardHeader>
            <CardContent className="pb-3 px-4">
              <div className="text-2xl font-black text-foreground tabular-nums">
                {filteredRecords.length.toLocaleString("en-US")}
              </div>
            </CardContent>
          </Card>

          <Card className="bg-gradient-to-br from-emerald-500/5 to-transparent border-emerald-500/20">
            <CardHeader className="pb-1.5 pt-3 px-4">
              <CardTitle className="text-xs font-bold text-muted-foreground flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4 text-emerald-600" />
                إجمالي الإنجازات
              </CardTitle>
            </CardHeader>
            <CardContent className="pb-3 px-4">
              <div className="text-2xl font-black text-foreground tabular-nums">
                {totalActions.toLocaleString("en-US")}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {isLoading ? (
          Array.from({ length: 3 }).map((_, i) => (
            <Card key={i} className="animate-pulse shadow-sm">
              <CardContent className="p-6">
                <div className="h-4 bg-muted rounded w-1/2 mb-4"></div>
                <div className="h-8 bg-muted rounded w-1/4"></div>
              </CardContent>
            </Card>
          ))
        ) : filteredRecords.length === 0 ? (
          <div className="col-span-full py-12 text-center bg-card rounded-xl border border-dashed">
            <Users className="w-12 h-12 text-muted-foreground/30 mx-auto mb-3" />
            <h3 className="text-lg font-bold text-foreground">لا توجد بيانات</h3>
            <p className="text-muted-foreground text-sm mt-1">
              لا يوجد موظفون في هذا التصنيف أو لا توجد قيود مسجلة في هذه الفترة.
            </p>
          </div>
        ) : (
          filteredRecords.map((record, index) => {
            const isTop = index === 0 && record.primaryScore > 0

            return (
              <Card
                key={record.employeeId}
                className={
                  isTop
                    ? "border-amber-200 bg-amber-50/30 dark:bg-amber-950/10 shadow-sm relative overflow-hidden"
                    : "shadow-sm relative overflow-hidden"
                }
              >
                {isTop && (
                  <div className="absolute top-0 right-0 w-16 h-16 bg-amber-100 dark:bg-amber-900/40 rounded-bl-full -mr-8 -mt-8 flex items-end justify-start p-3">
                    <Award className="w-5 h-5 text-amber-500 mt-6 ml-6" />
                  </div>
                )}

                <CardHeader className="pb-2 relative z-10">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full overflow-hidden border border-border bg-muted flex items-center justify-center shrink-0">
                      {record.avatarUrl ? (
                        <img
                          src={record.avatarUrl}
                          alt={record.employeeName}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <User className="w-5 h-5 text-muted-foreground" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <CardTitle className="text-base font-bold truncate">
                        {record.employeeName}
                      </CardTitle>
                      <CardDescription className="text-xs truncate">
                        {record.roleLabel}
                      </CardDescription>
                    </div>
                  </div>
                  {record.merchantName && (
                    <div className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-bold text-muted-foreground bg-muted/60 px-2 py-0.5 rounded-md w-fit">
                      <Store className="w-3 h-3 text-brand-orange" />
                      <span>متجر: {record.merchantName}</span>
                    </div>
                  )}
                </CardHeader>

                <CardContent className="relative z-10 space-y-3">
                  <div className="flex items-baseline gap-2">
                    <span className="text-3xl font-black tracking-tight text-brand-blue tabular-nums">
                      {record.primaryScore.toLocaleString("en-US")}
                    </span>
                    <span className="text-xs font-medium text-muted-foreground">
                      {record.primaryUnitLabel}
                    </span>
                  </div>

                  {record.breakdown.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {record.breakdown.map((b) => (
                        <span
                          key={b.label}
                          className="text-[10px] font-bold bg-muted/60 text-foreground/90 px-2 py-0.5 rounded-md tabular-nums"
                        >
                          {b.label}: {b.value.toLocaleString("en-US")}
                        </span>
                      ))}
                    </div>
                  )}

                  {isTop && (
                    <div className="text-xs font-bold text-amber-600 dark:text-amber-500 bg-amber-100 dark:bg-amber-900/40 inline-flex px-2 py-1 rounded-md">
                      الأعلى إنتاجية في هذه الفترة 🏆
                    </div>
                  )}
                </CardContent>
              </Card>
            )
          })
        )}
      </div>
    </div>
  )
}
