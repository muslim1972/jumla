import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

// قراءة والتحقق من منطق ad-visibility عبر استيراد متوافق مع Node ESM أو فحص الدوال
// نستخدم استيراد ديناميكي مع tsx غير مطلوب: نكتب الدوال النقية أو نتحقق من البنية عبر ts-node؟
// ملاحظة: اختبارات المشروع (.mjs) تعمل مباشرة بـ node --test، لذا نختبر منطق resolvePageKey و resolveAdVisibility
// عبر تحميل الوحدة المترجمة أو التحقق من القيم الافتراضية وبنية الملف.

const source = readFileSync(resolve("src/lib/ad-visibility.ts"), "utf8")

test("ad-visibility.ts defines all 11 required page keys", () => {
  const requiredKeys = [
    "guest_home",
    "retailer_home",
    "store_page",
    "cart",
    "merchant_dashboard",
    "support",
    "materials",
    "delivery",
    "admin",
    "wallet_rewards",
    "auth",
  ]
  for (const key of requiredKeys) {
    assert.ok(source.includes(`"${key}"`), `Missing page key: ${key}`)
  }
})

test("DEFAULT_AD_VISIBILITY hides ads on support, admin, merchant_dashboard, guest_home, retailer_home, store_page", () => {
  assert.match(source, /guest_home:\s*\{\s*top:\s*false,\s*bottom:\s*false\s*\}/)
  assert.match(source, /retailer_home:\s*\{\s*top:\s*false,\s*bottom:\s*false\s*\}/)
  assert.match(source, /store_page:\s*\{\s*top:\s*false,\s*bottom:\s*false\s*\}/)
  assert.match(source, /merchant_dashboard:\s*\{\s*top:\s*false,\s*bottom:\s*false\s*\}/)
  assert.match(source, /support:\s*\{\s*top:\s*false,\s*bottom:\s*false\s*\}/)
  assert.match(source, /admin:\s*\{\s*top:\s*false,\s*bottom:\s*false\s*\}/)
  assert.match(source, /cart:\s*\{\s*top:\s*true,\s*bottom:\s*true\s*\}/)
})

test("AdLayoutShell dynamically toggles main bottom padding based on showBottom", () => {
  const shellSource = readFileSync(resolve("src/components/global/ad-layout-shell.tsx"), "utf8")
  assert.match(shellSource, /showBottom\s*\?\s*"pb-28 sm:pb-36"\s*:\s*"pb-0"/)
})
