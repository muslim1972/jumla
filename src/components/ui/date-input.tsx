"use client"

import { useRef } from "react"
import { Calendar, X } from "lucide-react"
import { formatIsoDateToDisplay } from "@/lib/date-format"
import { cn } from "@/lib/utils"

interface DateInputProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  className?: string
  id?: string
  ariaLabel?: string
  disabled?: boolean
  clearable?: boolean
}

/**
 * مدخل تاريخ موحّد يعرض التنسيق الإنجليزي الثابت (D/M/YYYY) على جميع الأجهزة والمتصفحات
 * لتفادي تشوّه قناع <input type="date"> في أجهزة أندرويد العربية.
 */
export function DateInput({
  value,
  onChange,
  placeholder = "DD/MM/YYYY",
  className,
  id,
  ariaLabel,
  disabled = false,
  clearable = true,
}: DateInputProps) {
  const nativeRef = useRef<HTMLInputElement>(null)
  const displayValue = formatIsoDateToDisplay(value)

  return (
    <div
      className={cn(
        "relative flex h-8 w-full min-w-0 items-center justify-between gap-1.5 rounded-lg border border-input bg-background px-2.5 text-xs transition-colors focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30 dark:bg-input/30",
        disabled && "cursor-not-allowed opacity-50",
        className
      )}
    >
      <div className="pointer-events-none flex min-w-0 flex-1 items-center gap-1.5">
        <Calendar className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span
          dir="ltr"
          className={cn(
            "truncate font-medium tabular-nums",
            displayValue ? "text-foreground" : "text-muted-foreground"
          )}
        >
          {displayValue || placeholder}
        </span>
      </div>

      <input
        ref={nativeRef}
        id={id}
        type="date"
        lang="en-GB"
        dir="ltr"
        value={value}
        disabled={disabled}
        aria-label={ariaLabel || placeholder}
        onChange={(e) => onChange(e.target.value)}
        onClick={() => {
          try {
            nativeRef.current?.showPicker?.()
          } catch {
            // المتصفح يفتح المنتقي افتراضياً
          }
        }}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
      />

      {value && clearable && !disabled && (
        <button
          type="button"
          aria-label="مسح التاريخ"
          onClick={(e) => {
            e.stopPropagation()
            onChange("")
          }}
          className="relative z-10 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  )
}
