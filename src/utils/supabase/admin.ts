import { createClient } from "@supabase/supabase-js"
import { resilientFetch } from "@/utils/supabase/fetch-retry"

// عميل إداري موحد للخادم مع مناعة اتصال وتعطيل جلسات المتصفح غير اللازمة
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

export const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
  global: {
    fetch: resilientFetch,
  },
})
