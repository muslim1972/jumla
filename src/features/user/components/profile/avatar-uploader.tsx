"use client"

import { useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Camera, Loader2, Trash2, User, CheckCircle2, AlertCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  uploadProfileAvatarAction,
  removeProfileAvatarAction,
} from "@/features/user/actions/avatar-actions"

interface AvatarUploaderProps {
  initialAvatarUrl?: string | null
  variant?: "full" | "compact"
  label?: string
  onAvatarChange?: (newUrl: string | null) => void
}

export function AvatarUploader({
  initialAvatarUrl = null,
  variant = "full",
  label = "صورة البروفايل",
  onAvatarChange,
}: AvatarUploaderProps) {
  const router = useRouter()
  const inputRef = useRef<HTMLInputElement>(null)
  const [avatarUrl, setAvatarUrl] = useState<string | null>(initialAvatarUrl)
  const [isUploading, setIsUploading] = useState(false)
  const [status, setStatus] = useState<{ type: "success" | "error"; text: string } | null>(null)

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return

    if (file.size > 2 * 1024 * 1024) {
      setStatus({ type: "error", text: "الحد الأقصى لحجم الصورة 2 ميجابايت" })
      return
    }

    setIsUploading(true)
    setStatus(null)

    try {
      const formData = new FormData()
      formData.append("avatar", file)
      const res = await uploadProfileAvatarAction(formData)
      if (res.error) {
        setStatus({ type: "error", text: res.error })
      } else if (res.success) {
        const nextUrl = res.avatarUrl || null
        setAvatarUrl(nextUrl)
        onAvatarChange?.(nextUrl)
        setStatus({ type: "success", text: "تم تحديث الصورة بنجاح" })
        router.refresh()
      }
    } catch {
      setStatus({ type: "error", text: "حدث خطأ غير متوقع أثناء رفع الصورة" })
    } finally {
      setIsUploading(false)
    }
  }

  const handleRemove = async () => {
    if (!avatarUrl || isUploading) return
    setIsUploading(true)
    setStatus(null)

    try {
      const res = await removeProfileAvatarAction()
      if (res.error) {
        setStatus({ type: "error", text: res.error })
      } else if (res.success) {
        setAvatarUrl(null)
        onAvatarChange?.(null)
        setStatus({ type: "success", text: "تمت إزالة الصورة" })
        router.refresh()
      }
    } catch {
      setStatus({ type: "error", text: "تعذر إزالة الصورة" })
    } finally {
      setIsUploading(false)
    }
  }

  if (variant === "compact") {
    return (
      <div className="rounded-xl border border-primary/15 bg-background/80 px-2.5 py-2 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="relative w-10 h-10 rounded-full overflow-hidden border border-border bg-muted flex items-center justify-center shrink-0">
              {avatarUrl ? (
                <img src={avatarUrl} alt={label} className="w-full h-full object-cover" />
              ) : (
                <User className="w-5 h-5 text-muted-foreground" />
              )}
              {isUploading && (
                <div className="absolute inset-0 bg-black/45 flex items-center justify-center">
                  <Loader2 className="w-4 h-4 text-white animate-spin" />
                </div>
              )}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-foreground truncate">{label}</p>
              <p className="text-[10px] text-muted-foreground truncate">تظهر للجميع في صفحة متجرك</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleFileChange}
              className="hidden"
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isUploading}
              onClick={() => inputRef.current?.click()}
              className="h-8 px-2.5 text-[11px] font-bold gap-1 cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5 text-brand-orange" />
              <span>{avatarUrl ? "تغيير" : "إضافة صورة"}</span>
            </Button>
            {avatarUrl && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={isUploading}
                onClick={handleRemove}
                title="حذف الصورة"
                className="h-8 w-8 p-0 text-red-500 hover:text-red-600 hover:bg-red-500/10 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            )}
          </div>
        </div>

        {status && (
          <p
            className={cn(
              "text-[10px] font-bold flex items-center gap-1",
              status.type === "error" ? "text-red-600" : "text-emerald-600"
            )}
          >
            {status.type === "error" ? (
              <AlertCircle className="w-3 h-3 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3 h-3 shrink-0" />
            )}
            <span>{status.text}</span>
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3.5">
        <div className="relative w-16 h-16 rounded-full overflow-hidden border-2 border-brand-orange/30 bg-muted flex items-center justify-center shrink-0 shadow-sm">
          {avatarUrl ? (
            <img src={avatarUrl} alt={label} className="w-full h-full object-cover" />
          ) : (
            <User className="w-7 h-7 text-muted-foreground" />
          )}
          {isUploading && (
            <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
              <Loader2 className="w-5 h-5 text-white animate-spin" />
            </div>
          )}
        </div>

        <div className="flex-1 min-w-0 space-y-1.5">
          <div>
            <h3 className="text-sm font-bold text-foreground">{label}</h3>
            <p className="text-[11px] text-muted-foreground">
              JPG أو PNG أو WebP بحد أقصى 2 ميجابايت
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleFileChange}
              className="hidden"
            />
            <Button
              type="button"
              size="sm"
              disabled={isUploading}
              onClick={() => inputRef.current?.click()}
              className="h-8 px-3 text-xs font-bold bg-brand-orange hover:bg-brand-orange/90 text-white gap-1.5 cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>{avatarUrl ? "تغيير الصورة" : "رفع صورة"}</span>
            </Button>
            {avatarUrl && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isUploading}
                onClick={handleRemove}
                className="h-8 px-2.5 text-xs font-bold text-red-600 border-red-500/30 hover:bg-red-500/10 gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>حذف</span>
              </Button>
            )}
          </div>
        </div>
      </div>

      {status && (
        <div
          className={cn(
            "p-2.5 rounded-lg text-xs font-bold flex items-center gap-2",
            status.type === "error"
              ? "bg-red-500/10 text-red-600 border border-red-500/20"
              : "bg-emerald-500/10 text-emerald-600 border border-emerald-500/20"
          )}
        >
          {status.type === "error" ? (
            <AlertCircle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{status.text}</span>
        </div>
      )}
    </div>
  )
}
