const BAGHDAD_TIMEZONE = "Asia/Baghdad"

const dateFormatterEn = new Intl.DateTimeFormat("en-GB", {
  timeZone: BAGHDAD_TIMEZONE,
  day: "numeric",
  month: "numeric",
  year: "numeric",
})

const dateTimeFormatterEn = new Intl.DateTimeFormat("en-GB", {
  timeZone: BAGHDAD_TIMEZONE,
  day: "numeric",
  month: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
})

const timeFormatterEn = new Intl.DateTimeFormat("en-GB", {
  timeZone: BAGHDAD_TIMEZONE,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
})

function extractPartMap(parts: Intl.DateTimeFormatPart[]): Record<string, string> {
  const map: Record<string, string> = {}
  for (const part of parts) {
    if (part.type !== "literal") {
      map[part.type] = part.value
    }
  }
  return map
}

function toValidDate(input: string | Date | null | undefined): Date | null {
  if (input === null || input === undefined || input === "") return null
  const date = input instanceof Date ? input : new Date(input)
  return Number.isNaN(date.getTime()) ? null : date
}

function formatDayPeriodAr(dayPeriod: string | undefined): string {
  if (!dayPeriod) return ""
  const lower = dayPeriod.toLowerCase()
  if (lower.includes("am")) return "ص"
  if (lower.includes("pm")) return "م"
  return dayPeriod
}

/**
 * يحوّل سلسلة YYYY-MM-DD إلى تنسيق إنجليزي ثابت D/M/YYYY مثل 1/12/2026
 * دون المرور بـ Date لتفادي أي انزياح في المنطقة الزمنية.
 */
export function formatIsoDateToDisplay(isoYmd: string | null | undefined): string {
  if (!isoYmd || typeof isoYmd !== "string") return ""
  const match = isoYmd.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return ""
  const [, year, month, day] = match
  return `${Number(day)}/${Number(month)}/${year}`
}

/**
 * ينسّق التاريخ بأرقام إنجليزية ثابتة D/M/YYYY وفق توقيت بغداد.
 */
export function formatDateEn(input: string | Date | null | undefined): string {
  if (typeof input === "string") {
    const isoDisplay = formatIsoDateToDisplay(input)
    if (isoDisplay) return isoDisplay
  }
  const date = toValidDate(input)
  if (!date) return ""
  const parts = extractPartMap(dateFormatterEn.formatToParts(date))
  return `${Number(parts.day)}/${Number(parts.month)}/${parts.year}`
}

/**
 * ينسّق التاريخ والوقت بأرقام إنجليزية ثابتة: 19/12/2026 · 11:16 م
 */
export function formatDateTimeEn(input: string | Date | null | undefined): string {
  const date = toValidDate(input)
  if (!date) return ""
  const parts = extractPartMap(dateTimeFormatterEn.formatToParts(date))
  const period = formatDayPeriodAr(parts.dayPeriod)
  return `${Number(parts.day)}/${Number(parts.month)}/${parts.year} · ${Number(parts.hour)}:${parts.minute}${period ? ` ${period}` : ""}`
}

/**
 * ينسّق الوقت بأرقام إنجليزية ثابتة: 11:16 م
 */
export function formatTimeEn(input: string | Date | null | undefined): string {
  const date = toValidDate(input)
  if (!date) return ""
  const parts = extractPartMap(timeFormatterEn.formatToParts(date))
  const period = formatDayPeriodAr(parts.dayPeriod)
  return `${Number(parts.hour)}:${parts.minute}${period ? ` ${period}` : ""}`
}
