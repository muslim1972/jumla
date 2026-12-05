"use client"

import { useEffect } from "react"

/**
 * تنظيف تلقائي لمرة واحدة لأي Service Worker قديم (sw.js / Serwist) عالق في المتصفح أو PWA
 * لأنه كان يعترض عمليات إعادة التوجيه 307 في Next.js ويسبب شاشة "This page couldn't load".
 * لا يمس OneSignalSDKWorker.js الخاص بالإشعارات.
 */
export function SwCleanup() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return

    navigator.serviceWorker.getRegistrations().then((registrations) => {
      for (const reg of registrations) {
        const scriptUrl = reg.active?.scriptURL || reg.waiting?.scriptURL || reg.installing?.scriptURL || ""
        if (scriptUrl.endsWith("/sw.js") || scriptUrl.includes("serwist")) {
          reg.unregister().catch(() => {})
        }
      }
    }).catch(() => {})
  }, [])

  return null
}
