import { createServerClient } from "@supabase/ssr"
import { NextResponse, type NextRequest } from "next/server"
import { resilientFetch } from "@/utils/supabase/fetch-retry"

const GUARD_COOKIE_NAME = "jm_guard_v1"
const GUARD_TTL_SECONDS = 60

interface GuardPayload {
  u: string
  r: string | null
  a: string | null
  e: number
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = ""
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function fromBase64Url(str: string): Uint8Array | null {
  try {
    const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4)
    const binary = atob(padded)
    const out = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

async function getHmacKey(secret: string): Promise<CryptoKey> {
  const enc = new TextEncoder()
  return globalThis.crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  )
}

async function signGuardCookie(payload: GuardPayload, secret: string): Promise<string> {
  const enc = new TextEncoder()
  const body = toBase64Url(enc.encode(JSON.stringify(payload)))
  const key = await getHmacKey(secret)
  const sig = await globalThis.crypto.subtle.sign("HMAC", key, enc.encode(body))
  return `${body}.${toBase64Url(new Uint8Array(sig))}`
}

async function verifyGuardCookie(token: string | undefined, userId: string, secret: string): Promise<GuardPayload | null> {
  if (!token) return null
  const dotIdx = token.indexOf(".")
  if (dotIdx <= 0) return null

  const body = token.slice(0, dotIdx)
  const sigPart = token.slice(dotIdx + 1)
  const sigBytes = fromBase64Url(sigPart)
  const bodyBytes = fromBase64Url(body)
  if (!sigBytes || !bodyBytes) return null

  try {
    const key = await getHmacKey(secret)
    const ok = await globalThis.crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes.buffer as ArrayBuffer,
      new TextEncoder().encode(body)
    )
    if (!ok) return null

    const parsed = JSON.parse(new TextDecoder().decode(bodyBytes)) as GuardPayload
    if (!parsed || parsed.u !== userId || typeof parsed.e !== "number" || parsed.e <= Date.now()) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  })

  // 1. تخطي طلبات Prefetch وطلبات Server Actions (تتحقق الإجراءات الخادمية من الجلسة بنفسها)
  const isPrefetch =
    request.headers.get("next-router-prefetch") === "1" ||
    request.headers.get("purpose") === "prefetch" ||
    request.headers.has("x-middleware-prefetch")
  if (isPrefetch || request.headers.has("next-action")) {
    return supabaseResponse
  }

  const pathname = request.nextUrl.pathname
  const isAdminPath = pathname.startsWith("/admin")
  const isSupportPath = pathname.startsWith("/support")
  const isMerchantPath = pathname.startsWith("/dashboard")
  const isMaterialsPath = pathname.startsWith("/materials")
  const isProtectedPath = isAdminPath || isSupportPath || isMerchantPath || isMaterialsPath

  // 2. مسار الزائر السريع (0ms): إن لم توجد أي كوكيز جلسة Supabase، لا حاجة لأي اتصال شبكي
  const hasAuthCookie = request.cookies.getAll().some((c) => c.name.startsWith("sb-"))
  if (!hasAuthCookie) {
    if (isProtectedPath) {
      const url = request.nextUrl.clone()
      url.pathname = "/login"
      return NextResponse.redirect(url)
    }
    return supabaseResponse
  }

  try {
    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        global: {
          fetch: resilientFetch,
        },
        cookies: {
          getAll() {
            return request.cookies.getAll()
          },
          setAll(cookiesToSet) {
            cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
            supabaseResponse = NextResponse.next({
              request,
            })
            cookiesToSet.forEach(({ name, value, options }) =>
              supabaseResponse.cookies.set(name, value, options)
            )
          },
        },
      }
    )

    const {
      data: { user },
    } = await supabase.auth.getUser()

    // توجيه غير المسجلين عند محاولة دخول المسارات المحمية
    if (!user && isProtectedPath) {
      const url = request.nextUrl.clone()
      url.pathname = "/login"
      const res = NextResponse.redirect(url)
      res.cookies.delete(GUARD_COOKIE_NAME)
      return res
    }

    // فحص الحسابات المسجلة: قفل أي حساب معلق أو مرفوض تماماً عن كامل التطبيق
    if (user) {
      const isExcludedFromApprovalCheck =
        pathname.startsWith("/awaiting-approval") ||
        pathname.startsWith("/api") ||
        pathname.startsWith("/_next") ||
        pathname.includes(".")

      const guardSecret = process.env.SUPABASE_SERVICE_ROLE_KEY
      const cachedGuard = guardSecret
        ? await verifyGuardCookie(request.cookies.get(GUARD_COOKIE_NAME)?.value, user.id, guardSecret)
        : null

      let role: string | null = cachedGuard?.r ?? null
      let approvalStatus: string | null = cachedGuard?.a ?? null

      if (!cachedGuard) {
        const { data: profile } = await supabase
          .from("profiles")
          .select("role, approval_status")
          .eq("id", user.id)
          .single()

        role = profile?.role ?? null
        approvalStatus = profile?.approval_status ?? null

        if (
          guardSecret &&
          profile &&
          approvalStatus !== "pending" &&
          approvalStatus !== "rejected"
        ) {
          const signed = await signGuardCookie(
            {
              u: user.id,
              r: role,
              a: approvalStatus,
              e: Date.now() + GUARD_TTL_SECONDS * 1000,
            },
            guardSecret
          )
          supabaseResponse.cookies.set(GUARD_COOKIE_NAME, signed, {
            httpOnly: true,
            sameSite: "lax",
            secure: process.env.NODE_ENV === "production",
            maxAge: GUARD_TTL_SECONDS,
            path: "/",
          })
        }
      }

      // حظر الحسابات غير المفعلة (pending / rejected) من تصفح التطبيق بما فيه الرئيسية والسلة والمتاجر
      if (role !== "admin" && (approvalStatus === "pending" || approvalStatus === "rejected")) {
        if (!isExcludedFromApprovalCheck) {
          const url = request.nextUrl.clone()
          url.pathname = "/awaiting-approval"
          return NextResponse.redirect(url)
        }
        return supabaseResponse
      }

      // التحقق من صلاحيات الأدوار للمسارات المحمية
      if (isProtectedPath) {
        const unauthorized =
          (isMerchantPath && role !== "merchant" && role !== "merchant_staff") ||
          (isAdminPath && role !== "admin") ||
          (isSupportPath && role !== "support" && role !== "call_center" && role !== "admin") ||
          (isMaterialsPath && role !== "materials" && role !== "admin")

        if (unauthorized) {
          const url = request.nextUrl.clone()
          url.pathname = "/"
          return NextResponse.redirect(url)
        }
      }
    }
  } catch (err) {
    console.error("[proxy] Supabase session check error:", err)
  }

  return supabaseResponse
}
