export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import supabase from '@/lib/db'
import { getApiUser } from '@/lib/api-auth'

const DEFAULT_CATEGORY_RULES = {
  regular_visits: 5,
  vip_visits: 10,
  vip_spending: 5000
}

type CategoryRules = typeof DEFAULT_CATEGORY_RULES
type CustomerRow = {
  id: string | null
  name: string
  mobile: string | null
  preferences?: Record<string, unknown> | null
  email?: string | null
  address?: string | null
}
type CompletedOrder = {
  id: string
  customer_mobile: string | null
  customer_name: string | null
  total_amount: number | string | null
  created_at: string
  order_description: string | null
}
type DishRecord = { id: string; name: string; category: string | null }
type OrderItemRecord = {
  order_id: string
  dish_id: string | null
  quantity: number | string | null
  dish_type: string | null
}
type EnrichedOrderItem = OrderItemRecord & { dish?: DishRecord }
type OrderHistoryEntry = {
  id: string
  created_at: string
  total_amount: number
  items: { name: string; quantity: number }[]
}
type CustomerStats = {
  orderIds: Set<string>
  totalSpending: number
  itemCounts: Map<string, number>
  thaliCounts: Map<string, number>
  spiceCounts: Map<string, number>
  orderHistory: OrderHistoryEntry[]
  lastOrdered: string
  lastVisit: string
  lastInstruction: string
}

const normalizeMobile = (mobile: unknown) => {
  const digits = String(mobile || '').replace(/\D/g, '')
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2)
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1)
  return digits
}

const normalizeCustomerName = (name: unknown) =>
  String(name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase()

const categoryFor = (stats: { totalVisits: number; totalSpending: number }, rules: CategoryRules) => {
  if (stats.totalVisits >= rules.vip_visits || stats.totalSpending >= rules.vip_spending) return 'VIP'
  if (stats.totalVisits >= rules.regular_visits) return 'Regular'
  if (stats.totalVisits >= 1) return 'Returning'
  return 'New'
}

const normalizeRule = (value: unknown, fallback: number, minimum: number) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.max(minimum, parsed) : fallback
}

export async function GET(request: NextRequest) {
  try {
    const requestedMobile = normalizeMobile(new URL(request.url).searchParams.get('mobile'))
    const { user, errorResponse } = await getApiUser(request)
    if (errorResponse) return errorResponse
    if (!user || (requestedMobile ? !['admin', 'waiter'].includes(user.role) : user.role !== 'admin')) {
      return NextResponse.json({ error: 'You are not allowed to view customer data' }, { status: 403 })
    }

    const [{ data: customers, error: customersError }, { data: settings, error: settingsError }] = await Promise.all([
      supabase.from('customers').select('*').order('created_at', { ascending: false }),
      supabase.from('settings').select('customer_category_rules').order('updated_at', { ascending: false }).limit(1)
    ])

    if (customersError) throw customersError
    if (settingsError) throw settingsError

    const rawRules = settings?.[0]?.customer_category_rules
    const configuredRules = rawRules && typeof rawRules === 'object'
      ? rawRules as Partial<CategoryRules>
      : DEFAULT_CATEGORY_RULES
    const rules = {
      regular_visits: normalizeRule(configuredRules.regular_visits, DEFAULT_CATEGORY_RULES.regular_visits, 2),
      vip_visits: normalizeRule(configuredRules.vip_visits, DEFAULT_CATEGORY_RULES.vip_visits, 2),
      vip_spending: normalizeRule(configuredRules.vip_spending, DEFAULT_CATEGORY_RULES.vip_spending, 0)
    }

    const { data: orders, error: ordersError } = await supabase
      .from('orders')
      .select('id, customer_mobile, customer_name, status, total_amount, created_at, order_description')
      .in('status', ['paid', 'completed'])
      .order('created_at', { ascending: false })
    if (ordersError) throw ordersError

    const customerRows: CustomerRow[] = customers || []
    const completedOrders: CompletedOrder[] = orders || []
    const orderIds = completedOrders.map(order => order.id)
    const { data: items, error: itemsError } = orderIds.length
      ? await supabase.from('order_items').select('order_id, dish_id, quantity, dish_type').in('order_id', orderIds)
      : { data: [], error: null }
    if (itemsError) throw itemsError

    const orderItemRows: OrderItemRecord[] = items || []
    const dishIds = [...new Set(orderItemRows.map(item => item.dish_id).filter((id): id is string => Boolean(id)))]
    const { data: dishes, error: dishesError } = dishIds.length
      ? await supabase.from('dishes').select('id, name, category').in('id', dishIds)
      : { data: [], error: null }
    if (dishesError) throw dishesError

    const dishRows: DishRecord[] = dishes || []
    const dishesById = new Map<string, DishRecord>(dishRows.map(dish => [dish.id, dish]))
    const itemsByOrder = new Map<string, EnrichedOrderItem[]>()
    orderItemRows.forEach(item => {
      const orderItems = itemsByOrder.get(item.order_id) || []
      orderItems.push({ ...item, dish: item.dish_id ? dishesById.get(item.dish_id) : undefined })
      itemsByOrder.set(item.order_id, orderItems)
    })

    const statsByMobile = new Map<string, CustomerStats>()
    completedOrders.forEach(order => {
      const mobile = normalizeMobile(order.customer_mobile)
      if (!mobile) return

      const stats: CustomerStats = statsByMobile.get(mobile) || {
        orderIds: new Set<string>(),
        totalSpending: 0,
        itemCounts: new Map<string, number>(),
        thaliCounts: new Map<string, number>(),
        spiceCounts: new Map<string, number>(),
        orderHistory: [],
        lastOrdered: '',
        lastVisit: order.created_at,
        lastInstruction: ''
      }

      const orderItems = itemsByOrder.get(order.id) || []
      if (!stats.orderIds.has(order.id)) {
        stats.orderIds.add(order.id)
        stats.totalSpending += Number(order.total_amount) || 0
        stats.orderHistory.push({
          id: order.id,
          created_at: order.created_at,
          total_amount: Number(order.total_amount) || 0,
          items: orderItems.map(item => ({
            name: item.dish?.name || 'Unknown',
            quantity: Number(item.quantity) || 0
          }))
        })
      }

      if (!stats.lastInstruction && order.order_description?.trim()) {
        stats.lastInstruction = order.order_description.trim()
      }

      if (!stats.lastOrdered && orderItems.length) {
        stats.lastOrdered = orderItems[0].dish?.name || ''
      }
      orderItems.forEach(item => {
        const dishName = item.dish?.name
        if (dishName) {
          const count = Number(item.quantity) || 0
          stats.itemCounts.set(dishName, (stats.itemCounts.get(dishName) || 0) + count)
          if (/thali/i.test(`${dishName} ${item.dish?.category || ''}`)) {
            stats.thaliCounts.set(dishName, (stats.thaliCounts.get(dishName) || 0) + count)
          }
        }
        const spice = String(item.dish_type || '').trim()
        if (spice && !['normal', 'regular'].includes(spice.toLowerCase())) {
          stats.spiceCounts.set(spice, (stats.spiceCounts.get(spice) || 0) + (Number(item.quantity) || 0))
        }
      })

      statsByMobile.set(mobile, stats)
    })

    const enrich = (customer: CustomerRow, mobile = normalizeMobile(customer.mobile)) => {
      const stats = statsByMobile.get(mobile)
      const itemCounts = stats ? [...stats.itemCounts.entries()].sort((a, b) => b[1] - a[1]) : []
      const thaliCounts = stats ? [...stats.thaliCounts.entries()].sort((a, b) => b[1] - a[1]) : []
      const spiceCounts = stats ? [...stats.spiceCounts.entries()].sort((a, b) => b[1] - a[1]) : []
      const summary = {
        totalVisits: stats?.orderIds.size || 0,
        totalOrders: stats?.orderIds.size || 0,
        totalSpending: Math.round((stats?.totalSpending || 0) * 100) / 100,
        orderHistory: stats?.orderHistory.slice(0, 10) || [],
        lastVisit: stats?.lastVisit || null,
        favoriteItems: itemCounts.slice(0, 3).map(([name, count]) => ({ name, count })),
        favoriteThalis: thaliCounts.slice(0, 3).map(([name, count]) => ({ name, count })),
        spicePreference: spiceCounts[0]?.[0] || null,
        lastOrdered: stats?.lastOrdered || null,
        lastInstruction: stats?.lastInstruction || ''
      }
      const preferences = customer.preferences && typeof customer.preferences === 'object' ? customer.preferences : {}
      const result = {
        ...customer,
        ...summary,
        preferences,
        category: categoryFor(summary, rules),
        isNew: !customer.id && summary.totalVisits === 0
      }
      return result
    }

    if (requestedMobile) {
      const profile = customerRows.find(customer => normalizeMobile(customer.mobile) === requestedMobile)
      const hasHistory = statsByMobile.has(requestedMobile)
      const historyOrder = completedOrders.find(order => normalizeMobile(order.customer_mobile) === requestedMobile)
      if (!profile && !hasHistory) {
        return NextResponse.json({
          id: null,
          name: '',
          mobile: requestedMobile,
          preferences: {},
          totalVisits: 0,
          totalOrders: 0,
          totalSpending: 0,
          lastVisit: null,
          favoriteItems: [],
          favoriteThalis: [],
          spicePreference: null,
          lastOrdered: null,
          lastInstruction: '',
          category: 'New',
          isNew: true
        })
      }
      const historyProfile: CustomerRow = profile || {
        id: null,
        name: historyOrder?.customer_name || '',
        mobile: requestedMobile,
        preferences: {}
      }
      const customerName = normalizeCustomerName(historyProfile.name)
      const matchingOrderIds = new Set(completedOrders
        .filter(order => {
          const orderMobile = normalizeMobile(order.customer_mobile)
          return orderMobile === requestedMobile || (
            !orderMobile &&
            customerName !== '' &&
            normalizeCustomerName(order.customer_name) === customerName
          )
        })
        .map(order => order.id))
      const result = enrich(historyProfile, requestedMobile)
      return NextResponse.json({
        ...result,
        totalVisits: matchingOrderIds.size,
        totalOrders: matchingOrderIds.size
      })
    }

    return NextResponse.json(customerRows.map(customer => enrich(customer)))
  } catch (error) {
    console.error('Error fetching customer intelligence:', error)
    return NextResponse.json({ error: 'Failed to fetch customer history. Run add-customer-intelligence.sql if the migration has not been applied.' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const { user, errorResponse } = await getApiUser(request)
    if (errorResponse) return errorResponse
    if (!user || !['admin', 'waiter'].includes(user.role)) {
      return NextResponse.json({ error: 'You are not allowed to save customer data' }, { status: 403 })
    }

    const body: {
      name?: unknown
      mobile?: unknown
      email?: unknown
      address?: unknown
      preferences?: unknown
    } = await request.json()
    const name = String(body.name || '').trim()
    const mobile = normalizeMobile(body.mobile)
    if (!name) return NextResponse.json({ error: 'Customer name is required' }, { status: 400 })
    if (!mobile) return NextResponse.json({ error: 'A valid mobile number is required' }, { status: 400 })

    const { data: customers, error: lookupError } = await supabase.from('customers').select('id, mobile, preferences')
    if (lookupError) throw lookupError
    const existingCustomerRows: CustomerRow[] = customers || []
    const existing = existingCustomerRows.find(customer => normalizeMobile(customer.mobile) === mobile)
    const preferences = body.preferences && typeof body.preferences === 'object' && !Array.isArray(body.preferences)
      ? body.preferences as Record<string, unknown>
      : undefined
    const payload = {
      name,
      mobile,
      ...(typeof body.email === 'string' ? { email: body.email } : {}),
      ...(typeof body.address === 'string' ? { address: body.address } : {}),
      ...(preferences ? { preferences } : {})
    }
    const query = existing?.id
      ? supabase.from('customers').update(payload).eq('id', existing.id)
      : supabase.from('customers').insert(payload)
    let { data, error } = await query.select().single()
    if (error?.code === '23505') {
      const { data: refreshedCustomers, error: refreshError } = await supabase.from('customers').select('id, name, mobile, preferences')
      if (refreshError) throw refreshError
      const refreshedCustomerRows: CustomerRow[] = refreshedCustomers || []
      const concurrentCustomer = refreshedCustomerRows.find(customer => normalizeMobile(customer.mobile) === mobile)
      if (!concurrentCustomer) throw error
      ;({ data, error } = await supabase.from('customers').update(payload).eq('id', concurrentCustomer.id).select().single())
    }
    if (error) throw error
    return NextResponse.json(data)
  } catch (error) {
    console.error('Error saving customer:', error)
    return NextResponse.json({ error: 'Failed to save customer. Check that the customer intelligence migration has been applied.' }, { status: 500 })
  }
}
