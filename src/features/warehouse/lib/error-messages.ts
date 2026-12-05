/** رسائل أخطاء إجراءات المخزن — تُخفي تفاصيل قاعدة البيانات عن واجهة المستخدم وتضمن العرض بالعربية. */
export function warehouseCatalogInsertErrorMessage(error: { code?: string; message?: string }): string {
  if (error.code === "23505" || /master_products_name_description_unique|duplicate key/i.test(error.message ?? "")) {
    return "توجد مادة بالاسم والوصف نفسيهما في الكتالوج. اختر المادة الموجودة أو عدّل الاسم أو الوصف."
  }
  if (error.code === "23514" || /master_products_barcode_format/i.test(error.message ?? "")) {
    return "صيغة الباركود غير مقبولة. استخدم 8 أو 12 أو 13 أو 14 رقماً، أو اتركه فارغاً."
  }
  return "تعذّرت إضافة المادة إلى الكتالوج المركزي. راجع البيانات وحاول مرة أخرى."
}

/** كشف غياب دالة RPC من schema cache لتفعيل المسار التوافقي */
export function isMissingRpcError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  if (error.code === "PGRST202" || error.code === "42883") return true
  const msg = error.message ?? ""
  return /could not find the function|schema cache|does not exist/i.test(msg)
}

/** تحويل أي رسالة خطأ تقنية أو إنجليزية إلى رسالة عربية واضحة للمستخدم */
export function translateWarehouseError(raw: string | null | undefined, fallback = "حدث خطأ غير متوقع أثناء تنفيذ العملية، يرجى المحاولة مرة أخرى."): string {
  const msg = (raw ?? "").trim()
  if (!msg) return fallback

  if (/could not find the function|schema cache/i.test(msg)) {
    return "تعذر تنفيذ الإجراء مؤقتاً بسبب تحديثات الخادم. يرجى إعادة المحاولة بعد قليل."
  }
  if (/row-level security|permission denied|not authorized|unauthorized/i.test(msg)) {
    return "لا تملك الصلاحية الكافية لتنفيذ هذا الإجراء."
  }
  if (/violates check constraint/i.test(msg)) {
    return "قيمة الحالة أو البيانات المدخلة غير صالحة وفق قواعد النظام."
  }
  if (/duplicate key|already exists/i.test(msg)) {
    return "هذا السجل موجود مسبقاً ولا يمكن تكراره."
  }
  if (/foreign key/i.test(msg)) {
    return "تعذر إتمام الإجراء لارتباط السجل ببيانات أخرى غير متوفرة."
  }
  if (/fetch failed|network|timeout|aborted|ECONN/i.test(msg)) {
    return "تعذر الاتصال بالخادم مؤقتاً، يرجى التحقق من الإنترنت والمحاولة مرة أخرى."
  }

  // إن كانت الرسالة تحتوي على حروف عربية، نعرضها كما هي (رسائل مخصصة من النظام)
  if (/[\u0600-\u06FF]/.test(msg)) {
    return msg
  }

  // أي خطأ إنجليزي بحت غير معروف يُسجّل في الخادم ويُعرض بالعربية للمستخدم
  console.error("[warehouse-error]", msg)
  return fallback
}
