"use client"

import { useState, useTransition } from "react"
import * as XLSX from "xlsx"
import { AlertCircle, Check, CheckCircle2, FileUp, Loader2, RefreshCw, Table, Upload, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { checkExternalProductRows, importExternalProductRows } from "@/features/admin/actions/catalog-import-actions"

interface CatalogFileImportProps {
  categories: { id: string; name: string }[]
}

interface PreviewRow {
  id: string
  name: string
  description: string | null
  barcode: string | null
  unit: string | null
  price: number | null
}

function parseOptionalPrice(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= 0 ? Math.round(raw * 100) / 100 : null
  }
  const normalized = String(raw ?? "")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632))
    .replace(/[,،\s]/g, "")
    .replace(/[^\d.]/g, "")
  if (!normalized) return null
  const num = Number(normalized)
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) / 100 : null
}

export function CatalogFileImport({ categories: _categories }: CatalogFileImportProps) {
  const [file, setFile] = useState<File | null>(null)
  const [headers, setHeaders] = useState<string[]>([])
  const [data, setData] = useState<Record<string, unknown>[]>([])
  const [mapping, setMapping] = useState<Record<string, string>>({
    name: "",
    description: "",
    barcode: "",
    unit: "",
    price: "",
  })
  const [report, setReport] = useState<{ total: number; valid: number; duplicates: number } | null>(null)
  const [previewRows, setPreviewRows] = useState<PreviewRow[]>([])
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState("")
  const [successMsg, setSuccessMsg] = useState("")

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0]
    if (!selectedFile) return
    setFile(selectedFile)
    setError("")
    setSuccessMsg("")
    setReport(null)
    setPreviewRows([])

    const reader = new FileReader()
    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result
        const wb = XLSX.read(bstr, { type: "binary" })
        const wsname = wb.SheetNames[0]
        const ws = wb.Sheets[wsname]
        const json = XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false }) as unknown[][]

        if (json.length > 0) {
          const parsedHeaders = json[0].map((h) => String(h ?? "").trim()).filter(Boolean)
          setHeaders(parsedHeaders)

          // قراءة الصفوف الفعلية غير الفارغة فقط (تجنب الصفوف الممسوحة أو الفارغة في Excel)
          const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { blankrows: false, defval: "" })
          const nonEmptyRows = rawRows.filter((row) =>
            Object.values(row).some((val) => String(val ?? "").trim() !== "")
          )
          setData(nonEmptyRows)

          const newMapping = { name: "", description: "", barcode: "", unit: "", price: "" }
          parsedHeaders.forEach((h) => {
            const lower = h.toLowerCase()
            if (!newMapping.name && (lower.includes("اسم") || lower.includes("name"))) newMapping.name = h
            if (!newMapping.description && (lower.includes("وصف") || lower.includes("desc"))) newMapping.description = h
            if (!newMapping.barcode && (lower.includes("باركود") || lower.includes("barcode") || lower.includes("رمز"))) newMapping.barcode = h
            if (!newMapping.unit && (lower.includes("وحدة") || lower.includes("وحده") || lower.includes("الوحد") || lower.includes("unit") || lower.includes("قياس"))) newMapping.unit = h
            if (!newMapping.price && (lower.includes("سعر") || lower.includes("السعر") || lower.includes("price") || lower.includes("ثمن"))) newMapping.price = h
          })
          setMapping(newMapping)
        }
      } catch {
        setError("تعذر قراءة ملف Excel. تأكد من صحة التنسيق.")
      }
    }
    reader.readAsBinaryString(selectedFile)
  }

  const handleCheck = () => {
    if (!mapping.name) {
      setError("يجب تحديد عمود اسم المادة على الأقل.")
      return
    }
    setError("")
    setSuccessMsg("")

    startTransition(async () => {
      // استخراج الصفوف التي تحتوي على اسم مادة فعلي فقط
      const extracted: PreviewRow[] = []
      data.forEach((row, idx) => {
        const name = String(row[mapping.name] ?? "").trim()
        if (!name) return
        const descRaw = mapping.description ? String(row[mapping.description] ?? "").trim() : ""
        const barcodeRaw = mapping.barcode ? String(row[mapping.barcode] ?? "").trim() : ""
        const unitRaw = mapping.unit ? String(row[mapping.unit] ?? "").trim() : ""
        const priceVal = mapping.price ? parseOptionalPrice(row[mapping.price]) : null
        extracted.push({
          id: `row-${idx}`,
          name,
          description: descRaw || null,
          barcode: barcodeRaw || null,
          unit: unitRaw || null,
          price: priceVal,
        })
      })

      if (extracted.length === 0) {
        setError("لم يتم العثور على أي قيود صالحة تحتوي على اسم المادة.")
        return
      }

      const result = await checkExternalProductRows(
        extracted.map((r) => ({ name: r.name, description: r.description }))
      )
      if (!result.success) {
        setError(result.error || "تعذر فحص القيود.")
        return
      }

      const dupSet = new Set(result.duplicateIndexes)
      const validRows = extracted.filter((_, idx) => !dupSet.has(idx))

      setPreviewRows(validRows)
      setReport({
        total: extracted.length,
        valid: validRows.length,
        duplicates: result.duplicateIndexes.length,
      })
    })
  }

  const handleRemovePreviewRow = (id: string) => {
    setPreviewRows((prev) => {
      const next = prev.filter((r) => r.id !== id)
      setReport((rep) => (rep ? { ...rep, valid: next.length } : null))
      return next
    })
  }

  const handleImport = () => {
    if (previewRows.length === 0) {
      setError("لا توجد مواد قابلة للرفع.")
      return
    }
    setError("")
    setSuccessMsg("")

    startTransition(async () => {
      const result = await importExternalProductRows(
        previewRows.map((r) => ({
          name: r.name,
          description: r.description,
          barcode: r.barcode,
          unit: r.unit,
          price: r.price,
        }))
      )
      if (!result.success) {
        setError(result.error || "تعذر رفع المواد.")
        return
      }

      setSuccessMsg(`تم رفع ${result.insertedCount} مادة بنجاح إلى الكتالوج المركزي.`)
      setPreviewRows([])
      setReport(null)
    })
  }

  const dbColumns = [
    { key: "name", label: "اسم المادة", required: true },
    { key: "description", label: "الوصف", required: false },
    { key: "barcode", label: "الباركود", required: false },
    { key: "unit", label: "الوحدة", required: false },
    { key: "price", label: "السعر", required: false },
  ]

  const isReadyToImport = report !== null

  return (
    <Card className="border-border/70 shadow-xs">
      <CardHeader className="px-4 py-3 border-b border-border/50">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <CardTitle className="text-sm font-black">استيراد مواد من ملف Excel</CardTitle>
            <p className="text-[11px] text-muted-foreground">
              ارفع الملف، اربط الأعمدة، افحص القيود، ثم احذف أي مادة لا ترغب برفعها.
            </p>
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-3 sm:p-4 space-y-3">
        {/* شريط اختيار الملف وزر الإجراء الرئيسي */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <input
              type="file"
              accept=".xlsx, .xls, .csv"
              onChange={handleFileUpload}
              className="absolute inset-0 cursor-pointer opacity-0"
            />
            <Button variant="outline" size="sm" className="w-full h-8 text-xs justify-start font-bold">
              <FileUp className="ml-1.5 h-3.5 w-3.5 text-muted-foreground shrink-0" />
              <span className="truncate">{file ? file.name : "اختر ملف Excel (.xlsx / .csv)"}</span>
            </Button>
          </div>

          {file && !isReadyToImport && (
            <Button size="sm" onClick={handleCheck} disabled={isPending} className="h-8 text-xs font-bold">
              {isPending ? <Loader2 className="ml-1.5 h-3.5 w-3.5 animate-spin" /> : <Check className="ml-1.5 h-3.5 w-3.5" />}
              بدء الفحص والمعاينة
            </Button>
          )}

          {file && isReadyToImport && (
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                onClick={handleImport}
                disabled={isPending || previewRows.length === 0}
                className="h-8 text-xs font-bold bg-[var(--brand-orange)] hover:bg-[var(--brand-orange)]/90 text-white"
              >
                {isPending ? <Loader2 className="ml-1.5 h-3.5 w-3.5 animate-spin" /> : <Upload className="ml-1.5 h-3.5 w-3.5" />}
                بدء رفع المواد ({previewRows.length})
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleCheck}
                disabled={isPending}
                title="إعادة الفحص"
                className="h-8 px-2 text-xs"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
        </div>

        {/* ربط الأعمدة وتقرير الفحص متقابلان وبحجم مدمج */}
        {headers.length > 0 && (
          <div className="grid gap-3 md:grid-cols-2">
            {/* أعمدة قاعدة البيانات (الهدف) */}
            <div className="space-y-2 rounded-lg border p-3 bg-muted/25">
              <h3 className="text-xs font-black flex items-center gap-1.5 text-foreground">
                <Table className="h-3.5 w-3.5 text-brand-blue" /> أعمدة قاعدة البيانات (الهدف)
              </h3>
              <div className="space-y-1.5">
                {dbColumns.map((col) => (
                  <div key={col.key} className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      {col.label} {col.required && <span className="text-destructive">*</span>}
                    </span>
                    <Select
                      value={mapping[col.key]}
                      onValueChange={(val) => {
                        setMapping((prev) => ({ ...prev, [col.key]: val || "" }))
                        setReport(null)
                        setPreviewRows([])
                      }}
                    >
                      <SelectTrigger size="sm" className="w-[170px] h-7 text-xs bg-background">
                        <SelectValue placeholder={col.required ? "اختر عمود الملف" : "تجاهل / تجاوز"} />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="">{col.required ? "-- اختر عموداً --" : "-- تجاهل / تجاوز --"}</SelectItem>
                        {headers.map((h) => (
                          <SelectItem key={h} value={h} className="text-xs">{h}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ))}
              </div>
            </div>

            {/* تقرير الفحص */}
            <div className="space-y-2 rounded-lg border p-3 bg-muted/25">
              <h3 className="text-xs font-black flex items-center gap-1.5 text-foreground">
                <AlertCircle className="h-3.5 w-3.5 text-brand-orange" /> تقرير الفحص
              </h3>
              {report ? (
                <div className="space-y-1 text-xs">
                  <div className="flex justify-between items-center">
                    <span className="text-muted-foreground">إجمالي القيود في الملف:</span>
                    <span className="font-black tabular-nums">{report.total}</span>
                  </div>
                  <div className="flex justify-between items-center text-emerald-600 dark:text-emerald-400">
                    <span>قيود جديدة قابلة للاستيراد:</span>
                    <span className="font-black tabular-nums">{report.valid}</span>
                  </div>
                  <div className="flex justify-between items-center text-amber-600 dark:text-amber-400">
                    <span>قيود مكررة أو موجودة مسبقاً:</span>
                    <span className="font-black tabular-nums">{report.duplicates}</span>
                  </div>
                  <p className="text-[10px] text-muted-foreground pt-1">
                    * الفحص يتم بمطابقة الاسم والوصف مع الكتالوج المركزي.
                  </p>
                </div>
              ) : (
                <div className="flex h-20 items-center justify-center text-[11px] text-muted-foreground text-center">
                  اربط الأعمدة ثم اضغط «بدء الفحص والمعاينة» لعرض التقرير والقيود.
                </div>
              )}
            </div>
          </div>
        )}

        {/* حاوية معاينة القيود القابلة للاستيراد (تستوعب 6 سطور وتفعل السكرول لما زاد) */}
        {report && (
          <div className="rounded-lg border border-border overflow-hidden bg-card">
            <div className="px-3 py-1.5 bg-muted/40 border-b border-border flex items-center justify-between text-[11px] font-bold">
              <span>المواد الجاهزة للرفع ({previewRows.length})</span>
              <span className="text-muted-foreground font-normal">اضغط × لتجاوز أي مادة وعدم رفعها</span>
            </div>

            {previewRows.length === 0 ? (
              <div className="p-4 text-center text-xs text-muted-foreground">
                لا توجد مواد جديدة قابلة للاستيراد.
              </div>
            ) : (
              <div className="max-h-[240px] overflow-y-auto divide-y divide-border/60">
                {previewRows.map((row, idx) => (
                  <div
                    key={row.id}
                    className="flex items-center justify-between gap-2 px-3 h-10 text-xs hover:bg-muted/30 transition-colors"
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="text-[10px] font-mono text-muted-foreground w-5 shrink-0">{idx + 1}.</span>
                      <span className="font-bold text-foreground truncate">{row.name}</span>
                      {row.description && (
                        <span className="text-[11px] text-muted-foreground truncate hidden sm:inline">
                          — {row.description}
                        </span>
                      )}
                      {row.unit && (
                        <span className="text-[10px] font-bold text-brand-blue bg-brand-blue/10 px-1.5 py-0.5 rounded shrink-0">
                          {row.unit}
                        </span>
                      )}
                      {row.price !== null && (
                        <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded tabular-nums shrink-0">
                          {row.price.toLocaleString("en-US")} د.ع
                        </span>
                      )}
                      {row.barcode && (
                        <span className="text-[10px] font-mono text-muted-foreground bg-muted px-1.5 py-0.5 rounded shrink-0" dir="ltr">
                          {row.barcode}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemovePreviewRow(row.id)}
                      title="تجاوز هذه المادة وعدم رفعها"
                      aria-label={`تجاوز ${row.name}`}
                      className="p-1 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors shrink-0 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {error && (
          <p role="alert" className="text-xs font-bold text-destructive bg-destructive/10 p-2 rounded-md">
            {error}
          </p>
        )}

        {successMsg && (
          <p role="status" className="text-xs font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 p-2 rounded-md flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{successMsg}</span>
          </p>
        )}
      </CardContent>
    </Card>
  )
}
