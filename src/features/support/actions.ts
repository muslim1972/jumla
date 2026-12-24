"use server"

import { createClient } from "@/utils/supabase/server"
import { supabaseAdmin } from "@/utils/supabase/admin"
import { revalidatePath } from "next/cache"
import { roundTo250 } from "@/lib/round-to-250"
import { sendNotificationToRole, sendNotificationToUser } from "@/utils/onesignal"
import type {
  SupportActionType,
  SupportDashboardData,
  SupportMerchantOption,
  SupportMerchantProduct,
  SupportOperationLog,
  SupportOrder,
  SupportTicket,
  TicketCategory,
  TicketPriority,
  TicketReporterType,
  TicketStatus,
} from "./types"

const ALLOWED_SUPPORT_ROLES = new Set(["support", "call_center", "admin"])
const DELAY_THRESHOLD_MINUTES = 30

async function requireSupportAgent() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, full_name, role")
    .eq("id", user.id)
    .single()

  if (!profile || !profile.role || !ALLOWED_SUPPORT_ROLES.has(profile.role)) {
    return null
  }

  return {
    userId: user.id,
    role: profile.role,
    fullName: profile.full_name || "موظف الدعم",
  }
}

function isMissingSchemaError(err: { code?: string | null; message?: string | null } | null | undefined) {
  if (!err) return false
  const code = err.code || ""
  const msg = err.message || ""
  return (
    code === "42P01" ||
    code === "42703" ||
    code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("schema cache")
  )
}

export async function getSupportDashboardData(): Promise<SupportDashboardData> {
  const agent = await requireSupportAgent()
  if (!agent) {
    return {
      authorized: false,
      agentName: "",
      agentRole: "",
      migrationPending: false,
      kpis: { newOrders: 0, inProgressOrders: 0, delayedOrders: 0, openTickets: 0, completedOrders: 0 },
      orders: [],
      merchants: [],
      tickets: [],
      logs: [],
    }
  }

  // جلب الطلبات الحديثة + تذاكر الدعم + سجل عمليات الدعم بالتوازي
  const [ordersRes, ticketsRes, logsRes] = await Promise.all([
    supabaseAdmin
      .from("orders")
      .select(`
        id,
        invoice_number,
        status,
        subtotal,
        delivery_fee,
        total_rounded,
        created_at,
        store_name,
        phone,
        address,
        user_id,
        merchant_id,
        counter_actor,
        counter_name,
        order_items (
          id,
          product_id,
          product_name,
          quantity,
          product_price,
          unit_type
        )
      `)
      .order("created_at", { ascending: false })
      .limit(150),
    supabaseAdmin
      .from("support_tickets")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100),
    supabaseAdmin
      .from("support_operation_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(120),
  ])

  const migrationPending =
    isMissingSchemaError(ticketsRes.error) || isMissingSchemaError(logsRes.error)

  const rawOrders = ordersRes.data || []

  // جلب أسماء وأرقام هواتف التجار والمشترين في استعلام دُفعي واحد (OPS-05)
  const profileIds = Array.from(
    new Set(
      rawOrders
        .flatMap((o) => [o.user_id, o.merchant_id])
        .filter((id): id is string => Boolean(id))
    )
  )

  const profileMap = new Map<
    string,
    { id: string; full_name: string | null; store_name: string | null; phone: string | null }
  >()

  if (profileIds.length > 0) {
    const { data: profilesData } = await supabaseAdmin
      .from("profiles")
      .select("id, full_name, store_name, phone")
      .in("id", profileIds)

    for (const p of profilesData || []) {
      profileMap.set(p.id, p)
    }
  }

  // جلب قائمة التجار النشطين لفلتر «عرض طلبات كل تاجر على حدة»
  const { data: allMerchants } = await supabaseAdmin
    .from("profiles")
    .select("id, full_name, store_name, phone")
    .eq("role", "merchant")
    .order("store_name", { ascending: true })

  const merchants: SupportMerchantOption[] = (allMerchants || []).map((m) => ({
    id: m.id,
    name: m.store_name || m.full_name || "تاجر",
    phone: m.phone,
  }))

  const nowMs = Date.now()
  const orders: SupportOrder[] = rawOrders.map((o: any) => {
    const buyer = o.user_id ? profileMap.get(o.user_id) : undefined
    const merchant = profileMap.get(o.merchant_id)
    const minutesSince = Math.max(
      0,
      Math.floor((nowMs - new Date(o.created_at).getTime()) / 60000)
    )
    const isDelayed = o.status === "pending" && minutesSince >= DELAY_THRESHOLD_MINUTES

    return {
      id: o.id,
      invoice_number: o.invoice_number,
      status: o.status,
      subtotal: Number(o.subtotal || 0),
      delivery_fee: Number(o.delivery_fee || 0),
      total_rounded: Number(o.total_rounded || 0),
      created_at: o.created_at,
      store_name: o.store_name || "",
      phone: o.phone || "",
      address: o.address || "",
      user_id: o.user_id ?? null,
      merchant_id: o.merchant_id,
      counter_actor: o.counter_actor ?? null,
      counter_name: o.counter_name ?? null,
      support_notes: o.support_notes ?? null,
      buyer_name: o.counter_name
        ? `حضوري · ${o.counter_name}`
        : buyer?.store_name || buyer?.full_name || o.store_name || "مشتري",
      buyer_phone: buyer?.phone || o.phone || "",
      merchant_name: merchant?.store_name || merchant?.full_name || "تاجر",
      merchant_phone: merchant?.phone || "",
      is_delayed: isDelayed,
      minutes_since_created: minutesSince,
      items: (o.order_items || []).map((it: any) => ({
        id: it.id,
        product_id: it.product_id ?? null,
        product_name: it.product_name,
        quantity: Number(it.quantity || 0),
        product_price: Number(it.product_price || 0),
        unit_type: it.unit_type || "وحدة",
      })),
    }
  })

  const tickets: SupportTicket[] = ticketsRes.error ? [] : (ticketsRes.data as SupportTicket[]) || []
  const logs: SupportOperationLog[] = logsRes.error
    ? []
    : (logsRes.data as SupportOperationLog[]) || []

  const newOrders = orders.filter((o) => o.status === "pending").length
  const delayedOrders = orders.filter((o) => o.is_delayed).length
  const inProgressOrders = orders.filter((o) =>
    ["preparing", "approved", "dispatched"].includes(o.status)
  ).length
  const completedOrders = orders.filter((o) =>
    ["delivered", "completed"].includes(o.status)
  ).length
  const openTickets = tickets.filter((t) => t.status !== "resolved").length

  return {
    authorized: true,
    agentName: agent.fullName,
    agentRole: agent.role,
    migrationPending,
    kpis: {
      newOrders,
      inProgressOrders,
      delayedOrders,
      openTickets,
      completedOrders,
    },
    orders,
    merchants,
    tickets,
    logs,
  }
}

export async function getMerchantCatalogForSupport(
  merchantId: string,
  search = ""
): Promise<{ success: boolean; products?: SupportMerchantProduct[]; error?: string }> {
  const agent = await requireSupportAgent()
  if (!agent) return { success: false, error: "صلاحيات غير كافية" }
  if (!merchantId) return { success: false, error: "معرّف التاجر مطلوب" }

  const cleanSearch = search.trim().slice(0, 80).replace(/[%_\\]/g, "")
  let query = supabaseAdmin
    .from("products")
    .select("id, name, price, unit_type, units, stock_quantity")
    .eq("merchant_id", merchantId)
    .gt("stock_quantity", 0)
    .order("name", { ascending: true })
    .limit(40)

  if (cleanSearch) {
    query = query.ilike("name", `%${cleanSearch}%`)
  }

  const { data, error } = await query
  if (error) return { success: false, error: "تعذر جلب منتجات التاجر" }

  const products: SupportMerchantProduct[] = (data || []).flatMap((p: any) => {
    const units: { type: string; price?: number; multiplier_to_base?: number }[] =
      Array.isArray(p.units) && p.units.length > 0
        ? p.units
        : [{ type: p.unit_type || "وحدة", price: p.price }]

    return units
      .map((u) => ({
        id: String(p.id),
        name: String(p.name),
        unit: String(u.type || p.unit_type || "وحدة"),
        price: Number(u.price || p.price || 0),
        stock: Math.floor(Number(p.stock_quantity || 0) / Number(u.multiplier_to_base || 1)),
      }))
      .filter((u) => u.price > 0 && u.stock > 0)
  })

  return { success: true, products }
}

export async function applySupportOrderIntervention(input: {
  orderId: string
  reason: string
  notes?: string
  existingUpdates: { id: string; quantity: number }[]
  removedIds: string[]
  addedItems: { productId: string; unitType: string; quantity: number }[]
}): Promise<{
  success: boolean
  mode?: "applied" | "pending_merchant"
  message?: string
  error?: string
}> {
  const agent = await requireSupportAgent()
  if (!agent) return { success: false, error: "صلاحيات غير كافية" }

  const reason = (input.reason || "").trim()
  if (reason.length < 3) {
    return { success: false, error: "يجب كتابة سبب التعديل (3 أحرف على الأقل)." }
  }

  const { data: order, error: orderErr } = await supabaseAdmin
    .from("orders")
    .select("*, order_items(*)")
    .eq("id", input.orderId)
    .single()

  if (orderErr || !order) {
    return { success: false, error: "الطلب غير موجود." }
  }

  if (["completed", "cancelled", "rejected"].includes(order.status)) {
    return { success: false, error: "لا يمكن تعديل طلب مكتمل أو ملغى أو مرفوض." }
  }

  const currentItems = (order.order_items || []) as {
    id: string
    product_id: string | null
    product_name: string
    product_price: number
    quantity: number
    unit_type: string
  }[]

  const removedSet = new Set(input.removedIds || [])
  const updateMap = new Map<string, number>()
  for (const u of input.existingUpdates || []) {
    if (Number.isInteger(u.quantity) && u.quantity > 0) {
      updateMap.set(u.id, u.quantity)
    }
  }

  // التحقق من أسعار ووحدات المواد المضافة من جدول products الخاص بنفس التاجر حصراً
  const addedToInsert: {
    order_id: string
    product_id: string
    product_name: string
    product_price: number
    quantity: number
    unit_type: string
  }[] = []

  const addedIds = Array.from(new Set((input.addedItems || []).map((a) => a.productId)))
  if (addedIds.length > 0) {
    const { data: merchantProducts, error: prodErr } = await supabaseAdmin
      .from("products")
      .select("id, name, price, unit_type, units")
      .eq("merchant_id", order.merchant_id)
      .in("id", addedIds)

    if (prodErr) return { success: false, error: "تعذر التحقق من منتجات التاجر." }
    const prodMap = new Map((merchantProducts || []).map((p: any) => [String(p.id), p]))

    for (const add of input.addedItems || []) {
      if (!Number.isInteger(add.quantity) || add.quantity < 1) {
        return { success: false, error: "كمية المنتج المضاف غير صالحة." }
      }
      const p = prodMap.get(add.productId)
      if (!p) {
        return { success: false, error: "أحد المنتجات المضافة لا يتبع لهذا التاجر." }
      }
      const units: { type: string; price?: number }[] =
        Array.isArray(p.units) && p.units.length > 0
          ? p.units
          : [{ type: p.unit_type || "وحدة", price: p.price }]
      const matchedUnit = units.find((u) => u.type === add.unitType)
      if (!matchedUnit) {
        return { success: false, error: `الوحدة غير متاحة للمنتج ${p.name}` }
      }
      const officialPrice = Number(matchedUnit.price || p.price || 0)
      if (officialPrice <= 0) {
        return { success: false, error: `سعر المنتج ${p.name} غير صالح.` }
      }
      addedToInsert.push({
        order_id: order.id,
        product_id: p.id,
        product_name: p.name,
        product_price: officialPrice,
        quantity: add.quantity,
        unit_type: matchedUnit.type,
      })
    }
  }

  // بناء ملخص التغييرات واللقطة قبل/بعد
  const changeParts: string[] = []
  let primaryAction: SupportActionType = "update_notes"

  const resultingItems = currentItems
    .filter((it) => {
      if (removedSet.has(it.id)) {
        changeParts.push(`حذف: ${it.product_name} (كان ${it.quantity} ${it.unit_type})`)
        primaryAction = "remove_item"
        return false
      }
      return true
    })
    .map((it) => {
      const nextQty = updateMap.get(it.id)
      if (nextQty !== undefined && nextQty !== it.quantity) {
        changeParts.push(`تعديل ${it.product_name}: ${it.quantity} ← ${nextQty} ${it.unit_type}`)
        primaryAction = "update_qty"
        return { ...it, quantity: nextQty }
      }
      return it
    })

  for (const added of addedToInsert) {
    resultingItems.push({
      id: "new",
      product_id: added.product_id,
      product_name: added.product_name,
      product_price: added.product_price,
      quantity: added.quantity,
      unit_type: added.unit_type,
    })
    changeParts.push(`إضافة: ${added.product_name} (${added.quantity} ${added.unit_type})`)
    primaryAction = "add_item"
  }

  if (resultingItems.length === 0) {
    return { success: false, error: "لا يمكن تفريغ الطلب من جميع المواد." }
  }

  const trimmedNotes = input.notes?.trim() ?? ""
  const notesChanged = trimmedNotes !== "" && trimmedNotes !== (order.support_notes || "")
  if (notesChanged) {
    changeParts.push(`ملاحظة الدعم: ${trimmedNotes}`)
  }

  if (changeParts.length === 0) {
    return { success: false, error: "لم تقم بأي تغيير على الطلب." }
  }

  const newSubtotal = resultingItems.reduce(
    (sum, it) => sum + Number(it.product_price) * Number(it.quantity),
    0
  )
  const newTotalRounded = roundTo250(newSubtotal + Number(order.delivery_fee || 0))
  const changesSummary = changeParts.join(" | ")

  const beforeSnapshot = {
    subtotal: Number(order.subtotal || 0),
    total_rounded: Number(order.total_rounded || 0),
    support_notes: order.support_notes ?? null,
    items: currentItems.map((it) => ({
      name: it.product_name,
      qty: it.quantity,
      unit: it.unit_type,
      price: it.product_price,
    })),
  }

  const afterSnapshot = {
    subtotal: newSubtotal,
    total_rounded: newTotalRounded,
    support_notes: notesChanged ? trimmedNotes : (order.support_notes ?? null),
    items: resultingItems.map((it) => ({
      name: it.product_name,
      qty: it.quantity,
      unit: it.unit_type,
      price: it.product_price,
    })),
  }

  // الحماية المالية: الفاتورة المعتمدة من التاجر لا تُعدّل نهائياً إلا بموافقته
  const isDirectlyEditable = order.status === "pending" && !order.counter_actor

  if (isDirectlyEditable) {
    if (removedSet.size > 0) {
      const { error: delErr } = await supabaseAdmin
        .from("order_items")
        .delete()
        .in("id", Array.from(removedSet))
        .eq("order_id", order.id)
      if (delErr) return { success: false, error: "تعذر حذف المواد المحددة." }
    }

    for (const it of currentItems) {
      if (removedSet.has(it.id)) continue
      const nextQty = updateMap.get(it.id)
      if (nextQty !== undefined && nextQty !== it.quantity) {
        const { error: updErr } = await supabaseAdmin
          .from("order_items")
          .update({ quantity: nextQty })
          .eq("id", it.id)
          .eq("order_id", order.id)
        if (updErr) return { success: false, error: `تعذر تحديث كمية ${it.product_name}` }
      }
    }

    if (addedToInsert.length > 0) {
      const { error: insErr } = await supabaseAdmin.from("order_items").insert(addedToInsert)
      if (insErr) return { success: false, error: "تعذر إضافة المواد الجديدة للطلب." }
    }

    const orderUpdatePayload: Record<string, unknown> = {
      subtotal: newSubtotal,
      total_rounded: newTotalRounded,
    }
    if (notesChanged) {
      orderUpdatePayload.support_notes = trimmedNotes
    }

    const { error: ordUpdErr } = await supabaseAdmin
      .from("orders")
      .update(orderUpdatePayload)
      .eq("id", order.id)

    // إذا كان عمود support_notes غير موجود بعد في السحابة، نحدث المبلغ فقط
    if (ordUpdErr && isMissingSchemaError(ordUpdErr)) {
      const { error: fallbackErr } = await supabaseAdmin
        .from("orders")
        .update({ subtotal: newSubtotal, total_rounded: newTotalRounded })
        .eq("id", order.id)
      if (fallbackErr) return { success: false, error: "تعذر تحديث إجمالي الطلب." }
    } else if (ordUpdErr) {
      return { success: false, error: "تعذر تحديث بيانات الطلب." }
    }

    // إشعار تلقائي للتاجر بالتعديل
    const notifMsg = `عدّل موظف الدعم (${agent.fullName}) الطلب #${order.invoice_number} — السبب: ${reason}. التفاصيل: ${changesSummary}. الإجمالي الجديد: ${newTotalRounded.toLocaleString("en-US")} د.ع\n[order_id:${order.id}]`
    await supabaseAdmin.from("notifications").insert({
      user_id: order.merchant_id,
      title: "تعديل طلب من الدعم الفني",
      message: notifMsg,
    })
    await sendNotificationToUser(order.merchant_id, "تعديل طلب من الدعم الفني", notifMsg)

    // تسجيل العملية في سجل عمليات الدعم
    await supabaseAdmin.from("support_operation_logs").insert({
      staff_id: agent.userId,
      staff_name: agent.fullName,
      order_id: order.id,
      invoice_number: order.invoice_number,
      merchant_id: order.merchant_id,
      action_type: primaryAction,
      reason,
      before_snapshot: beforeSnapshot,
      after_snapshot: afterSnapshot,
      changes_summary: changesSummary,
      merchant_notified: true,
      requires_merchant_approval: false,
      approval_status: "applied",
    })

    revalidatePath("/support")
    revalidatePath("/dashboard/orders")
    return {
      success: true,
      mode: "applied",
      message: `تم تطبيق التعديل على الطلب #${order.invoice_number} وإشعار التاجر تلقائياً.`,
    }
  }

  // الطلب معتمد سابقاً: إرسال طلب موافقة للتاجر دون تغيير الفاتورة النهائية
  const approvalMsg = `طلب موظف الدعم (${agent.fullName}) تعديلاً على الفاتورة المعتمدة #${order.invoice_number} — السبب: ${reason}. المقترح: ${changesSummary}. الإجمالي المتوقع: ${newTotalRounded.toLocaleString("en-US")} د.ع\n[order_id:${order.id}]`
  await supabaseAdmin.from("notifications").insert({
    user_id: order.merchant_id,
    title: "طلب موافقة على تعديل فاتورة",
    message: approvalMsg,
  })
  await sendNotificationToUser(order.merchant_id, "طلب موافقة على تعديل فاتورة", approvalMsg)

  await supabaseAdmin.from("support_operation_logs").insert({
    staff_id: agent.userId,
    staff_name: agent.fullName,
    order_id: order.id,
    invoice_number: order.invoice_number,
    merchant_id: order.merchant_id,
    action_type: "propose_edit",
    reason,
    before_snapshot: beforeSnapshot,
    after_snapshot: afterSnapshot,
    changes_summary: changesSummary,
    merchant_notified: true,
    requires_merchant_approval: true,
    approval_status: "pending_merchant",
  })

  revalidatePath("/support")
  revalidatePath("/dashboard/orders")
  return {
    success: true,
    mode: "pending_merchant",
    message: `الفاتورة #${order.invoice_number} معتمدة مسبقاً؛ أُرسل طلب موافقة بالتفاصيل إلى التاجر وسُجّلت العملية.`,
  }
}

export async function createSupportTicket(input: {
  reporterType: TicketReporterType
  reporterName: string
  reporterPhone?: string
  orderId?: string
  invoiceNumber?: number | null
  merchantId?: string | null
  buyerId?: string | null
  category: TicketCategory
  priority: TicketPriority
  title: string
  description: string
  actionTaken?: string
}): Promise<{ success: boolean; error?: string }> {
  const agent = await requireSupportAgent()
  if (!agent) return { success: false, error: "صلاحيات غير كافية" }

  const title = input.title.trim()
  const description = input.description.trim()
  const reporterName = input.reporterName.trim()
  if (!title || !description || !reporterName) {
    return { success: false, error: "يرجى إكمال اسم المُبلّغ وعنوان المشكلة وتفاصيلها." }
  }

  const { data: created, error } = await supabaseAdmin
    .from("support_tickets")
    .insert({
      order_id: input.orderId || null,
      invoice_number: input.invoiceNumber ?? null,
      merchant_id: input.merchantId || null,
      buyer_id: input.buyerId || null,
      reporter_type: input.reporterType,
      reporter_name: reporterName,
      reporter_phone: input.reporterPhone?.trim() || null,
      category: input.category,
      priority: input.priority,
      status: input.actionTaken?.trim() ? "in_progress" : "open",
      title,
      description,
      action_taken: input.actionTaken?.trim() || null,
      created_by: agent.userId,
      created_by_name: agent.fullName,
    })
    .select("id, ticket_number")
    .single()

  if (error) {
    if (isMissingSchemaError(error)) {
      return {
        success: false,
        error: "جدول التذاكر غير مفعّل في السحابة بعد. يرجى تطبيق ترحيل scripts/support/01-support-operations.sql.",
      }
    }
    return { success: false, error: "تعذر حفظ البلاغ: " + error.message }
  }

  await supabaseAdmin.from("support_operation_logs").insert({
    staff_id: agent.userId,
    staff_name: agent.fullName,
    order_id: input.orderId || null,
    invoice_number: input.invoiceNumber ?? null,
    merchant_id: input.merchantId || null,
    action_type: "ticket_action",
    reason: title,
    changes_summary: `فتح تذكرة #${created.ticket_number} (${input.reporterType === "market" ? "ماركت" : "تاجر"}: ${reporterName})`,
    merchant_notified: false,
    requires_merchant_approval: false,
    approval_status: "applied",
  })

  revalidatePath("/support")
  return { success: true }
}

export async function updateSupportTicket(input: {
  ticketId: string
  status: TicketStatus
  actionTaken: string
}): Promise<{ success: boolean; error?: string }> {
  const agent = await requireSupportAgent()
  if (!agent) return { success: false, error: "صلاحيات غير كافية" }

  const actionTaken = input.actionTaken.trim()
  if (!actionTaken && input.status !== "escalated_admin") {
    return { success: false, error: "يرجى توثيق الإجراء الذي تم اتخاذه." }
  }

  const nowIso = new Date().toISOString()
  const updatePayload: Record<string, unknown> = {
    status: input.status,
    action_taken: actionTaken || "تم التصعيد للإدارة للمعالجة العليا",
    updated_at: nowIso,
  }
  if (input.status === "escalated_admin") updatePayload.escalated_at = nowIso
  if (input.status === "resolved") updatePayload.resolved_at = nowIso

  const { data: ticket, error } = await supabaseAdmin
    .from("support_tickets")
    .update(updatePayload)
    .eq("id", input.ticketId)
    .select("*")
    .single()

  if (error || !ticket) {
    return { success: false, error: "تعذر تحديث التذكرة." }
  }

  if (input.status === "escalated_admin") {
    const { data: admins } = await supabaseAdmin
      .from("profiles")
      .select("id")
      .eq("role", "admin")

    const msg = `صعّد موظف الدعم (${agent.fullName}) المشكلة #${ticket.ticket_number}: ${ticket.title}. الإجراء/السبب: ${actionTaken || ticket.description}`
    if (admins && admins.length > 0) {
      await supabaseAdmin.from("notifications").insert(
        admins.map((a) => ({
          user_id: a.id,
          title: "تصعيد مشكلة من الدعم الفني",
          message: msg,
        }))
      )
    }
    await sendNotificationToRole("admin", "تصعيد مشكلة من الدعم الفني", msg)
  }

  await supabaseAdmin.from("support_operation_logs").insert({
    staff_id: agent.userId,
    staff_name: agent.fullName,
    order_id: ticket.order_id,
    invoice_number: ticket.invoice_number,
    merchant_id: ticket.merchant_id,
    action_type: input.status === "escalated_admin" ? "escalate_admin" : "ticket_action",
    reason: actionTaken || ticket.title,
    changes_summary:
      input.status === "escalated_admin"
        ? `تحويل التذكرة #${ticket.ticket_number} إلى الإدارة العليا`
        : input.status === "resolved"
          ? `إغلاق التذكرة #${ticket.ticket_number} كمحلولة`
          : `تحديث معالجة التذكرة #${ticket.ticket_number}`,
    merchant_notified: false,
    requires_merchant_approval: false,
    approval_status: "applied",
  })

  revalidatePath("/support")
  return { success: true }
}
