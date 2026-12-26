"use server"

import { createClient } from "@/utils/supabase/server"
import { supabaseAdmin } from "@/utils/supabase/admin"
import { revalidatePath, revalidateTag } from "next/cache"
import { sendNotificationToUser } from "@/utils/onesignal"
import { roundTo250 } from "@/lib/round-to-250"
import { checkAndNotifyLowStock } from "@/features/warehouse/low-stock"

/**
 * إنشاء طلب جديد لتاجر معين
 * - ينشئ سجل في جدول orders
 * - ينقل العناصر من cart_items إلى order_items
 * - يحذف عناصر السلة الخاصة بهذا التاجر
 */
export async function createOrder(data: {
  merchantId: string
  storeName: string
  address: string
  phone: string
  subtotal: number
  deliveryFee: number
  totalRounded: number
  isCredit?: boolean
  amountPaid?: number
  items: {
    cartItemId: string
    productId: string
    productName: string
    productPrice: number
    quantity: number
    unitType: string
  }[]
}) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return { error: "يجب تسجيل الدخول" }
  }

  try {
    // جلب بيانات التاجر للتحقق من أجور التوصيل والحد الأدنى
    const { data: merchantProfile, error: profileError } = await supabase
      .from('profiles')
      .select('delivery_fee, free_delivery_threshold')
      .eq('id', data.merchantId)
      .single()

    if (profileError || !merchantProfile) {
      throw new Error("لم يتم العثور على بيانات التاجر")
    }

    // إعادة حساب المجموع الفرعي من العناصر المرسلة (أو الاعتماد على المرسل حالياً، لكن الأفضل حسابه)
    // للتبسيط، سنعتمد على subtotal المرسل، لكن نتحقق من شرط التوصيل المجاني
    const isFreeDelivery = merchantProfile.free_delivery_threshold !== null && data.subtotal >= merchantProfile.free_delivery_threshold
    const secureDeliveryFee = isFreeDelivery ? 0 : (merchantProfile.delivery_fee || 0)
    
    // إعادة حساب المجموع الكلي
    const secureRawTotal = data.subtotal + secureDeliveryFee
    const secureTotalRounded = roundTo250(secureRawTotal)
    const secureAmountPaid = data.amountPaid ?? secureTotalRounded

    // معاملة SQL واحدة ذرية: بيانات المشتري + إرجاع/خصم المخزون + الطلب + العناصر + حذف السلة
    // أي فشل (كمية غير كافية مثلاً) يتراجع عن كل شيء تلقائياً — انظر scripts/create-order-transaction.sql
    const { data: result, error: rpcError } = await supabase.rpc('create_order_atomic', {
      p_merchant_id: data.merchantId,
      p_store_name: data.storeName,
      p_address: data.address,
      p_phone: data.phone,
      p_subtotal: data.subtotal,
      p_delivery_fee: secureDeliveryFee,
      p_total_rounded: secureTotalRounded,
      p_is_credit: data.isCredit || false,
      p_amount_paid: secureAmountPaid,
      p_items: data.items.map(item => ({
        cart_item_id: item.cartItemId,
        product_id: item.productId,
        product_name: item.productName,
        product_price: item.productPrice,
        quantity: item.quantity,
        unit_type: item.unitType
      }))
    })

    if (rpcError) throw rpcError

    const row = Array.isArray(result) ? result[0] : result
    const orderId = (row as any)?.order_id as string
    const invoiceNumber = (row as any)?.invoice_number

    // الخصم المخزني حدث — افحص بنود العابرة لحد التنبيه وأطلق إنذار التاجر (فشلها لا يلغي الطلب)
    checkAndNotifyLowStock(data.merchantId).catch(() => {})

    // الإشعارات خارج المعاملة — فشلها لا يلغي الطلب
    try {
      // إرسال إشعار للتاجر
      await sendNotificationToUser(
        data.merchantId,
        "طلب جديد!",
        `وصلك طلب جديد من ${data.storeName} بقيمة ${secureTotalRounded.toLocaleString('en-US')} د.ع`
      )

      // كتابة الإشعار في الجرس (يظهر في لوحة التاجر فوراً)
      await supabaseAdmin.from("notifications").insert({
        user_id: data.merchantId,
        title: "طلب جديد!",
        message: `وصلك طلب جديد من ${data.storeName} بقيمة ${secureTotalRounded.toLocaleString('en-US')} د.ع — رقم القائمة #${invoiceNumber}.\n[order_id:${orderId}]`,
      })
    } catch (notifyError) {
      console.error("Order notification error:", notifyError)
    }

    revalidateTag('storefront-catalog', 'max')
    revalidatePath('/cart')
    revalidatePath('/')
    return { success: true, orderId }
  } catch (error: any) {
    console.error("Create order error:", error)
    return { error: error.message || "حدث خطأ في إنشاء الطلب" }
  }
}

/**
 * جلب طلبات المستخدم الحالي مع تفاصيل العناصر
 */
export async function getMyOrders() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return { error: "يجب تسجيل الدخول", orders: [] }
  }

  try {
    // join مضمّن: اسم التاجر مع الطلب في استعلام واحد (بدل استعلام profiles متسلسل)
    const { data: orders, error } = await supabase
      .from('orders')
      .select(`
        *,
        order_items (*),
        merchant:profiles!merchant_id(full_name)
      `)
      .eq('user_id', user.id)
      .in('status', ['pending', 'preparing', 'approved', 'editing', 'delivered', 'completed'])
      .order('created_at', { ascending: false })

    if (error) throw error

    const enrichedOrders = (orders || []).map((order: any) => {
      const { merchant, order_items, ...rest } = order
      return {
        ...rest,
        merchant_name: merchant?.full_name || 'تاجر',
        items: order_items || [],
      }
    })

    return { orders: enrichedOrders }
  } catch (error: any) {
    console.error("Get orders error:", error)
    return { error: error.message, orders: [] }
  }
}

/**
 * إلغاء وتعديل طلب
 * يغير حالة الطلب إلى ملغي (أو معدل)، يعيد العناصر إلى السلة، ويرسل إشعاراً للتاجر.
 */
export async function editOrder(orderId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) return { error: "يجب تسجيل الدخول" }

  try {
    // 1. جلب تفاصيل الطلب مع العناصر
    const { data: order, error: orderError } = await supabase
      .from('orders')
      .select(`
        *,
        order_items (*)
      `)
      .eq('id', orderId)
      .eq('user_id', user.id)
      .single()

    if (orderError || !order) throw new Error("لم يتم العثور على الطلب")
    
    if (order.status !== 'pending') {
      throw new Error("لا يمكن تعديل طلب تمت الموافقة عليه أو تم توصيله")
    }

    // 2. تغيير حالة الطلب
    // إلغاء أي طلبات قيد التعديل مسبقاً لنفس التاجر
    await supabase.from('orders')
      .update({ status: 'cancelled' })
      .eq('user_id', user.id)
      .eq('merchant_id', order.merchant_id)
      .eq('status', 'editing');

    // جعل هذا الطلب قيد التعديل ليحتفظ برقمه
    await supabase.from('orders')
      .update({ status: 'editing' })
      .eq('id', orderId);

    // 3. إعادة العناصر إلى السلة
    const cartItemsToInsert = order.order_items.map((item: any) => ({
      user_id: user.id,
      product_id: item.product_id,
      quantity: item.quantity,
      unit_type: item.unit_type
    }))

    // نحذف المنتجات من السلة إذا كانت موجودة مسبقاً لكي لا تتكرر
    const productIds = cartItemsToInsert.map((i: any) => i.product_id)
    await supabase.from('cart_items').delete().eq('user_id', user.id).in('product_id', productIds)

    const { error: insertError } = await supabase.from('cart_items').insert(cartItemsToInsert)
    if (insertError) throw insertError

    // 4. إرسال إشعار للتاجر
    // جلب اسم المشتري (نأخذ اسم المتجر الخاص بالطلب أو اسم المشتري)
    const { data: buyerProfile } = await supabase.from('profiles').select('full_name, store_name').eq('id', user.id).single()
    const buyerName = buyerProfile?.store_name || buyerProfile?.full_name || "مشتري"
    
    const orderDate = new Date(order.created_at).toLocaleDateString("ar-IQ", { year: 'numeric', month: 'short', day: 'numeric' })
    const message = `قام المشتري (${buyerName}) بإلغاء/تعديل القائمة رقم #${order.invoice_number} المؤرخة في ${orderDate}. ستصله قائمة جديدة إذا أتم التعديل.`

    await supabase.from('notifications').insert({
      user_id: order.merchant_id,
      title: "تعديل طلب",
      message: `${message}\n[order_id:${order.id}]`
    })

    revalidateTag('storefront-catalog', 'max')
    revalidatePath('/cart')
    revalidatePath('/')
    return { success: true }
  } catch (error: any) {
    console.error("Edit order error:", error)
    return { error: error.message || "حدث خطأ أثناء تعديل الطلب" }
  }
}

/**
 * رد المشتري على تعديلات التاجر المقترحة على قائمته
 * - approve: تطبيق الكميات المعدلة على عناصر الطلب، إعادة الفرق للمخزون، إعادة حساب المجاميع، وإشعار التاجر بتمكينه من التجهيز
 * - cancel: إلغاء الطلب بالكامل مع إعادة كل الكميات للمخزون وإشعار التاجر بالإلغاء
 */
export async function respondToOrderEdits(orderId: string, decision: "approve" | "cancel") {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) return { error: "يجب تسجيل الدخول" }

  try {
    // جلب الطلب مع عناصره والتأكد أنه يخص المشتري وأن لديه تعديلات معلقة
    const { data: order, error: orderError } = await supabase
      .from('orders')
      .select(`
        *,
        order_items (id, product_id, product_name, product_price, quantity, unit_type)
      `)
      .eq('id', orderId)
      .eq('user_id', user.id)
      .single()

    if (orderError || !order) throw new Error("لم يتم العثور على الطلب")
    if (order.status !== 'pending') throw new Error("لا يمكن الرد على قائمة تم تجهيزها أو تسليمها")
    if (!order.pending_edits || !order.pending_edits.items) throw new Error("لا توجد تعديلات معلقة على هذه القائمة")

    const items = order.order_items || []
    const edits: {
      item_id: string
      product_name: string
      product_price: number
      unit_type: string
      old_quantity: number
      new_quantity: number
    }[] = order.pending_edits.items

    // جلب المنتجات لحساب مضاعف الوحدة عند إعادة الكميات للمخزون
    const productIds = [...new Set(items.map((i: any) => i.product_id).filter(Boolean))]
    const { data: products } = await supabase
      .from('products')
      .select('id, stock_quantity, units')
      .in('id', productIds.length > 0 ? productIds : ['00000000-0000-0000-0000-000000000000'])

    // إعادة كمية للمخزون عبر دالة نظامية (المشتري لا يملك UPDATE على products مباشرة)
    // والمضاعف يحول كمية الوحدة المباعة إلى مكافئها بالوحدة الأساس
    const restoreStock = async (productId: string, unitType: string, qty: number) => {
      if (!productId || qty <= 0) return
      const p = products?.find(prod => prod.id === productId)
      if (!p) return
      let multiplier = 1
      if (p.units) {
        const matchingUnit = p.units.find((u: any) => u.type === unitType)
        if (matchingUnit && matchingUnit.multiplier_to_base) multiplier = matchingUnit.multiplier_to_base
      }
      const { error: rpcError } = await supabase.rpc('restore_stock_quantity', {
        p_order_id: orderId,
        p_product_id: productId,
        p_quantity: qty * multiplier
      })
      if (rpcError) console.error("فشل استرداد المخزون:", rpcError.message)
    }

    if (decision === "approve") {
      // تطبيق الكميات المعدلة: تحديث الكميات وحذف غير المتوفر وإعادة الفرق للمخزون
      for (const edit of edits) {
        const currentItem = items.find((i: any) => i.id === edit.item_id) as any
        if (!currentItem) continue

        // إعادة فرق الكمية للمخزون (من الكمية الحالية الفعلية وليس اللقطة احتياطاً)
        const diff = currentItem.quantity - edit.new_quantity
        if (diff > 0) {
          await restoreStock(currentItem.product_id, currentItem.unit_type, diff)
        }

        if (edit.new_quantity <= 0) {
          await supabase.from('order_items').delete().eq('id', edit.item_id)
        } else {
          await supabase.from('order_items').update({ quantity: edit.new_quantity }).eq('id', edit.item_id)
        }
      }

      // إعادة حساب المجاميع من العناصر الباقية
      const { data: remainingItems } = await supabase
        .from('order_items')
        .select('product_price, quantity')
        .eq('order_id', orderId)

      const newSubtotal = (remainingItems || []).reduce((sum: number, it: any) => sum + (it.product_price * it.quantity), 0)
      const newTotal = roundTo250(newSubtotal + (order.delivery_fee || 0))

      const { error: updateError } = await supabase
        .from('orders')
        .update({ pending_edits: null, subtotal: newSubtotal, total_rounded: newTotal })
        .eq('id', orderId)
        .eq('user_id', user.id)
        .eq('status', 'pending')

      if (updateError) throw updateError

      // إشعار التاجر بأن المشتري وافق ليمكنه التجهيز للمندوب
      await supabase.from('notifications').insert({
        user_id: order.merchant_id,
        title: "وافق المشتري على التعديلات",
        message: `وافق المشتري على التعديلات المقترحة على القائمة رقم #${order.invoice_number} الجديدة بقيمة ${newTotal.toLocaleString('en-US')} د.ع — يمكنك الآن النقر على «تجهيز للمندوب».\n[order_id:${order.id}]`
      })
      await sendNotificationToUser(
        order.merchant_id,
        "وافق المشتري على التعديلات",
        `تمت الموافقة على تعديلات القائمة رقم #${order.invoice_number} — يمكنك تجهيزها للمندوب الآن.`
      )

      revalidateTag('storefront-catalog', 'max')
      revalidatePath('/cart')
      revalidatePath('/')
      return { success: true, decision: "approved" }
    }

    // قرار الإلغاء: إعادة كل الكميات الحالية للمخزون وإلغاء الطلب بالكامل
    for (const item of items as any[]) {
      await restoreStock(item.product_id, item.unit_type, item.quantity)
    }

    const { error: cancelError } = await supabase
      .from('orders')
      .update({ status: 'cancelled', pending_edits: null })
      .eq('id', orderId)
      .eq('user_id', user.id)
      .eq('status', 'pending')

    if (cancelError) throw cancelError

    // إشعار التاجر بإلغاء المشتري لعملية الشراء
    await supabase.from('notifications').insert({
      user_id: order.merchant_id,
      title: "ألغى المشتري عملية الشراء",
      message: `ألغى المشتري عملية الشراء للقائمة رقم #${order.invoice_number} بعد مراجعة تعديلاتك، وأُعيدت الكميات إلى مخزنك.\n[order_id:${order.id}]`
    })
    await sendNotificationToUser(
      order.merchant_id,
      "ألغى المشتري عملية الشراء",
      `أُلغيت القائمة رقم #${order.invoice_number} من قبل المشتري وأُعيدت الكميات إلى مخزنك.`
    )

    revalidateTag('storefront-catalog', 'max')
    revalidatePath('/cart')
    revalidatePath('/')
    return { success: true, decision: "cancelled" }
  } catch (error: any) {
    console.error("Respond to order edits error:", error)
    return { error: error.message || "حدث خطأ أثناء الرد على التعديلات" }
  }
}

/**
 * أرشفة طلب - نقله من التتبع إلى الأرشيف
 */
export async function archiveOrder(orderId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) return { error: "يجب تسجيل الدخول" }

  try {
    const { error } = await supabase
      .from('orders')
      .update({ status: 'archived' })
      .eq('id', orderId)
      .eq('user_id', user.id)

    if (error) throw error

    revalidatePath('/cart')
    return { success: true }
  } catch (error: any) {
    console.error("Archive order error:", error)
    return { error: error.message || "حدث خطأ أثناء الأرشفة" }
  }
}

/**
 * البحث في الأرشيف حسب رقم الوصل أو الفترة الزمنية
 */
export async function searchArchivedOrders(params: {
  invoiceNumber?: string
  dateFrom?: string
  dateTo?: string
}) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) return { error: "يجب تسجيل الدخول", orders: [] }

  try {
    let query = supabase
      .from('orders')
      .select(`
        *,
        order_items (*),
        merchant:profiles!merchant_id(full_name)
      `)
      .eq('user_id', user.id)
      .in('status', ['archived', 'delivered', 'completed'])
      .order('created_at', { ascending: false })

    // فلترة حسب رقم الوصل
    if (params.invoiceNumber) {
      query = query.eq('invoice_number', parseInt(params.invoiceNumber))
    }

    // فلترة حسب الفترة
    if (params.dateFrom) {
      query = query.gte('created_at', params.dateFrom)
    }
    if (params.dateTo) {
      // إضافة يوم واحد لتشمل اليوم المحدد بالكامل
      const toDate = new Date(params.dateTo)
      toDate.setDate(toDate.getDate() + 1)
      query = query.lt('created_at', toDate.toISOString())
    }

    const { data: orders, error } = await query

    if (error) throw error

    const enrichedOrders = (orders || []).map((order: any) => {
      const { merchant, order_items, ...rest } = order
      return {
        ...rest,
        merchant_name: merchant?.full_name || 'تاجر',
        items: order_items || [],
      }
    })

    return { orders: enrichedOrders }
  } catch (error: any) {
    console.error("Search archived orders error:", error)
    return { error: error.message, orders: [] }
  }
}
