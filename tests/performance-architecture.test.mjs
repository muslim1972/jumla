import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

test("resilientFetch retries GET on 503/network error and never retries POST", async () => {
  const { resilientFetch } = await import("../src/utils/supabase/fetch-retry.ts")
  const originalFetch = globalThis.fetch

  try {
    let getCalls = 0
    globalThis.fetch = async () => {
      getCalls++
      if (getCalls < 3) {
        return new Response("Service Unavailable", { status: 503 })
      }
      return new Response("ok", { status: 200 })
    }

    const resGet = await resilientFetch("https://example.test/api", { method: "GET" })
    assert.equal(resGet.status, 200)
    assert.equal(getCalls, 3)

    let postCalls = 0
    globalThis.fetch = async () => {
      postCalls++
      return new Response("Service Unavailable", { status: 503 })
    }

    const resPost = await resilientFetch("https://example.test/api", { method: "POST" })
    assert.equal(resPost.status, 503)
    assert.equal(postCalls, 1)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("vercel.json pins region to fra1 and runs keep-alive daily", () => {
  const vercel = JSON.parse(readFileSync(resolve("vercel.json"), "utf8"))
  assert.deepEqual(vercel.regions, ["fra1"])
  assert.equal(vercel.crons[0].schedule, "0 3 * * *")
})

test("MerchantTabs uses Next.js Link prefetch and ResizeObserver without setTimeout", () => {
  const src = readFileSync(resolve("src/features/merchant/components/merchant-tabs.tsx"), "utf8")
  assert.ok(src.includes("<Link"))
  assert.ok(src.includes("prefetch={true}"))
  assert.ok(src.includes("ResizeObserver"))
  assert.ok(!src.includes("setTimeout(checkScroll"))
})

test("middleware skips guest queries, next-action, and uses signed session guard cookie", () => {
  const src = readFileSync(resolve("src/utils/supabase/middleware.ts"), "utf8")
  assert.ok(src.includes('request.headers.has("next-action")'))
  assert.ok(src.includes('c.name.startsWith("sb-")'))
  assert.ok(src.includes("jm_guard_v1"))
  assert.ok(src.includes("HMAC"))
})
