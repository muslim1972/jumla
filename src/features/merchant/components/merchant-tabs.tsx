"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { Package, Receipt, Inbox, Archive as ArchiveIcon, Loader2, ChevronRight, ChevronLeft, UserCheck, Wallet, Warehouse, ClipboardList, Landmark } from "lucide-react"
import { cn } from "@/lib/utils"
import { useState, useRef, useEffect, useCallback } from "react"
import { createClient } from "@/utils/supabase/client"

export function MerchantTabs({ merchantId, initialPendingCount, initialUnpaidBillsCount, staffPermissions }: { merchantId?: string, initialPendingCount?: number, initialUnpaidBillsCount?: number, staffPermissions?: { sales: boolean, warehouse: boolean, picking: boolean, cashier?: boolean } | null }) {
  const pathname = usePathname()
  const [pendingTab, setPendingTab] = useState<string | null>(null)
  
  const scrollRef = useRef<HTMLDivElement>(null)
  const [canScrollRight, setCanScrollRight] = useState(false)
  const [canScrollLeft, setCanScrollLeft] = useState(false)
  
  // Badge State
  const [pendingCount, setPendingCount] = useState(initialPendingCount || 0)
  const [unpaidBillsCount, setUnpaidBillsCount] = useState(initialUnpaidBillsCount || 0)
  const supabase = createClient()

  // Realtime subscription for pending/delivered orders and unpaid bills
  useEffect(() => {
    if (!merchantId) return

    const fetchPendingCount = async () => {
      const { count } = await supabase
        .from('orders')
        .select('*', { count: 'exact', head: true })
        .eq('merchant_id', merchantId)
        .in('status', ['pending', 'delivered'])

      if (count !== null) {
        setPendingCount(count)
      }
    }

    // تجميع الأحداث: حد أقصى استعلام count واحد كل ثانية بدل استعلام لكل حدث
    let ordersTimer: ReturnType<typeof setTimeout> | null = null

    const ordersChannel = supabase
      .channel('merchant_pending_orders')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'orders',
          filter: `merchant_id=eq.${merchantId}`,
        },
        (payload: any) => {
          // العدّاد يعتمد على طلبات pending/delivered فقط
          const status = payload.new?.status ?? payload.old?.status
          if (status !== 'pending' && status !== 'delivered') return
          if (ordersTimer) return
          ordersTimer = setTimeout(() => {
            ordersTimer = null
            fetchPendingCount()
          }, 1000)
        }
      )
      .subscribe()

    const billsChannel = supabase
      .channel('merchant_unpaid_bills')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'merchant_billings',
          filter: `merchant_id=eq.${merchantId}`,
        },
        async () => {
          // Fetch new count when any billing changes for this merchant
          const { count } = await supabase
            .from('merchant_billings')
            .select('*', { count: 'exact', head: true })
            .eq('merchant_id', merchantId)
            .neq('status', 'paid')
            
          if (count !== null) {
            setUnpaidBillsCount(count)
          }
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(ordersChannel)
      supabase.removeChannel(billsChannel)
    }
  }, [merchantId, supabase])

  const checkScroll = useCallback(() => {
    if (scrollRef.current) {
      const { scrollLeft, scrollWidth, clientWidth } = scrollRef.current
      const absScrollLeft = Math.abs(scrollLeft)
      setCanScrollRight(absScrollLeft > 2)
      setCanScrollLeft(absScrollLeft < scrollWidth - clientWidth - 2)
    }
  }, [])

  useEffect(() => {
    setPendingTab(null)
  }, [pathname])

  useEffect(() => {
    const el = scrollRef.current
    checkScroll()
    window.addEventListener('resize', checkScroll)
    const observer = typeof ResizeObserver === 'undefined' || !el ? null : new ResizeObserver(checkScroll)
    if (el && observer) observer.observe(el)
    return () => {
      window.removeEventListener('resize', checkScroll)
      observer?.disconnect()
    }
  }, [checkScroll])

  const scroll = (direction: 'right' | 'left') => {
    if (scrollRef.current) {
      const scrollAmount = 250
      // في وضع RTL، التمرير لليسار يكون بقيمة سالبة، ولليمين بقيمة موجبة
      scrollRef.current.scrollBy({ 
        left: direction === 'left' ? -scrollAmount : scrollAmount, 
        behavior: 'smooth' 
      })
    }
  }

  // تبويبات التاجر الكاملة — وعند وضع الموظف تُحصر بصفحاته المصرح بها فقط
  const tabs = staffPermissions
    ? [
        ...(staffPermissions.sales
          ? [
              { name: "الطلبات الواردة", href: "/dashboard/orders", icon: Inbox, badge: pendingCount },
              { name: "المواد والأسعار", href: "/dashboard/warehouses", icon: Package },
            ]
          : []),
        ...(staffPermissions.warehouse && !staffPermissions.sales
          ? [{ name: "قوائم التجهيز (المخزن)", href: "/dashboard/warehouses", icon: Warehouse }]
          : []),
        ...(staffPermissions.picking ? [{ name: "قوائم التجهيز", href: "/dashboard/picking", icon: ClipboardList }] : []),
        ...(staffPermissions.cashier ? [{ name: "الحسابات والقاصة", href: "/dashboard/cashier", icon: Landmark }] : []),
      ]
    : [
        {
          name: "المنتجات والإعدادات",
          href: "/dashboard",
          icon: Package
        },
        {
          name: "الطلبات الواردة",
          href: "/dashboard/orders",
          icon: Inbox,
          badge: pendingCount
        },
        {
          name: "المخازن",
          href: "/dashboard/warehouses",
          icon: Warehouse
        },
        {
          name: "الحسابات والقاصة",
          href: "/dashboard/cashier",
          icon: Landmark
        },
        {
          name: "التحاسب مع التطبيق",
          href: "/dashboard/billing",
          icon: Receipt,
          badge: unpaidBillsCount
        },
        {
          name: "قائمة الثقات",
          href: "/dashboard/trusted-buyers",
          icon: UserCheck
        },
        {
          name: "الديون والتسديد",
          href: "/dashboard/debts",
          icon: Wallet
        },
        {
          name: "الأرشيف",
          href: "/dashboard/archive",
          icon: ArchiveIcon
        }
      ]

  return (
    <div className="bg-background/90 backdrop-blur-md border-b border-border/40 sticky top-16 z-30 transition-all shadow-sm">
      <div className="container mx-auto max-w-6xl relative">
        
        {canScrollRight && (
          <div className="absolute top-0 right-0 bottom-0 w-16 bg-gradient-to-l from-background via-background/80 to-transparent z-10 flex items-center justify-start pr-2">
            <button 
              onClick={() => scroll('right')}
              className="bg-background border shadow-sm rounded-full p-1.5 text-muted-foreground hover:text-brand-blue hover:border-brand-blue/50 transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}

        <div 
          ref={scrollRef}
          onScroll={checkScroll}
          className="flex gap-6 pt-4 px-4 overflow-x-auto no-scrollbar scroll-smooth"
        >
          {tabs.map((tab) => {
            const isActive = tab.href === "/dashboard" 
              ? pathname === "/dashboard"
              : pathname.includes(tab.href)
              
            const Icon = tab.icon
            const isTabPending = pendingTab === tab.href

            return (
              <Link 
                key={tab.href}
                href={tab.href}
                prefetch={true}
                onClick={() => {
                  if (!isActive) setPendingTab(tab.href)
                }}
                className={cn(
                  "flex items-center gap-2 pb-3 px-1 border-b-2 font-bold text-sm sm:text-base transition-colors whitespace-nowrap outline-none",
                  isActive 
                    ? "border-brand-orange text-brand-orange" 
                    : "border-transparent text-muted-foreground hover:text-foreground hover:border-border",
                  isTabPending && "opacity-75"
                )}
              >
                <div className="relative overflow-visible flex items-center justify-center">
                  {isTabPending ? <Loader2 className="w-4 h-4 sm:w-5 sm:h-5 animate-spin" /> : <Icon className="w-4 h-4 sm:w-5 sm:h-5" />}
                  {tab.badge !== undefined && tab.badge > 0 && (
                    <span className="absolute -top-2 -right-2 bg-red-500 text-white text-[9px] font-black w-4 h-4 rounded-full flex items-center justify-center animate-in zoom-in shadow-sm">
                      {tab.badge > 9 ? '+9' : tab.badge}
                    </span>
                  )}
                </div>
                {tab.name}
              </Link>
            )
          })}
        </div>

        {canScrollLeft && (
          <div className="absolute top-0 left-0 bottom-0 w-16 bg-gradient-to-r from-background via-background/80 to-transparent z-10 flex items-center justify-start pl-2" dir="ltr">
            <button 
              onClick={() => scroll('left')}
              className="bg-background border shadow-sm rounded-full p-1.5 text-muted-foreground hover:text-brand-blue hover:border-brand-blue/50 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>
        )}

      </div>
    </div>
  )
}
