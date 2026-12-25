import test from "node:test"
import assert from "node:assert/strict"
import {
  formatIsoDateToDisplay,
  formatDateEn,
  formatDateTimeEn,
  formatTimeEn,
} from "../src/lib/date-format.ts"

const EASTERN_ARABIC_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/

test("formatIsoDateToDisplay formats YYYY-MM-DD as D/M/YYYY without timezone shift", () => {
  assert.equal(formatIsoDateToDisplay("2026-12-01"), "1/12/2026")
  assert.equal(formatIsoDateToDisplay("2026-01-05"), "5/1/2026")
  assert.equal(formatIsoDateToDisplay("2026-12-25"), "25/12/2026")
  assert.equal(formatIsoDateToDisplay(""), "")
  assert.equal(formatIsoDateToDisplay("invalid"), "")
})

test("formatDateEn outputs English digits only in Baghdad timezone", () => {
  assert.equal(formatDateEn("2026-12-01"), "1/12/2026")
  const out = formatDateEn("2026-12-19T20:16:00.000Z")
  assert.equal(out, "19/12/2026")
  assert.equal(EASTERN_ARABIC_DIGITS.test(out), false)
})

test("formatDateTimeEn and formatTimeEn output English digits and stable structure", () => {
  const dt = formatDateTimeEn("2026-12-19T20:16:00.000Z")
  assert.equal(dt, "19/12/2026 · 11:16 م")
  assert.equal(EASTERN_ARABIC_DIGITS.test(dt), false)

  const tm = formatTimeEn("2026-12-19T20:16:00.000Z")
  assert.equal(tm, "11:16 م")
  assert.equal(EASTERN_ARABIC_DIGITS.test(tm), false)
})
