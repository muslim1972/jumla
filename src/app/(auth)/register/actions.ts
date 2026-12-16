"use server"

import { createClient } from "@/utils/supabase/server"
import { redirect } from "next/navigation"
import { normalizeIrqiPhone, phoneToEmail } from "@/utils/phone"

export async function signUp(formData: FormData): Promise<{ error?: string } | void> {
  const phone = formData.get("phone") as string
  const password = formData.get("password") as string
  const full_name = (formData.get("full_name") as string || "").trim()
  const role = formData.get("role") as string
  const latStr = formData.get("latitude") as string
  const lngStr = formData.get("longitude") as string

  const latitude = latStr ? parseFloat(latStr) : null
  const longitude = lngStr ? parseFloat(lngStr) : null

  if (!full_name) {
    return { error: "يرجى إدخال الاسم الكامل" }
  }

  // الموقع الجغرافي إلزامي لتاجر التجزئة (guest) للتحقق الميداني
  if (
    role === "guest" &&
    (latitude === null || longitude === null || Number.isNaN(latitude) || Number.isNaN(longitude))
  ) {
    return { error: "يرجى تحديد الموقع الجغرافي للمحل / المتجر لإتمام التسجيل." }
  }

  // التسجيل برقم الهاتف: 11 رقماً تبدأ بـ07 (لا أكثر ولا أقل)
  const normalizedPhone = normalizeIrqiPhone(phone || "")
  const fakeEmail = phoneToEmail(phone || "")
  if (!normalizedPhone || !fakeEmail) {
    return { error: "رقم الهاتف غير صالح: يجب إدخال 11 رقماً تبدأ بـ07" }
  }

  if (!password || password.length < 6) {
    return { error: "كلمة المرور يجب أن تتكون من 6 أحرف على الأقل" }
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  // التحقق الاستباقي من عدم تكرار رقم الهاتف في جدول profiles
  if (supabaseUrl && supabaseServiceKey) {
    try {
      const { createClient: createAdminClient } = await import("@supabase/supabase-js")
      const adminClient = createAdminClient(supabaseUrl, supabaseServiceKey, {
        auth: { autoRefreshToken: false, persistSession: false }
      })
      const { data: existingProfile } = await adminClient
        .from("profiles")
        .select("id")
        .eq("phone", normalizedPhone)
        .maybeSingle()

      if (existingProfile) {
        return { error: "رقم الهاتف هذا مسجل مسبقاً في النظام، يرجى تسجيل الدخول أو استخدام رقم آخر." }
      }
    } catch (checkErr) {
      console.error("Pre-signup phone check error:", checkErr)
    }
  }

  const supabase = await createClient()

  // داخلياً يُسجَّل الحساب بالبريد الزائف المشتق من الرقم، والرقم الحقيقي يُحفظ في البيانات الوصفية
  // لينقله Trigger قاعدة البيانات إلى profiles.phone
  const { data, error } = await supabase.auth.signUp({
    email: fakeEmail,
    password,
    options: {
      data: {
        full_name,
        role,
        latitude,
        longitude,
        phone: normalizedPhone
      },
    },
  })

  if (error) {
    const msg = error.message.toLowerCase()
    if (msg.includes("already registered") || msg.includes("already exists") || msg.includes("user_already_exists")) {
      return { error: "رقم الهاتف هذا مسجل مسبقاً في النظام، يرجى تسجيل الدخول أو استخدام رقم آخر." }
    }
    if (msg.includes("password")) {
      return { error: "كلمة المرور ضعيفة أو غير صالحة: يجب أن تكون 6 أحرف على الأقل." }
    }
    return { error: "حدث خطأ أثناء إنشاء الحساب: " + error.message }
  }

  // في Supabase: عند تكرار البريد مع تفعيل حماية التعداد، يرجع user بدون identities
  if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    return { error: "رقم الهاتف هذا مسجل مسبقاً في النظام، يرجى تسجيل الدخول أو استخدام رقم آخر." }
  }

  // إرسال إشعار فوري لجميع مدراء النظام بالطلب الجديد
  try {
    if (supabaseUrl && supabaseServiceKey) {
      const { createClient: createAdminClient } = await import("@supabase/supabase-js")
      const adminClient = createAdminClient(supabaseUrl, supabaseServiceKey)
      
      const { data: admins } = await adminClient
        .from('profiles')
        .select('id')
        .eq('role', 'admin')

      if (admins && admins.length > 0) {
        const ROLE_NAMES: Record<string, string> = {
          guest: "مشتري / صاحب ماركت",
          merchant: "تاجر جملة",
          delivery: "مندوب توصيل",
          materials: "مسؤول مواد",
          support: "دعم فني",
        }
        const roleText = ROLE_NAMES[role] || role || "مستخدم جديد"
        const notifications = admins.map(adm => ({
          user_id: adm.id,
          title: "طلب تسجيل حساب جديد 🔔",
          message: `قام ${full_name || 'مستخدم جديد'} بالتسجيل كـ (${roleText}) برقم (${normalizedPhone}) وهو بانتظار موافقتك لتفعيل الحساب.`,
        }))

        await adminClient.from('notifications').insert(notifications)
      }
    }
  } catch (notifErr) {
    console.error("Failed to notify admins of new registration:", notifErr)
  }

  const queryParams = new URLSearchParams({
    name: full_name || "",
    phone: normalizedPhone,
    role: role || "guest"
  })

  return redirect(`/awaiting-approval?${queryParams.toString()}`)
}
