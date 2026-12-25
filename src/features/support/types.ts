export interface SupportOrderItem {
  id: string
  product_id: string | null
  product_name: string
  quantity: number
  product_price: number
  unit_type: string
}

export interface SupportOrder {
  id: string
  invoice_number: number
  status: string
  subtotal: number
  delivery_fee: number
  total_rounded: number
  created_at: string
  store_name: string
  phone: string
  address: string
  user_id: string | null
  merchant_id: string
  counter_actor: string | null
  counter_name: string | null
  support_notes: string | null
  buyer_name: string
  buyer_phone: string
  merchant_name: string
  merchant_phone: string
  is_delayed: boolean
  minutes_since_created: number
  picking_status?: string | null
  items: SupportOrderItem[]
}

export interface SupportMerchantOption {
  id: string
  name: string
  phone: string | null
}

export interface SupportMerchantProduct {
  id: string
  name: string
  unit: string
  price: number
  stock: number
}

export type TicketReporterType = "market" | "merchant"
export type TicketCategory =
  | "order_issue"
  | "product_price"
  | "merchant_unresponsive"
  | "delivery"
  | "other"
export type TicketPriority = "low" | "normal" | "high" | "urgent"
export type TicketStatus = "open" | "in_progress" | "escalated_admin" | "resolved"

export interface SupportTicket {
  id: string
  ticket_number: number
  order_id: string | null
  invoice_number: number | null
  merchant_id: string | null
  buyer_id: string | null
  reporter_type: TicketReporterType
  reporter_name: string
  reporter_phone: string | null
  category: TicketCategory
  priority: TicketPriority
  status: TicketStatus
  title: string
  description: string
  action_taken: string | null
  created_by: string | null
  created_by_name: string
  escalated_at: string | null
  resolved_at: string | null
  created_at: string
  updated_at: string
}

export type SupportActionType =
  | "add_item"
  | "remove_item"
  | "update_qty"
  | "update_notes"
  | "propose_edit"
  | "ticket_action"
  | "escalate_admin"

export interface SupportOperationLog {
  id: string
  staff_id: string | null
  staff_name: string
  order_id: string | null
  invoice_number: number | null
  merchant_id: string | null
  action_type: SupportActionType
  reason: string
  before_snapshot: Record<string, unknown> | null
  after_snapshot: Record<string, unknown> | null
  changes_summary: string
  merchant_notified: boolean
  requires_merchant_approval: boolean
  approval_status: "applied" | "pending_merchant" | "approved" | "rejected"
  created_at: string
}

export interface SupportDashboardData {
  authorized: boolean
  agentName: string
  agentRole: string
  migrationPending: boolean
  kpis: {
    newOrders: number
    inProgressOrders: number
    delayedOrders: number
    openTickets: number
    completedOrders: number
  }
  orders: SupportOrder[]
  merchants: SupportMerchantOption[]
  tickets: SupportTicket[]
  logs: SupportOperationLog[]
}
