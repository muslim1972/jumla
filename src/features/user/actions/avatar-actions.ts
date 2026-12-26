"use server"

import { createClient } from "@/utils/supabase/server"
import { supabaseAdmin } from "@/utils/supabase/admin"
import { revalidatePath, revalidateTag } from "next/cache"

const MAX_AVATAR_BYTES = 2 * 1024 * 1024 // 2 MB

type DetectedImage = {
  ext: "jpg" | "png" | "webp"
  contentType: "image/jpeg" | "image/png" | "image/webp"
}

/** التحقق من نوع الصورة عبر البايتات السحرية (Magic Bytes) لمنع SVG أو الملفات المزيفة */
function detectImageByMagicBytes(bytes: Uint8Array): DetectedImage | null {
  if (bytes.length < 12) return null

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ext: "jpg", contentType: "image/jpeg" }
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { ext: "png", contentType: "image/png" }
  }

  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { ext: "webp", contentType: "image/webp" }
  }

  return null
}

/** استخراج مسار الملف داخل بوكت avatars إذا كان تابعاً لنفس المستخدم */
function extractOwnedStoragePath(avatarUrl: string | null | undefined, userId: string): string | null {
  if (!avatarUrl) return null
  const marker = "/storage/v1/object/public/avatars/"
  const idx = avatarUrl.indexOf(marker)
  if (idx === -1) return null
  const rawPath = avatarUrl.slice(idx + marker.length).split("?")[0]
  if (!rawPath || !rawPath.startsWith(`${userId}/`)) return null
  return decodeURIComponent(rawPath)
}

async function getCurrentAvatarUrlSafe(userId: string): Promise<string | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("profiles")
      .select("avatar_url")
      .eq("id", userId)
      .single()
    if (error) return null
    return data?.avatar_url ?? null
  } catch {
    return null
  }
}

export async function uploadProfileAvatarAction(formData: FormData): Promise<{
  success?: boolean
  avatarUrl?: string
  error?: string
}> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: "يجب تسجيل الدخول أولاً" }
  }

  const file = formData.get("avatar")
  if (!(file instanceof File) || file.size === 0) {
    return { error: "يرجى اختيار صورة صالحة" }
  }

  if (file.size > MAX_AVATAR_BYTES) {
    return { error: "حجم الصورة يتجاوز الحد المسموح (2 ميجابايت كحد أقصى)" }
  }

  const arrayBuffer = await file.arrayBuffer()
  const bytes = new Uint8Array(arrayBuffer)
  const detected = detectImageByMagicBytes(bytes)

  if (!detected) {
    return { error: "صيغة الملف غير مدعومة. المسموح به فقط: JPG, PNG, WebP" }
  }

  const previousAvatarUrl = await getCurrentAvatarUrlSafe(user.id)
  const storagePath = `${user.id}/avatar-${Date.now()}.${detected.ext}`

  const { error: uploadError } = await supabaseAdmin.storage
    .from("avatars")
    .upload(storagePath, bytes, {
      contentType: detected.contentType,
      upsert: true,
    })

  if (uploadError) {
    console.error("[Avatar Upload Error]:", uploadError.message)
    return { error: "تعذر رفع الصورة. تأكد من تطبيق ترحيل قاعدة البيانات (DEC-66)." }
  }

  const { data: publicData } = supabaseAdmin.storage.from("avatars").getPublicUrl(storagePath)
  const publicUrl = publicData.publicUrl

  const { error: updateError } = await supabaseAdmin
    .from("profiles")
    .update({ avatar_url: publicUrl })
    .eq("id", user.id)

  if (updateError) {
    await supabaseAdmin.storage.from("avatars").remove([storagePath])
    console.error("[Avatar Profile Update Error]:", updateError.message)
    return { error: "تعذر حفظ رابط الصورة في الملف الشخصي." }
  }

  const oldPath = extractOwnedStoragePath(previousAvatarUrl, user.id)
  if (oldPath && oldPath !== storagePath) {
    await supabaseAdmin.storage.from("avatars").remove([oldPath])
  }

  revalidateTag("storefront-catalog", "max")
  revalidatePath("/", "layout")
  return { success: true, avatarUrl: publicUrl }
}

export async function removeProfileAvatarAction(): Promise<{
  success?: boolean
  error?: string
}> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { error: "يجب تسجيل الدخول أولاً" }
  }

  const previousAvatarUrl = await getCurrentAvatarUrlSafe(user.id)

  const { error: updateError } = await supabaseAdmin
    .from("profiles")
    .update({ avatar_url: null })
    .eq("id", user.id)

  if (updateError) {
    return { error: "تعذر إزالة صورة البروفايل" }
  }

  const oldPath = extractOwnedStoragePath(previousAvatarUrl, user.id)
  if (oldPath) {
    await supabaseAdmin.storage.from("avatars").remove([oldPath])
  }

  revalidateTag("storefront-catalog", "max")
  revalidatePath("/", "layout")
  return { success: true }
}
