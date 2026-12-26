import { createBrowserClient } from "@supabase/ssr"

function createBrowserSupabase() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  )
}

type BrowserSupabaseClient = ReturnType<typeof createBrowserSupabase>

let browserClient: BrowserSupabaseClient | null = null

export function createClient(): BrowserSupabaseClient {
  if (typeof window === "undefined") {
    return createBrowserSupabase()
  }

  if (!browserClient) {
    browserClient = createBrowserSupabase()
  }

  return browserClient
}
