/**
 * غلاف fetch خادمي مرن لطلبات القراءة (GET / HEAD / OPTIONS)
 * يعالج عثرات الشبكة البادئة عند النهوض الأول (Cold Start / TLS Wakeup / 502-524)
 * دون إعادة محاولة أي طلب كتابة (POST / PUT / PATCH / DELETE) منعاً لتكرار العمليات.
 */
const RETRYABLE_METHODS = new Set(["GET", "HEAD", "OPTIONS"])
const RETRYABLE_STATUSES = new Set([502, 503, 504, 520, 522, 524])
const BACKOFF_MS = [150, 350]

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export const resilientFetch: typeof fetch = async (input, init) => {
  const method = (
    init?.method ||
    (typeof Request !== "undefined" && input instanceof Request ? input.method : "GET")
  ).toUpperCase()

  if (!RETRYABLE_METHODS.has(method)) {
    return fetch(input, init)
  }

  let lastError: unknown
  for (let attempt = 0; attempt <= BACKOFF_MS.length; attempt++) {
    try {
      const response = await fetch(input, init)
      if (!RETRYABLE_STATUSES.has(response.status) || attempt === BACKOFF_MS.length) {
        return response
      }
    } catch (err: any) {
      if (err?.name === "AbortError" || init?.signal?.aborted) {
        throw err
      }
      lastError = err
      if (attempt === BACKOFF_MS.length) {
        throw err
      }
    }

    await waitMs(BACKOFF_MS[attempt])
  }

  throw lastError
}
