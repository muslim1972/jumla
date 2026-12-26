"use client"

import { usePathname } from "next/navigation"
import { TopAnnouncementBar } from "@/components/global/top-announcement-bar"
import { PromoBanners } from "@/components/global/promo-banners"
import { resolveAdVisibility, type AdVisibilityConfig } from "@/lib/ad-visibility"
import { cn } from "@/lib/utils"

interface AdLayoutShellProps {
  children: React.ReactNode
  userRole?: string | null
  topBanners: any[]
  promoBanners: any[]
  adVisibility?: AdVisibilityConfig | null
}

export function AdLayoutShell({
  children,
  userRole,
  topBanners,
  promoBanners,
  adVisibility,
}: AdLayoutShellProps) {
  const pathname = usePathname()
  const { showTop, showBottom } = resolveAdVisibility(pathname, userRole, adVisibility)

  return (
    <>
      {showTop && <TopAnnouncementBar initialBanners={topBanners} forceVisible />}
      <main className={cn("flex-1", showBottom ? "pb-28 sm:pb-36" : "pb-0")}>
        {children}
      </main>
      {showBottom && <PromoBanners initialBanners={promoBanners} forceVisible />}
    </>
  )
}
