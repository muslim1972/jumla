"use server"

import { createClient } from "@/utils/supabase/server"
import { supabaseAdmin } from "@/utils/supabase/admin"
import { revalidatePath } from "next/cache"
import { getActorContext, hasPermission, type ActorContext } from "@/features/staff/lib/guard"
import { isMissingRpcError, translateWarehouseError } from "@/features/warehouse/lib/error-messages"
import type { AssignedPickingSummary } from "@/features/warehouse/lib/types"

// ============================================================================
// قوائم التجهيز: إصدار ← تعيين عامل تجهيز ← تأكيد الجمع (مع تثبيت المسؤولية)
// ← استلام المندوب. كل خطوة تثبّت الاسم والوقت في النظام.
// ============================================================================

function refresh() {
  revalidatePath("/dashboard/orders")
  revalidatePath("/dashboard/warehouses")
  revalidatePath("/dashboard/picking")
}

/** هل يملك الفاعل تصريح إدارة التجهيز؟ (التاجر أو موظف بصلاحية warehouse أو sales) */
function canManagePicking(ctx: ActorContext): boolean {
  return hasPermission(ctx, "warehouse") || hasPermission(ctx, "sales")
}

/** جلب المخزن الافتراضي للتاجر */
async function getDefaultWarehouseId(supabase: Awaited<ReturnType<typeof createClient>>, merchantId: string) {
  const { data } = await supabase
    .from("warehouses")
    .select("id")
    .eq("merchant_id", merchantId)
    .eq("is_default", true)
    .single()
  return data?.id ?? null
}

/**
 * إرسال الطلب إلى المخزن: يُنشئ/يعيد ضبط قائمة التجهيز ويحوّل حالة الطلب إلى «preparing».
 * يُستدعى من زر «إرسال للمخزن» أو تلقائياً من approveOrder عند تفعيل الوحدة.
 */
export async function sendOrderToWarehouse(orderId: string) {
  const supabase = await createClient()
  const ctx = await getActorContext()
  if (!ctx) return { error: "غير مصرح" }
  if (!canManagePicking(ctx)) return { error: "لا تملك صلاحية إدارة التجهيز" }
  if (!ctx.warehouseEnabled) return { error: "وحدة المخازن غير مفعلة لهذا المتجر" }

  const warehouseId = await getDefaultWarehouseId(supabase, ctx.merchantId)
  if (!warehouseId) return { error: "لا يوجد مخزن رئيسي — فعّل وحدة المخازن أولاً" }

  // الطلب ملك التاجر الفاعل وقيد الانتظار وبدون تعديلات معلقة
  const { data: order } = await supabase
    .from("orders")
    .select("id, merchant_id, status, user_id, invoice_number, pending_edits")
    .eq("id", orderId)
    .single()
  if (!order || order.merchant_id !== ctx.merchantId) return { error: "الطلب غير موجود" }
  if (order.status !== "pending") return { error: "الطلب لم يعد قيد الانتظار" }
  if (order.pending_edits) return { error: "لا يمكن التجهيز قبل موافقة المشتري على التعديلات المقترحة." }

  // عناصر الطلب → بنود القائمة (عبر supabaseAdmin بعد التحقق الصارم من ملكية الطلب للتاجر الأم)
  const { data: orderItems, error: itemsError } = await supabaseAdmin
    .from("order_items")
    .select("id, product_id, product_name, quantity, unit_type")
    .eq("order_id", orderId)
  if (itemsError || !orderItems || orderItems.length === 0) return { error: "تعذر جلب عناصر القائمة" }

  // قائمة قائمة؟ أعِد ضبطها
  const { data: existingList } = await supabase
    .from("picking_lists")
    .select("id, status")
    .eq("order_id", orderId)
    .maybeSingle()

  const now = new Date().toISOString()

  let listId: string
  if (existingList) {
    const { error: resetError } = await supabase
      .from("picking_lists")
      .update({
        status: "issued",
        issued_by: ctx.userId,
        issued_by_name: ctx.fullName,
        issued_at: now,
        picker_id: null,
        picker_name: null,
        picked_at: null,
        handed_over_at: null,
        handed_over_by: null,
        handed_over_name: null,
      })
      .eq("id", existingList.id)
    if (resetError) return { error: translateWarehouseError(resetError.message) }
    listId = existingList.id

    const { error: delItemsError } = await supabase
      .from("picking_list_items").delete().eq("picking_list_id", listId)
    if (delItemsError) return { error: translateWarehouseError(delItemsError.message) }
  } else {
    const { data: list, error: listError } = await supabase
      .from("picking_lists")
      .insert({
        merchant_id: ctx.merchantId,
        order_id: orderId,
        warehouse_id: warehouseId,
        status: "issued",
        issued_by: ctx.userId,
        issued_by_name: ctx.fullName,
        issued_at: now,
      })
      .select("id")
      .single()
    if (listError || !list) return { error: translateWarehouseError(listError?.message, "تعذر إنشاء القائمة") }
    listId = list.id
  }

  const { error: itemsInsertError } = await supabase.from("picking_list_items").insert(
    orderItems.map(it => ({
      picking_list_id: listId,
      order_item_id: it.id,
      product_id: it.product_id,
      product_name: it.product_name,
      unit_type: it.unit_type,
      ordered_quantity: it.quantity,
      confirmed_quantity: it.quantity,
      shortage_quantity: 0,
    }))
  )
  if (itemsInsertError) return { error: translateWarehouseError(itemsInsertError.message) }

  // الطلب يصبح «قيد التجهيز» — لا يظهر للمندوب بعد الآن حتى اكتمال الجمع
  const { error: statusError } = await supabase
    .from("orders")
    .update({ status: "preparing" })
    .eq("id", orderId)
    .eq("status", "pending")
  if (statusError) return { error: translateWarehouseError(statusError.message) }

  // إعلام المشتري بأن طلبه قيد التجهيز فعلياً
  if (order.user_id) await supabaseAdmin.from("notifications").insert({
    user_id: order.user_id,
    title: "طلبك قيد التجهيز",
    message: `بدأ تجهيز فاتورتك رقم #${order.invoice_number} في مخازن التاجر.\n[order_id:${order.id}]`,
  })

  refresh()
  return { success: true, list_id: listId }
}

/** تعيين عامل التجهيز — يثبّت اسمه على القائمة وفي النظام للمساءلة */
export async function assignPicker(listId: string, pickerStaffId: string) {
  const ctx = await getActorContext()
  if (!ctx) return { error: "غير مصرح" }
  if (!hasPermission(ctx, "warehouse")) return { error: "اعتماد القوائم لصاحب المتجر أو موظف المخازن" }

  const supabase = await createClient()
  const { data, error } = await supabase.rpc("assign_picking_worker", {
    p_list_id: listId,
    p_picker_staff_id: pickerStaffId,
  })

  let orderId: string | null = null
  let invoiceNum: number | null = null

  if (!error) {
    if (
      typeof data !== "object" ||
      data === null ||
      !("order_id" in data) ||
      typeof data.order_id !== "string" ||
      !("invoice_number" in data) ||
      (data.invoice_number !== null && typeof data.invoice_number !== "number")
    ) {
      return { error: "تم تحديث التعيين، لكن تعذر التحقق من بيانات إشعار العامل." }
    }
    orderId = data.order_id
    invoiceNum = data.invoice_number
  } else if (isMissingRpcError(error)) {
    // مسار توافقي آمن في حال لم تُطبّق دالة assign_picking_worker على السحابة بعد
    const { data: list } = await supabaseAdmin
      .from("picking_lists")
      .select("id, merchant_id, order_id, status")
      .eq("id", listId)
      .maybeSingle()

    if (!list || list.merchant_id !== ctx.merchantId) {
      return { error: "قائمة التجهيز غير موجودة" }
    }
    if (["dispatched", "handed_over", "completed", "cancelled"].includes(list.status)) {
      return { error: "لا يمكن تعيين عامل لقائمة منتهية أو منطلقة" }
    }

    const { data: picker } = await supabaseAdmin
      .from("profiles")
      .select("id, full_name, role, is_active, parent_merchant_id, permissions")
      .eq("id", pickerStaffId)
      .maybeSingle()

    if (
      !picker ||
      picker.role !== "merchant_staff" ||
      !picker.is_active ||
      picker.parent_merchant_id !== ctx.merchantId ||
      !(picker.permissions as string[] | null)?.includes("picking")
    ) {
      return { error: "عامل التجهيز يجب أن يكون موظفاً نشطاً بصلاحية التجهيز" }
    }

    const { data: orderRow } = await supabaseAdmin
      .from("orders")
      .select("invoice_number")
      .eq("id", list.order_id)
      .eq("merchant_id", ctx.merchantId)
      .maybeSingle()

    const { error: updErr } = await supabaseAdmin
      .from("picking_lists")
      .update({ picker_id: picker.id, picker_name: picker.full_name })
      .eq("id", list.id)

    if (updErr) return { error: translateWarehouseError(updErr.message) }
    orderId = list.order_id
    invoiceNum = orderRow?.invoice_number ?? null
  } else {
    return { error: translateWarehouseError(error.message) }
  }

  const invoiceNumber = invoiceNum == null
    ? "—"
    : String(invoiceNum).padStart(5, "0")
  const { error: notificationError } = await supabaseAdmin.from("notifications").insert({
    user_id: pickerStaffId,
    title: "تم تعيينك لجمع قائمة تجهيز",
    message: `تم تعيينك لجمع القائمة رقم #${invoiceNumber}. افتح الإشعار لمراجعة المواد وتأكيد الجمع.\n[order_id:${orderId}]`,
  })

  refresh()
  if (notificationError) {
    console.error("Picker assignment notification error:", notificationError.message)
    return {
      success: true,
      warning: "تم تعيين العامل، لكن تعذر تسجيل إشعاره داخل التطبيق. أبلغه مباشرة.",
    }
  }
  return { success: true }
}

export interface PickConfirmation {
  item_id: string           // معرّف picking_list_items
  confirmed_quantity: number
  shortage_reason?: string | null
}

/**
 * تأكيد الجمع: يثبّت الكميات المؤكدة والنقص وأسبابه، ويؤشر القائمة «جُمعت»،
 * ويعيد كميات النقص إلى المخزن (لم تُشحن فعلياً) بحركة موثقة تُحمّل مسؤوليتها
 * على عامل التجهيز المثبَّت اسمه.
 */
export async function confirmPicking(listId: string, confirmations: PickConfirmation[]) {
  const supabase = await createClient()
  const ctx = await getActorContext()
  if (!ctx) return { error: "غير مصرح" }

  const { data, error } = await supabase.rpc("confirm_picking_atomic", {
    p_list_id: listId,
    p_confirmations: confirmations,
  })

  if (!error) {
    if (
      typeof data !== "object" ||
      data === null ||
      !("success" in data) ||
      data.success !== true ||
      !("shortages" in data) ||
      typeof data.shortages !== "number"
    ) {
      return { error: "تعذر التحقق من نتيجة تأكيد الجمع" }
    }

    refresh()
    return { success: true, shortages: data.shortages }
  }

  if (!isMissingRpcError(error)) {
    return { error: translateWarehouseError(error.message) }
  }

  // مسار توافقي آمن في حال لم تُطبّق دالة confirm_picking_atomic على السحابة بعد
  const { data: list } = await supabaseAdmin
    .from("picking_lists")
    .select("id, merchant_id, warehouse_id, status, picker_id, picker_name")
    .eq("id", listId)
    .maybeSingle()

  if (!list || list.merchant_id !== ctx.merchantId) {
    return { error: "القائمة غير موجودة" }
  }

  const canConfirm =
    !ctx.isStaff ||
    hasPermission(ctx, "warehouse") ||
    (hasPermission(ctx, "picking") && list.picker_id === ctx.userId)

  if (!canConfirm) {
    return { error: "الجمع محصور بعامل التجهيز المعيّن أو موظف المخازن" }
  }

  if (list.status !== "issued") {
    return { error: "القائمة ليست في مرحلة الجمع" }
  }

  const { data: listItems, error: itemsErr } = await supabaseAdmin
    .from("picking_list_items")
    .select("id, product_id, unit_type, ordered_quantity")
    .eq("picking_list_id", list.id)

  if (itemsErr || !listItems || listItems.length === 0) {
    return { error: "تعذر جلب بنود القائمة" }
  }

  const itemsById = new Map(listItems.map(it => [it.id, it]))
  let shortageCount = 0

  for (const c of confirmations) {
    const it = itemsById.get(c.item_id)
    if (!it) return { error: "تتضمن البيانات بنداً لا يتبع هذه القائمة" }

    const confirmed = Math.max(0, Math.min(it.ordered_quantity, Math.trunc(c.confirmed_quantity)))
    const shortage = it.ordered_quantity - confirmed
    const reason = shortage > 0 ? ((c.shortage_reason || "").trim() || "غير محدد") : null

    const { error: updItemErr } = await supabaseAdmin
      .from("picking_list_items")
      .update({
        confirmed_quantity: confirmed,
        shortage_quantity: shortage,
        shortage_reason: reason,
      })
      .eq("id", it.id)

    if (updItemErr) return { error: translateWarehouseError(updItemErr.message) }

    if (shortage > 0) {
      shortageCount += 1
      if (it.product_id && list.warehouse_id) {
        const { data: prod } = await supabaseAdmin
          .from("products")
          .select("units")
          .eq("id", it.product_id)
          .eq("merchant_id", ctx.merchantId)
          .maybeSingle()

        const units = (prod?.units as Array<{ type?: string; multiplier_to_base?: number }> | null) ?? []
        const mult = units.find(u => u.type === it.unit_type)?.multiplier_to_base ?? 1
        const baseQty = Math.ceil(shortage * (mult > 0 ? mult : 1))

        if (baseQty > 0) {
          const { data: whItem } = await supabaseAdmin
            .from("warehouse_items")
            .select("id, quantity")
            .eq("merchant_id", ctx.merchantId)
            .eq("warehouse_id", list.warehouse_id)
            .eq("product_id", it.product_id)
            .maybeSingle()

          if (whItem) {
            const newBalance = (whItem.quantity || 0) + baseQty
            await supabaseAdmin
              .from("warehouse_items")
              .update({ quantity: newBalance, updated_at: new Date().toISOString() })
              .eq("id", whItem.id)

            await supabaseAdmin.from("warehouse_movements").insert({
              merchant_id: ctx.merchantId,
              warehouse_id: list.warehouse_id,
              product_id: it.product_id,
              kind: "shortage_return",
              quantity: baseQty,
              balance_after: newBalance,
              reference_type: "picking_list_items",
              reference_id: it.id,
              note: `إرجاع نقص قائمة التجهيز — المسؤول: ${list.picker_name || "غير معيّن"}`,
              performed_by: ctx.userId,
            })
          }
        }
      }
    }
  }

  const { error: updListErr } = await supabaseAdmin
    .from("picking_lists")
    .update({ status: "picked", picked_at: new Date().toISOString() })
    .eq("id", list.id)

  if (updListErr) return { error: translateWarehouseError(updListErr.message) }

  refresh()
  return { success: true, shortages: shortageCount }
}

/** إلغاء القائمة وإعادة الطلب إلى «بانتظار الموافقة» (مثلاً لتغيير طريقة المعالجة) */
export async function cancelPickingList(listId: string) {
  const supabase = await createClient()
  const ctx = await getActorContext()
  if (!ctx) return { error: "غير مصرح" }
  if (!canManagePicking(ctx)) return { error: "لا تملك صلاحية إدارة التجهيز" }

  const { data: list } = await supabase
    .from("picking_lists")
    .select("id, status, merchant_id, order_id")
    .eq("id", listId)
    .single()
  if (!list || list.merchant_id !== ctx.merchantId) return { error: "القائمة غير موجودة" }
  if (list.status === "handed_over") return { error: "لا يمكن إلغاء قائمة سُلّمت للمندوب" }

  const { error: cancelError } = await supabase
    .from("picking_lists")
    .update({ status: "cancelled" })
    .eq("id", listId)
  if (cancelError) return { error: translateWarehouseError(cancelError.message) }

  const { error: orderError } = await supabase
    .from("orders")
    .update({ status: "pending" })
    .eq("id", list.order_id)
    .eq("status", "preparing")
  if (orderError) return { error: translateWarehouseError(orderError.message) }

  refresh()
  return { success: true }
}

/** جلب قائمة التجهيز ببنودها لأمر بيع (للوحات التاجر والموظفين) */
export async function getPickingListByOrder(orderId: string) {
  const ctx = await getActorContext()
  if (!ctx) return { error: "غير مصرح" }

  const { data: list } = await supabaseAdmin
    .from("picking_lists")
    .select("*")
    .eq("order_id", orderId)
    .eq("merchant_id", ctx.merchantId)
    .maybeSingle()
  if (!list) return { list: null }

  // التحقق الصارم من صلاحية عرض القائمة (للموظف بصلاحية picking فقط: القائمة المسندة إليه حصراً)
  if (
    ctx.isStaff &&
    !hasPermission(ctx, "warehouse") &&
    !hasPermission(ctx, "sales") &&
    list.picker_id !== ctx.userId
  ) {
    return { error: "لا تملك صلاحية عرض هذه القائمة" }
  }

  const { data: items } = await supabaseAdmin
    .from("picking_list_items")
    .select("*")
    .eq("picking_list_id", list.id)

  const {data:order,error}=await supabaseAdmin.from("orders")
    .select("counter_name,cashier_received_at,counter_handed_at")
    .eq("id",orderId).eq("merchant_id",ctx.merchantId).single()
  if(error || !order) return {error:"تعذر التحقق من طريقة التسليم"}
  return { list: { ...list, items: items || [], counterName:order.counter_name,
    settled:!!order.cashier_received_at, handed:!!order.counter_handed_at } }
}

export async function getAssignedPickingLists() {
  const ctx = await getActorContext()
  if (!ctx) return { error: "غير مصرح" }
  if (!ctx.isStaff || !hasPermission(ctx, "picking")) {
    return { error: "هذه الصفحة مخصصة لموظف التجهيز" }
  }

  const supabase = await createClient()
  const { data, error } = await supabase.rpc("get_assigned_picking_lists")
  if (!error) {
    if (!Array.isArray(data) || !data.every(isAssignedPickingSummary)) {
      return { error: "تعذر قراءة قوائم التجهيز المعيّنة بصيغة صحيحة" }
    }
    return { lists: data }
  }

  if (!isMissingRpcError(error)) {
    return { error: translateWarehouseError(error.message) }
  }

  // مسار توافقي آمن في حال لم تُطبّق دالة get_assigned_picking_lists على السحابة بعد
  const { data: rows, error: fallbackErr } = await supabaseAdmin
    .from("picking_lists")
    .select("order_id, issued_at, status, orders(invoice_number, store_name)")
    .eq("merchant_id", ctx.merchantId)
    .eq("picker_id", ctx.userId)
    .in("status", ["issued", "picked"])
    .order("issued_at", { ascending: false })

  if (fallbackErr) {
    return { error: translateWarehouseError(fallbackErr.message) }
  }

  const lists: AssignedPickingSummary[] = (rows || []).map((r: any) => ({
    order_id: r.order_id,
    invoice_number: r.orders?.invoice_number ?? null,
    store_name: r.orders?.store_name ?? null,
    issued_at: r.issued_at ?? null,
    status: r.status === "picked" ? "picked" : "issued",
  }))

  return { lists }
}

function isAssignedPickingSummary(value: unknown): value is AssignedPickingSummary {
  if (typeof value !== "object" || value === null) return false
  if (!("order_id" in value) || typeof value.order_id !== "string") return false
  if (
    !("invoice_number" in value) ||
    (value.invoice_number !== null && typeof value.invoice_number !== "number")
  ) return false
  if (!("store_name" in value) || (value.store_name !== null && typeof value.store_name !== "string")) {
    return false
  }
  if (!("issued_at" in value) || (value.issued_at !== null && typeof value.issued_at !== "string")) {
    return false
  }
  return "status" in value && (value.status === "issued" || value.status === "picked")
}

/**
 * تأكيد استلام المندوب للقائمة عند التحميل — يثبّت اسم المندوب ووقت الاستلام،
 * ومن هنا تُحمَّل مسؤولية أي نقص لاحق على عامل التجهيز المثبَّت اسمه.
 */
export async function confirmPickupByRep(orderId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "غير مصرح" }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single()
  if (profileError) return { error: translateWarehouseError(profileError.message) }
  if (profile?.role !== "delivery") return { error: "هذا الإجراء للمندوبين فقط" }

  const { data, error } = await supabase.rpc("confirm_picking_handover", {
    p_order_id: orderId,
  })
  if (error) return { error: translateWarehouseError(error.message) }
  if (
    typeof data !== "object" ||
    data === null ||
    !("has_picking_list" in data) ||
    typeof data.has_picking_list !== "boolean"
  ) {
    return { error: "تعذر التحقق من نتيجة استلام القائمة" }
  }

  if (data.has_picking_list) {
    if (
      !("order_id" in data) ||
      typeof data.order_id !== "string" ||
      !("merchant_id" in data) ||
      typeof data.merchant_id !== "string" ||
      !("invoice_number" in data) ||
      (data.invoice_number !== null && typeof data.invoice_number !== "number") ||
      !("picker_name" in data) ||
      (data.picker_name !== null && typeof data.picker_name !== "string") ||
      !("already_confirmed" in data) ||
      typeof data.already_confirmed !== "boolean"
    ) {
      return { error: "تم تسجيل الاستلام، لكن تعذر التحقق من بيانات إشعار التاجر." }
    }

    if (!data.already_confirmed) {
      const invoiceNumber = data.invoice_number == null
        ? "—"
        : String(data.invoice_number).padStart(5, "0")
      const { error: notificationError } = await supabase.from("notifications").insert({
        user_id: data.merchant_id,
        title: "المندوب استلم القائمة",
        message: `استلم المندوب قائمة تجهيز الفاتورة #${invoiceNumber} (عامل التجهيز: ${data.picker_name || "غير معيَّن"}).\n[order_id:${data.order_id}]`,
      })
      if (notificationError) {
        console.error("Picking handover notification error:", notificationError.message)
        refresh()
        revalidatePath("/")
        return {
          success: true,
          warning: "تم تثبيت استلام المندوب، لكن تعذر تسجيل إشعار التاجر. أبلغه مباشرة.",
        }
      }
    }
  }

  revalidatePath("/")
  refresh()
  return { success: true }
}

/** تسليم الشحنة للسائق وانطلاقها للتوصيل مع تثبيت اسم السائق ورقم المركبة */
export async function dispatchPickingOrder(listId: string, driverName: string, vehiclePlate: string) {
  const ctx = await getActorContext()
  if (!ctx) return { error: "غير مصرح" }
  if (!hasPermission(ctx, "picking") && !hasPermission(ctx, "warehouse")) {
    return { error: "تسليم الشحنة محصور بمسؤول التجهيز أو إدارة المخازن" }
  }

  const cleanDriver = driverName.trim()
  const cleanPlate = vehiclePlate.trim()
  if (!cleanDriver) return { error: "يجب إدخال اسم السائق" }
  if (!cleanPlate) return { error: "يجب إدخال رقم مركبة التوصيل" }

  const supabase = await createClient()

  // محاولة عبر RPC المحصن أولاً
  const { data, error } = await supabase.rpc("dispatch_picking_order", {
    p_list_id: listId,
    p_driver_name: cleanDriver,
    p_vehicle_plate: cleanPlate,
  })

  if (!error && data?.success) {
    refresh()
    revalidatePath("/dashboard/orders")
    return { success: true, ...data }
  }

  // مسار توافقي مباشر في حال لم يُنفّذ ملف SQL بعد في السحابة
  const { data: list, error: listErr } = await supabase
    .from("picking_lists")
    .select("id, order_id, merchant_id, status")
    .eq("id", listId)
    .single()

  if (listErr || !list || list.merchant_id !== ctx.merchantId) {
    return { error: translateWarehouseError(listErr?.message, "تعذر العثور على قائمة التجهيز") }
  }

  const now = new Date().toISOString()

  const { error: updateListErr } = await supabase
    .from("picking_lists")
    .update({
      status: "dispatched",
      dispatched_driver_name: cleanDriver,
      dispatched_vehicle_plate: cleanPlate,
      dispatched_at: now,
      handed_over_at: now,
      handed_over_name: ctx.fullName || "مسؤول التجهيز",
    })
    .eq("id", list.id)

  if (updateListErr) return { error: translateWarehouseError(updateListErr.message) }

  const { error: updateOrderErr } = await supabase
    .from("orders")
    .update({
      status: "dispatched",
      dispatched_driver_name: cleanDriver,
      dispatched_vehicle_plate: cleanPlate,
      dispatched_at: now,
    })
    .eq("id", list.order_id)

  if (updateOrderErr) return { error: translateWarehouseError(updateOrderErr.message) }

  refresh()
  revalidatePath("/dashboard/orders")
  return { success: true, driver_name: cleanDriver, vehicle_plate: cleanPlate }
}

/** تأييد أمين المخزن لاستلام المواد المعادة من السائق وإرجاعها للرصيد */
export async function confirmWarehouseReturn(
  listId: string,
  returns: { item_id: string; returned_quantity: number; return_reason?: string }[]
) {
  const ctx = await getActorContext()
  if (!ctx) return { error: "غير مصرح" }
  if (!hasPermission(ctx, "warehouse")) {
    return { error: "تأييد المرتجع محصور بأمين المخزن" }
  }

  const supabase = await createClient()

  const { data, error } = await supabase.rpc("confirm_warehouse_return", {
    p_list_id: listId,
    p_returns: returns,
  })

  if (error) return { error: translateWarehouseError(error.message) }

  refresh()
  revalidatePath("/dashboard/orders")
  revalidatePath("/dashboard/cashier")
  return { success: true, ...data }
}

/** تسوية الفاتورة في مكتب الحسابات والقاصة (الحالات الثلاث) */
export async function settleCashierOrder(
  orderId: string,
  cashReceived: number,
  isCredit: boolean,
  notes?: string
) {
  const ctx = await getActorContext()
  if (!ctx) return { error: "غير مصرح" }
  if (!hasPermission(ctx, "cashier")) {
    return { error: "تسوية الفواتير وقبض النقد محصور بأمين الصندوق" }
  }

  const supabase = await createClient()

  // استدعاء دالة التسوية الذرية
  const { data, error } = await supabase.rpc("settle_cashier_order", {
    p_order_id: orderId,
    p_cash_received: cashReceived,
    p_is_credit: isCredit,
    p_notes: notes || null,
  })

  if (!error && data?.success) {
    refresh()
    revalidatePath("/dashboard/orders")
    revalidatePath("/dashboard/cashier")
    revalidatePath("/dashboard/debts")
    return { success: true, ...data }
  }

  if (!isMissingRpcError(error)) return {error:error?.message || "تعذرت التسوية"}
  // مسار توافقي مباشر في حال تأخر تنفيذ RPC
  const { data: order, error: orderErr } = await supabase
    .from("orders")
    .select("id, merchant_id, user_id, total_rounded, returned_amount, invoice_number")
    .eq("id", orderId)
    .single()

  if (orderErr || !order || order.merchant_id !== ctx.merchantId) {
    return { error: translateWarehouseError(orderErr?.message, "تعذر العثور على أمر البيع") }
  }

  const netRequired = Math.max(0, (order.total_rounded || 0) - (order.returned_amount || 0))

  if (isCredit) {
    // التحقق من قائمة الثقات
    const { data: trusted } = await supabase
      .from("trusted_buyers")
      .select("id")
      .eq("merchant_id", ctx.merchantId)
      .eq("buyer_id", order.user_id)
      .maybeSingle()

    if (!trusted) {
      return { error: "لا يمكن ترحيل آجل لمشتري غير مدرج في قائمة الثقات" }
    }
  } else if (cashReceived < netRequired) {
    return { error: `المبلغ المسدد أقل من الصافي المطلوب (${netRequired.toLocaleString()} د.ع)` }
  }

  const debtAmount = isCredit ? Math.max(0, netRequired - cashReceived) : 0
  const now = new Date().toISOString()

  const { error: updErr } = await supabase
    .from("orders")
    .update({
      status: "completed",
      amount_paid: cashReceived,
      is_credit: debtAmount > 0,
      delivered_at: now,
      cashier_received_at: now,
      cashier_staff_id: ctx.userId,
      cashier_staff_name: ctx.fullName || "أمين الصندوق",
      cashier_notes: notes?.trim() || null,
    })
    .eq("id", orderId)

  if (updErr) return { error: translateWarehouseError(updErr.message) }

  await supabase
    .from("picking_lists")
    .update({
      status: "completed",
      cashier_settled_at: now,
      cashier_settled_by: ctx.userId,
    })
    .eq("order_id", orderId)

  refresh()
  revalidatePath("/dashboard/orders")
  revalidatePath("/dashboard/cashier")
  revalidatePath("/dashboard/debts")

  return {
    success: true,
    order_id: order.id,
    invoice_number: order.invoice_number,
    cash_received: cashReceived,
    debt_amount: debtAmount,
    is_credit: debtAmount > 0,
    net_required: netRequired,
  }
}

/** بحث واستعلام سريع لفاتورة الكاشير برقم الفاتورة */
export async function getCashierInvoiceLookup(invoiceNumber: number) {
  const ctx = await getActorContext()
  if (!ctx) return { error: "غير مصرح" }
  if (!hasPermission(ctx, "cashier")) {
    return { error: "الاستعلام في فواتير الكاشير محصور بأمين الصندوق" }
  }

  const supabase = await createClient()

  // محاولة عبر RPC
  const { data: rpcData, error: rpcError } = await supabase.rpc("get_cashier_invoice_lookup", {
    p_merchant_id: ctx.merchantId,
    p_invoice_number: invoiceNumber,
  })

  if (!rpcError && rpcData?.order) {
    return { data: rpcData }
  }

  // مسار استعلام توافقي مباشر
  const { data: order, error: orderError } = await supabase
    .from("orders")
    .select(`
      id, invoice_number, status, store_name, phone, total_rounded,
      returned_amount, amount_paid, is_credit, dispatched_driver_name,
      dispatched_vehicle_plate, dispatched_at, created_at, user_id
    `)
    .eq("merchant_id", ctx.merchantId)
    .eq("invoice_number", invoiceNumber)
    .maybeSingle()

  if (orderError) return { error: translateWarehouseError(orderError.message) }
  if (!order) return { error: "لا توجد فاتورة بهذا الرقم" }

  // التحقق من قائمة الثقات
  const { data: trusted } = await supabase
    .from("trusted_buyers")
    .select("id")
    .eq("merchant_id", ctx.merchantId)
    .eq("buyer_id", order.user_id)
    .maybeSingle()

  // جلب قائمة التجهيز وبنودها
  const { data: pl } = await supabase
    .from("picking_lists")
    .select("id, status, picker_name, issued_at, picked_at, dispatched_at")
    .eq("order_id", order.id)
    .maybeSingle()

  let items: any[] = []
  if (pl) {
    const { data: rawItems } = await supabase
      .from("picking_list_items")
      .select(`
        id, product_name, unit_type, ordered_quantity, confirmed_quantity,
        returned_quantity, return_reason, return_confirmed_name, return_confirmed_at,
        order_item_id
      `)
      .eq("picking_list_id", pl.id)

    if (rawItems && rawItems.length > 0) {
      const orderItemIds = rawItems.map(it => it.order_item_id).filter(Boolean)
      const { data: orderItems } = await supabase
        .from("order_items")
        .select("id, product_price, quantity")
        .in("id", orderItemIds)

      const priceMap = new Map((orderItems || []).map(oi => [oi.id, oi]))

      items = rawItems.map(it => {
        const oi = priceMap.get(it.order_item_id)
        return {
          ...it,
          price_per_unit: oi?.product_price ?? 0,
          total_price: Number(oi?.product_price ?? 0) * Number(oi?.quantity ?? 0),
        }
      })
    }
  }

  return {
    data: {
      order: {
        ...order,
        is_trusted_buyer: !!trusted,
      },
      picking_list: pl ? { ...pl, items } : null,
    },
  }
}

export async function handCounterOrder(orderId:string){
  const ctx=await getActorContext()
  if(!ctx || (ctx.isStaff && !hasPermission(ctx,"picking"))) return {error:"غير مصرح"}
  const db=await createClient()
  const {error}=await db.rpc("hand_counter_order",{p_order:orderId})
  if(error) return {error:error.message}
  refresh()
  return {success:true}
}
