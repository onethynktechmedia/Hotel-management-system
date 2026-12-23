'use client'

import { useState, useEffect, useMemo } from 'react'
import { 
  BarChart, 
  ComposedChart,
  Bar, 
  Line,
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  Legend, 
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell
} from 'recharts'
import {
  Download,
  TrendingUp,
  DollarSign,
  UtensilsCrossed,
  FileText,
  CheckCircle,
  FileSpreadsheet,
  FileDown,
  Printer,
  Table as TableIcon,
  UserCheck,
  X
} from 'lucide-react'
import { playClickSound, playSuccessSound } from '@/lib/sound-effects'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import * as XLSX from 'xlsx'

// Utility function to format order ID as DPK-XXX
const formatOrderId = (orderId: string) => {
  const hash = orderId.split('').reduce((acc, char) => {
    return acc + char.charCodeAt(0)
  }, 0)
  const orderNumber = (hash % 999) + 1
  return `DPK-${String(orderNumber).padStart(3, '0')}`
}

interface ReportsProps {
  orders: any[]
  payments: any[]
  dishes: any[]
  tables: any[]
}

const money = (value: number) => `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const localDateInput = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
const dayStart = (value: Date) => { const date = new Date(value); date.setHours(0, 0, 0, 0); return date }
const dayEnd = (value: Date) => { const date = new Date(value); date.setHours(23, 59, 59, 999); return date }
const weekStart = (value: Date) => { const date = dayStart(value); date.setDate(date.getDate() - ((date.getDay() + 6) % 7)); return date }
const monthStart = (value: Date) => new Date(value.getFullYear(), value.getMonth(), 1)
const yearStart = (value: Date) => new Date(value.getFullYear(), 0, 1)
const inRange = (date: Date, start: Date, end: Date) => date >= start && date <= end
const validDate = (value: any) => { const date = new Date(value); return Number.isNaN(date.getTime()) ? null : date }
const isFinalOrder = (order: any) => ['paid', 'completed'].includes(String(order.status || '').toLowerCase())
const isCancelledOrder = (order: any) => String(order.status || '').toLowerCase() === 'cancelled'
const getOrderItems = (order: any) => {
  if (!Array.isArray(order.order_items)) return []
  const seen = new Set<string>()
  return order.order_items.filter((item: any) => {
    if (!item?.id) return true
    const id = String(item.id)
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}
const getItemDish = (item: any, dishes: any[]) => item.dishes || item.dish || dishes.find(dish => dish.id === item.dish_id)
const getItemPrice = (item: any, dish: any) => Number(item.price ?? dish?.price ?? 0) || 0
const getWaiterName = (order: any) => order.users?.name || order.waiter?.name || order.waiter_name || 'Unassigned'

export default function Reports({ orders, payments, dishes, tables }: ReportsProps) {
  const [reportType, setReportType] = useState<'sales' | 'orders' | 'tables' | 'dishes' | 'staff'>('sales')
  const [dateRange, setDateRange] = useState<'today' | 'yesterday' | 'week' | 'month' | 'year' | 'custom'>('month')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [selectedTable, setSelectedTable] = useState<string>('all')
  const [selectedWaiter, setSelectedWaiter] = useState<string>('all')
  const [paymentMethod, setPaymentMethod] = useState<'all' | 'cash' | 'upi' | 'card'>('all')
  const [foodTypeFilter, setFoodTypeFilter] = useState<'all' | 'veg' | 'nonveg'>('all')
  const [reportData, setReportData] = useState<any>(null)
  const [showExportModal, setShowExportModal] = useState(false)
  const [exportFormat, setExportFormat] = useState<'pdf' | 'csv' | 'excel'>('pdf')
  const [analyticsView, setAnalyticsView] = useState<'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom' | 'items' | 'categories' | 'hours' | 'payments' | 'staff'>('daily')
  const [analyticsDate, setAnalyticsDate] = useState(localDateInput(new Date()))
  const [analyticsMonth, setAnalyticsMonth] = useState(localDateInput(new Date()).slice(0, 7))
  const [analyticsYear, setAnalyticsYear] = useState(String(new Date().getFullYear()))
  const [itemPeriod, setItemPeriod] = useState<'today' | 'yesterday' | 'week' | 'month' | 'year' | 'custom'>('month')
  const [itemStart, setItemStart] = useState('')
  const [itemEnd, setItemEnd] = useState('')
  const [itemSearch, setItemSearch] = useState('')
  const [itemSort, setItemSort] = useState<'quantity' | 'revenue' | 'name'>('revenue')

  const updateGlobalDatePreset = (value: typeof itemPeriod) => {
    setItemPeriod(value)
    setDateRange(value)
    setAnalyticsView(value === 'week' ? 'weekly' : value === 'month' ? 'monthly' : value === 'year' ? 'yearly' : value === 'custom' ? 'custom' : 'daily')
    const now = new Date()
    if (value === 'today' || value === 'week') setAnalyticsDate(localDateInput(now))
    if (value === 'yesterday') { const yesterday = new Date(now); yesterday.setDate(yesterday.getDate() - 1); setAnalyticsDate(localDateInput(yesterday)) }
    if (value === 'month') setAnalyticsMonth(localDateInput(now).slice(0, 7))
    if (value === 'year') setAnalyticsYear(String(now.getFullYear()))
  }
  const applyGlobalCustomRange = (start: string, end: string) => {
    setItemPeriod('custom'); setDateRange('custom')
    setItemStart(start); setItemEnd(end); setStartDate(start); setEndDate(end)
  }

  const analytics = useMemo(() => {
    const now = new Date()
    const selectedDay = dayStart(validDate(analyticsDate) || now)
    const [monthYear, monthNumber] = analyticsMonth.split('-').map(Number)
    const selectedMonthStart = new Date(monthYear || now.getFullYear(), (monthNumber || now.getMonth() + 1) - 1, 1)
    const selectedYear = Number(analyticsYear) || now.getFullYear()
    const dayRange = { start: selectedDay, end: dayEnd(selectedDay) }
    const selectedWeekStart = weekStart(selectedDay)
    const selectedWeekEnd = selectedWeekStart.getTime() === weekStart(now).getTime() ? dayEnd(now) : dayEnd(new Date(selectedWeekStart.getTime() + 6 * 86400000))
    const weekRange = { start: selectedWeekStart, end: selectedWeekEnd }
    const selectedMonthEndDay = selectedMonthStart.getFullYear() === now.getFullYear() && selectedMonthStart.getMonth() === now.getMonth()
      ? now.getDate()
      : new Date(selectedMonthStart.getFullYear(), selectedMonthStart.getMonth() + 1, 0).getDate()
    const monthRange = { start: selectedMonthStart, end: dayEnd(new Date(selectedMonthStart.getFullYear(), selectedMonthStart.getMonth(), selectedMonthEndDay)) }
    const yearRange = { start: new Date(selectedYear, 0, 1), end: selectedYear === now.getFullYear() ? dayEnd(now) : new Date(selectedYear, 11, 31, 23, 59, 59, 999) }
    const completedPayments = payments.filter(payment => String(payment.status || '').toLowerCase() === 'completed')
    const paidByOrder = new Map<string, number>()
    completedPayments.forEach(payment => paidByOrder.set(payment.order_id, (paidByOrder.get(payment.order_id) || 0) + (Number(payment.amount) || 0)))
    const revenueForOrder = (order: any) => {
      if (!isFinalOrder(order)) return 0
      const paid = paidByOrder.get(order.id)
      return paid !== undefined ? paid : (Number(order.total_amount) || 0)
    }
    const summarize = (range: {start: Date; end: Date}) => {
      const selectedOrders = orders.filter(order => { const date = validDate(order.created_at); return date && inRange(date, range.start, range.end) })
      const closed = selectedOrders.filter(isFinalOrder)
      const revenue = closed.reduce((sum, order) => sum + revenueForOrder(order), 0)
      const quantity = closed.reduce((sum, order) => sum + getOrderItems(order).reduce((itemsSum: number, item: any) => itemsSum + (Number(item.quantity) || 0), 0), 0)
      return { orders: selectedOrders, closed, revenue, quantity, completed: closed.length, cancelled: selectedOrders.filter(isCancelledOrder).length, average: closed.length ? revenue / closed.length : 0 }
    }
    const day = summarize(dayRange)
    const week = summarize(weekRange)
    const month = summarize(monthRange)
    const year = summarize(yearRange)
    const previousMonthStart = new Date(selectedMonthStart.getFullYear(), selectedMonthStart.getMonth() - 1, 1)
    const previousMonthEndDay = Math.min(monthRange.end.getDate(), new Date(previousMonthStart.getFullYear(), previousMonthStart.getMonth() + 1, 0).getDate())
    const previousMonthRange = { start: previousMonthStart, end: dayEnd(new Date(previousMonthStart.getFullYear(), previousMonthStart.getMonth(), previousMonthEndDay)) }
    const previousMonth = summarize(previousMonthRange)
    const change = (current: number, previous: number) => previous ? ((current - previous) / previous) * 100 : (current ? 100 : 0)
    const hourly = Array.from({ length: 24 }, (_, hour) => ({ label: `${hour % 12 || 12}${hour < 12 ? 'a' : 'p'}`, revenue: 0, orders: 0 }))
    day.closed.forEach(order => { const date = validDate(order.created_at); if (date) hourly[date.getHours()].revenue += revenueForOrder(order) })
    day.orders.forEach(order => { const date = validDate(order.created_at); if (date && !isCancelledOrder(order)) hourly[date.getHours()].orders += 1 })
    const weekDays = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(weekRange.start); date.setDate(date.getDate() + index)
      const value = summarize({ start: dayStart(date), end: dayEnd(date) })
      return { label: date.toLocaleDateString('en-IN', { weekday: 'short' }), revenue: value.revenue, orders: value.completed, date }
    })
    const monthDays = Array.from({ length: monthRange.end.getDate() }, (_, index) => {
      const date = new Date(monthRange.start.getFullYear(), monthRange.start.getMonth(), index + 1)
      const value = summarize({ start: dayStart(date), end: dayEnd(date) })
      return { label: String(index + 1), revenue: value.revenue, orders: value.completed, date }
    })
    const yearMonths = Array.from({ length: selectedYear === now.getFullYear() ? now.getMonth() + 1 : 12 }, (_, index) => {
      const start = new Date(selectedYear, index, 1), end = selectedYear === now.getFullYear() && index === now.getMonth() ? dayEnd(now) : new Date(selectedYear, index + 1, 0, 23, 59, 59, 999)
      return { label: start.toLocaleDateString('en-IN', { month: 'short' }), revenue: summarize({ start, end }).revenue }
    })
    const hourlyPeak = [...hourly].sort((a, b) => b.revenue - a.revenue)[0]
    const topDay = [...monthDays].sort((a, b) => b.revenue - a.revenue)[0]
    const bottomDay = [...monthDays].sort((a, b) => a.revenue - b.revenue)[0]
    const bestDay = [...weekDays].sort((a, b) => b.revenue - a.revenue)[0]
    const lowDay = [...weekDays].sort((a, b) => a.revenue - b.revenue)[0]
    const previousDay = summarize({ start: new Date(dayRange.start.getTime() - 86400000), end: new Date(dayRange.start.getTime() - 1) })
    const previousWeekRange = { start: new Date(weekRange.start.getTime() - 7 * 86400000), end: new Date(weekRange.end.getTime() - 7 * 86400000) }
    const previousWeek = summarize(previousWeekRange)
    const selectedYearEnd = yearRange.end
    const previousYearEndMonth = selectedYearEnd.getMonth()
    const previousYearEndDay = Math.min(selectedYearEnd.getDate(), new Date(selectedYear - 1, previousYearEndMonth + 1, 0).getDate())
    const previousYearRange = { start: new Date(selectedYear - 1, 0, 1), end: selectedYear === now.getFullYear() ? new Date(selectedYear - 1, previousYearEndMonth, previousYearEndDay, 23, 59, 59, 999) : new Date(selectedYear - 1, 11, 31, 23, 59, 59, 999) }
    const previousYear = summarize(previousYearRange)
    const previousHourly = Array.from({ length: 24 }, () => 0)
    previousDay.closed.forEach(order => { const date = validDate(order.created_at); if (date) previousHourly[date.getHours()] += revenueForOrder(order) })
    const previousWeekDays = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(previousWeekRange.start); date.setDate(date.getDate() + index)
      return dayStart(date) <= dayStart(previousWeekRange.end) ? summarize({ start: dayStart(date), end: dayEnd(date) }).revenue : 0
    })
    const previousMonthLength = previousMonthRange.end.getDate()
    const previousMonthDays = Array.from({ length: Math.max(monthRange.end.getDate(), previousMonthLength) }, (_, index) => {
      const date = new Date(previousMonthRange.start.getFullYear(), previousMonthRange.start.getMonth(), index + 1)
      return date.getMonth() === previousMonthRange.start.getMonth() ? summarize({ start: dayStart(date), end: dayEnd(date) }).revenue : 0
    })
    const previousYearMonths = Array.from({ length: yearMonths.length }, (_, index) => {
      const start = new Date(selectedYear - 1, index, 1)
      const endDay = selectedYear === now.getFullYear() && index === now.getMonth() ? Math.min(now.getDate(), new Date(selectedYear - 1, index + 1, 0).getDate()) : new Date(selectedYear - 1, index + 1, 0).getDate()
      return summarize({ start, end: dayEnd(new Date(selectedYear - 1, index, endDay)) }).revenue
    })
    let itemRange = { start: monthRange.start, end: monthRange.end }
    if (itemPeriod === 'today') itemRange = dayRange
    if (itemPeriod === 'yesterday') { const yesterday = new Date(now); yesterday.setDate(yesterday.getDate() - 1); itemRange = { start: dayStart(yesterday), end: dayEnd(yesterday) } }
    if (itemPeriod === 'week') itemRange = { start: weekStart(now), end: dayEnd(now) }
    if (itemPeriod === 'month') itemRange = { start: monthStart(now), end: dayEnd(now) }
    if (itemPeriod === 'year') itemRange = { start: yearStart(now), end: dayEnd(now) }
    if (itemPeriod === 'custom') {
      const start = validDate(itemStart), end = validDate(itemEnd)
      itemRange = start && end ? { start: dayStart(start), end: dayEnd(end) } : { start: new Date(8640000000000000), end: new Date(0) }
    }
    const customIsValid = itemRange.start <= itemRange.end
    const customDays = customIsValid ? Math.floor((dayStart(itemRange.end).getTime() - dayStart(itemRange.start).getTime()) / 86400000) + 1 : 0
    const customByMonth = customDays > 62
    const customBucketCount = customIsValid ? customByMonth
      ? (itemRange.end.getFullYear() - itemRange.start.getFullYear()) * 12 + itemRange.end.getMonth() - itemRange.start.getMonth() + 1
      : customDays : 0
    const customPreviousRange = { start: new Date(itemRange.start.getTime() - customDays * 86400000), end: new Date(itemRange.start.getTime() - 1) }
    const customSummary = summarize(itemRange)
    const customChart = Array.from({ length: customBucketCount }, (_, index) => {
      let start: Date, end: Date, previousStart: Date, previousEnd: Date
      if (customByMonth) {
        start = new Date(itemRange.start.getFullYear(), itemRange.start.getMonth() + index, index === 0 ? itemRange.start.getDate() : 1)
        end = new Date(itemRange.start.getFullYear(), itemRange.start.getMonth() + index + 1, 0, 23, 59, 59, 999)
        if (end > itemRange.end) end = itemRange.end
        previousStart = new Date(start.getTime() - customDays * 86400000)
        previousEnd = new Date(end.getTime() - customDays * 86400000)
      } else {
        start = new Date(itemRange.start); start.setDate(start.getDate() + index); start = dayStart(start)
        end = dayEnd(start)
        previousStart = new Date(customPreviousRange.start); previousStart.setDate(previousStart.getDate() + index); previousStart = dayStart(previousStart)
        previousEnd = dayEnd(previousStart)
      }
      return { label: customByMonth ? start.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' }) : localDateInput(start).slice(5), revenue: summarize({ start, end }).revenue, previous: summarize({ start: previousStart, end: previousEnd }).revenue }
    })
    const comparisonChart = analyticsView === 'custom' ? customChart
      : (analyticsView === 'daily' ? hourly : analyticsView === 'weekly' ? weekDays : analyticsView === 'monthly' ? monthDays : yearMonths).map((point: any, index: number) => ({ ...point, previous: analyticsView === 'daily' ? previousHourly[index] : analyticsView === 'weekly' ? previousWeekDays[index] : analyticsView === 'monthly' ? previousMonthDays[index] : previousYearMonths[index] }))
    const itemOrders = orders.filter(order => { const date = validDate(order.created_at); return date && inRange(date, itemRange.start, itemRange.end) && isFinalOrder(order) })
    const peakHours = Array.from({ length: 24 }, (_, hour) => ({ label: `${hour % 12 || 12}${hour < 12 ? 'a' : 'p'}`, revenue: 0, orders: 0 }))
    orders.filter(order => { const date = validDate(order.created_at); return date && inRange(date, itemRange.start, itemRange.end) && !isCancelledOrder(order) }).forEach(order => {
      const date = validDate(order.created_at)!
      peakHours[date.getHours()].orders += 1
      peakHours[date.getHours()].revenue += revenueForOrder(order)
    })
    const busiestHour = [...peakHours].sort((a, b) => b.orders - a.orders)[0]
    const highestRevenueHour = [...peakHours].sort((a, b) => b.revenue - a.revenue)[0]
    const itemMap = new Map<string, any>()
    itemOrders.forEach(order => getOrderItems(order).forEach((item: any) => {
      const dish = getItemDish(item, dishes)
      const id = item.dish_id || dish?.id || item.name || 'unknown'
      const row = itemMap.get(id) || { id, name: dish?.name || item.name || 'Unknown dish', category: dish?.category || 'Uncategorized', foodType: dish?.food_type || item.dish_type || 'unknown', quantity: 0, revenue: 0 }
      const quantity = Number(item.quantity) || 0
      row.quantity += quantity; row.revenue += getItemPrice(item, dish) * quantity
      itemMap.set(id, row)
    }))
    const allDishRows = [...itemMap.values()].map(row => ({ ...row, averagePrice: row.quantity ? row.revenue / row.quantity : 0 }))
    const allMenuDishes = dishes.map(dish => itemMap.get(dish.id) || ({ id: dish.id, name: dish.name, category: dish.category || 'Uncategorized', foodType: dish.food_type || 'unknown', quantity: 0, revenue: 0, averagePrice: 0 }))
    const filteredDishRows = allDishRows.filter(row => `${row.name} ${row.category}`.toLowerCase().includes(itemSearch.toLowerCase()))
    filteredDishRows.sort((a, b) => itemSort === 'name' ? a.name.localeCompare(b.name) : b[itemSort] - a[itemSort])
    const categories = Object.values(allDishRows.reduce((map: any, row) => {
      const current = map[row.category] || { category: row.category, quantity: 0, revenue: 0 }
      current.quantity += row.quantity; current.revenue += row.revenue; map[row.category] = current; return map
    }, {})) as any[]
    const staffMap = new Map<string, any>()
    orders.filter(order => validDate(order.created_at) && inRange(validDate(order.created_at)!, itemRange.start, itemRange.end)).forEach(order => {
      const name = getWaiterName(order), row = staffMap.get(name) || { name, orders: 0, revenue: 0, completed: 0 }
      row.orders++; if (isFinalOrder(order)) row.completed++; row.revenue += revenueForOrder(order); staffMap.set(name, row)
    })
    const staff = [...staffMap.values()].map(row => ({ ...row, average: row.completed ? row.revenue / row.completed : 0 })).sort((a, b) => b.revenue - a.revenue)
    const paymentRange = itemRange
    const selectedPayments = completedPayments.filter(payment => { const date = validDate(payment.created_at); return date && inRange(date, paymentRange.start, paymentRange.end) })
    const paymentGroups = Object.values(selectedPayments.reduce((map: any, payment) => {
      const method = String(payment.payment_method || 'other').toLowerCase()
      const key = ['cash', 'upi', 'card'].includes(method) ? method : 'other'
      map[key] ||= { method: key.toUpperCase(), amount: 0, count: 0 }; map[key].amount += Number(payment.amount) || 0; map[key].count++; return map
    }, { cash: { method: 'CASH', amount: 0, count: 0 }, upi: { method: 'UPI', amount: 0, count: 0 }, card: { method: 'CARD', amount: 0, count: 0 }, other: { method: 'OTHER', amount: 0, count: 0 } })) as any[]
    const pendingPayments = orders.filter(order => {
      const date = validDate(order.created_at)
      return date && inRange(date, paymentRange.start, paymentRange.end) && !isCancelledOrder(order) && !isFinalOrder(order)
    }).reduce((sum, order) => sum + Math.max(0, (Number(order.total_amount) || 0) - (paidByOrder.get(order.id) || 0)), 0)
    const periodPrevious = analyticsView === 'custom' ? summarize(customPreviousRange) : analyticsView === 'daily' ? previousDay : analyticsView === 'weekly' ? previousWeek : analyticsView === 'monthly' ? previousMonth : previousYear
    const selectedPeriodSummary = analyticsView === 'custom' ? customSummary : analyticsView === 'daily' ? day : analyticsView === 'weekly' ? week : analyticsView === 'monthly' ? month : year
    const periodGrowth = change(selectedPeriodSummary.revenue, periodPrevious.revenue)
    const dailyDishSales = new Map<string, { name: string; quantity: number }>()
    day.closed.forEach(order => getOrderItems(order).forEach((item: any) => {
      const dish = getItemDish(item, dishes), name = dish?.name || item.name || 'Unknown dish'
      dailyDishSales.set(name, { name, quantity: (dailyDishSales.get(name)?.quantity || 0) + (Number(item.quantity) || 0) })
    }))
    const topDailyDish = [...dailyDishSales.values()].sort((a, b) => b.quantity - a.quantity)[0]
    const monthDishSales = new Map<string, { name: string; quantity: number }>()
    month.closed.forEach(order => getOrderItems(order).forEach((item: any) => {
      const dish = getItemDish(item, dishes), name = dish?.name || item.name || 'Unknown dish'
      monthDishSales.set(name, { name, quantity: (monthDishSales.get(name)?.quantity || 0) + (Number(item.quantity) || 0) })
    }))
    const topMonthDish = [...monthDishSales.values()].sort((a, b) => b.quantity - a.quantity)[0]
    return { day, week, month, year, customSummary, previousMonth, previousYear, periodPrevious, selectedPeriodSummary, periodGrowth, growth: change(month.revenue, previousMonth.revenue), hourly, peakHours, busiestHour, highestRevenueHour, hourlyPeak, weekDays, monthDays, yearMonths, comparisonChart, topDay, bottomDay, bestDay, lowDay, topDailyDish, topMonthDish, itemRange, dishRows: filteredDishRows, allDishRows, allMenuDishes, categories, staff, selectedPayments, paymentGroups, paymentTotal: selectedPayments.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0), pendingPayments }
  }, [orders, payments, dishes, analyticsDate, analyticsMonth, analyticsYear, itemPeriod, itemStart, itemEnd, itemSearch, itemSort, analyticsView])

  const analyticsTitle = ({ daily: 'Daily Sales Report', weekly: 'Weekly Sales Report', monthly: 'Monthly Sales Report', yearly: 'Yearly Sales Report', custom: 'Custom Range Sales Report', items: 'Dish-wise Sales Report', categories: 'Category-wise Sales Report', hours: 'Peak Business Hours Report', payments: 'Payment Report', staff: 'Staff Performance Report' } as Record<typeof analyticsView, string>)[analyticsView]
  const analyticsDateLabel = analyticsView === 'daily'
    ? analyticsDate
    : analyticsView === 'weekly'
      ? `${localDateInput(weekStart(validDate(analyticsDate) || new Date()))} to ${localDateInput(weekStart(validDate(analyticsDate) || new Date()).getTime() === weekStart(new Date()).getTime() ? new Date() : new Date(weekStart(validDate(analyticsDate) || new Date()).getTime() + 6 * 86400000))}`
      : analyticsView === 'monthly'
        ? analyticsMonth
        : analyticsView === 'yearly'
          ? analyticsYear
          : itemPeriod === 'custom' ? `${itemStart || '—'} to ${itemEnd || '—'}` : itemPeriod.replace(/^./, char => char.toUpperCase())
  const getAnalyticsExportRows = (): (string | number)[][] => {
    if (analyticsView === 'items') return analytics.dishRows.map((row: any) => [row.name, row.category, row.foodType, row.quantity, Number(row.revenue.toFixed(2)), Number(row.averagePrice.toFixed(2))])
    if (analyticsView === 'categories') return analytics.categories.map((row: any) => [row.category, row.quantity, Number(row.revenue.toFixed(2))])
    if (analyticsView === 'hours') return analytics.peakHours.map((row: any) => [row.label, row.orders, Number(row.revenue.toFixed(2))])
    if (analyticsView === 'payments') return [...analytics.paymentGroups.map((row: any) => [row.method, row.count, Number(row.amount.toFixed(2))]), ['Pending', '', Number(analytics.pendingPayments.toFixed(2))]]
    if (analyticsView === 'staff') return analytics.staff.map((row: any) => [row.name, row.orders, Number(row.revenue.toFixed(2)), Number(row.average.toFixed(2)), row.completed])
    return analytics.comparisonChart.map((row: any) => [row.label, Number(row.revenue.toFixed(2)), Number(row.previous.toFixed(2))])
  }
  const getAnalyticsExportHeaders = () => {
    if (analyticsView === 'items') return ['Dish', 'Category', 'Veg / Non-Veg', 'Quantity Sold', 'Revenue (INR)', 'Average Price (INR)']
    if (analyticsView === 'categories') return ['Category', 'Quantity Sold', 'Revenue (INR)']
    if (analyticsView === 'hours') return ['Hour', 'Orders', 'Revenue (INR)']
    if (analyticsView === 'payments') return ['Payment Method', 'Payments', 'Amount (INR)']
    if (analyticsView === 'staff') return ['Waiter', 'Orders Handled', 'Sales (INR)', 'Average Order (INR)', 'Completed Orders']
    return ['Period', 'Revenue (INR)', 'Previous Period Revenue (INR)']
  }
  const exportAnalyticsPDF = () => {
    const doc = new jsPDF()
    doc.setTextColor(93, 58, 26); doc.setFontSize(20); doc.text('Dhole Patil Khanawal', 14, 20)
    doc.setFontSize(14); doc.text(analyticsTitle, 14, 30)
    doc.setFontSize(10); doc.setTextColor(90); doc.text(`Date range: ${analyticsDateLabel}`, 14, 38); doc.text(`Generated: ${new Date().toLocaleString()}`, 14, 44)
    autoTable(doc, { startY: 52, head: [getAnalyticsExportHeaders()], body: getAnalyticsExportRows(), theme: 'grid', headStyles: { fillColor: [93, 58, 26], textColor: [255, 255, 255] }, styles: { fontSize: 8 }, alternateRowStyles: { fillColor: [245, 245, 220] } })
    doc.save(`${analyticsView}-report-${new Date().toISOString().slice(0, 10)}.pdf`)
  }
  const exportAnalyticsExcel = () => {
    const workbook = XLSX.utils.book_new()
    const metadata = [['Restaurant', 'Dhole Patil Khanawal'], ['Report', analyticsTitle], ['Selected Date Range', analyticsDateLabel], ['Generated', new Date().toLocaleString()]]
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(metadata), 'Report Info')
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([getAnalyticsExportHeaders(), ...getAnalyticsExportRows()]), 'Analytics')
    XLSX.writeFile(workbook, `${analyticsView}-report-${new Date().toISOString().slice(0, 10)}.xlsx`)
  }
  const printAnalyticsReport = () => {
    const printWindow = window.open('', '_blank', 'width=1000,height=750')
    if (!printWindow) { window.print(); return }
    const escapeHtml = (value: string | number) => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] || char))
    const headers = getAnalyticsExportHeaders(), rows = getAnalyticsExportRows()
    printWindow.document.write(`<!doctype html><html><head><title>${escapeHtml(analyticsTitle)}</title><style>body{font:14px Arial,sans-serif;color:#382719;padding:32px}h1,h2{color:#5D3A1A}table{width:100%;border-collapse:collapse;margin-top:24px}th{background:#5D3A1A;color:#fff;text-align:left}td,th{border:1px solid #d8cbb8;padding:9px}tr:nth-child(even){background:#f5f5dc}.meta{color:#555}</style></head><body><h1>Dhole Patil Khanawal</h1><h2>${escapeHtml(analyticsTitle)}</h2><div class="meta">Date range: ${escapeHtml(analyticsDateLabel)}<br>Generated: ${escapeHtml(new Date().toLocaleString())}</div><table><thead><tr>${headers.map(header => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></body></html>`)
    printWindow.document.close(); printWindow.focus(); printWindow.print()
  }

  useEffect(() => {
    generateReport()
  }, [reportType, dateRange, startDate, endDate, selectedTable, selectedWaiter, paymentMethod, foodTypeFilter, orders, payments, dishes, tables])

  const generateReport = () => {
    let filteredOrders = [...orders]
    let filteredPayments = [...payments]

    // Filter by date range
    if (dateRange === 'today') {
      const start = dayStart(new Date()), end = dayEnd(new Date())
      filteredOrders = orders.filter(o => { const date = validDate(o.created_at); return date && inRange(date, start, end) })
      filteredPayments = payments.filter(p => { const date = validDate(p.created_at); return date && inRange(date, start, end) })
    } else if (dateRange === 'yesterday') {
      const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1)
      const start = dayStart(yesterday), end = dayEnd(yesterday)
      filteredOrders = orders.filter(o => { const date = validDate(o.created_at); return date && inRange(date, start, end) })
      filteredPayments = payments.filter(p => { const date = validDate(p.created_at); return date && inRange(date, start, end) })
    } else if (dateRange === 'week') {
      const start = weekStart(new Date()), end = dayEnd(new Date())
      filteredOrders = orders.filter(o => { const date = validDate(o.created_at); return date && inRange(date, start, end) })
      filteredPayments = payments.filter(p => { const date = validDate(p.created_at); return date && inRange(date, start, end) })
    } else if (dateRange === 'month') {
      const start = monthStart(new Date()), end = dayEnd(new Date())
      filteredOrders = orders.filter(o => { const date = validDate(o.created_at); return date && inRange(date, start, end) })
      filteredPayments = payments.filter(p => { const date = validDate(p.created_at); return date && inRange(date, start, end) })
    } else if (dateRange === 'year') {
      const start = yearStart(new Date()), end = dayEnd(new Date())
      filteredOrders = orders.filter(o => { const date = validDate(o.created_at); return date && inRange(date, start, end) })
      filteredPayments = payments.filter(p => { const date = validDate(p.created_at); return date && inRange(date, start, end) })
    } else if (dateRange === 'custom') {
      if (!startDate || !endDate) { filteredOrders = []; filteredPayments = [] }
      else {
        filteredOrders = orders.filter(o => { const date = validDate(o.created_at); return date && inRange(date, dayStart(new Date(startDate)), dayEnd(new Date(endDate))) })
        filteredPayments = payments.filter(p => { const date = validDate(p.created_at); return date && inRange(date, dayStart(new Date(startDate)), dayEnd(new Date(endDate))) })
      }
    }

    // Filter by table
    if (selectedTable !== 'all') {
      filteredOrders = filteredOrders.filter(o => o.table_id === selectedTable)
    }

    // Filter by waiter
    if (selectedWaiter !== 'all') {
      filteredOrders = filteredOrders.filter(o => o.waiter_id === selectedWaiter)
    }

    // Filter by payment method
    if (paymentMethod !== 'all') {
      filteredOrders = filteredOrders.filter(o => String(o.payment_method || o.payment_type || '').toLowerCase() === paymentMethod)
    }

    // Filter by food type
    if (foodTypeFilter !== 'all') {
      filteredOrders = filteredOrders.filter((order: any) => {
        if (!order.order_items || order.order_items.length === 0) return false
        return order.order_items.some((item: any) => {
          const dish = item.dishes || item.dish
          return dish?.food_type === foodTypeFilter
        })
      })
    }

    // Calculate metrics based on report type
    const totalRevenue = filteredPayments
      .filter(p => p.status === 'completed')
      .reduce((sum, p) => sum + p.amount, 0)

    const orderRevenue = filteredOrders
      .filter(o => o.status === 'paid' || o.status === 'completed')
      .reduce((sum, o) => sum + (o.total_amount || 0), 0)

    const finalRevenue = Math.max(totalRevenue, orderRevenue)
    const totalOrders = filteredOrders.length
    const completedOrders = filteredOrders.filter(o => o.status === 'paid' || o.status === 'completed').length
    const avgOrderValue = totalOrders > 0 ? finalRevenue / totalOrders : 0

    // Status distribution
    const statusDistribution = [
      { name: 'Paid', value: filteredOrders.filter(o => o.status === 'paid').length, color: '#5D3A1A' },
      { name: 'Preparing', value: filteredOrders.filter(o => o.status === 'preparing').length, color: '#8B4513' },
      { name: 'Ready', value: filteredOrders.filter(o => o.status === 'ready').length, color: '#DEB887' },
      { name: 'Pending', value: filteredOrders.filter(o => o.status === 'pending').length, color: '#F5F5DC' },
    ]

    // Hourly sales data
    const hourlySales = Array.from({ length: 24 }, (_, i) => {
      const hour24 = i
      const hour12 = hour24 === 0 ? 12 : hour24 > 12 ? hour24 - 12 : hour24
      const period = hour24 < 12 ? 'AM' : 'PM'
      return {
        hour: `${hour12}:00 ${period}`,
        sales: 0,
        orders: 0
      }
    })

    filteredOrders.forEach(order => {
      if (order.status === 'paid' || order.status === 'completed') {
        const date = new Date(order.created_at)
        const hour24 = date.getHours()
        hourlySales[hour24].sales += order.total_amount || 0
        hourlySales[hour24].orders += 1
      }
    })

    // Top selling dishes
    const dishSales: { [key: string]: { name: string, orders: number, revenue: number } } = {}
    filteredOrders.forEach((order: any) => {
      if (order.order_items && order.order_items.length > 0) {
        order.order_items.forEach((item: any) => {
          const dishName = item.dishes?.name || item.dish?.name || 'Unknown'
          const price = item.price || 0
          if (!dishSales[dishName]) {
            dishSales[dishName] = { name: dishName, orders: 0, revenue: 0 }
          }
          dishSales[dishName].orders += item.quantity
          dishSales[dishName].revenue += price * item.quantity
        })
      }
    })
    const topDishes = Object.values(dishSales)
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5)

    // Table performance
    const tablePerformance = tables.map(table => {
      const tableOrders = filteredOrders.filter(o => o.table_id === table.id)
      const tableRevenue = tableOrders
        .filter(o => o.status === 'paid' || o.status === 'completed')
        .reduce((sum, o) => sum + (o.total_amount || 0), 0)
      return {
        tableNumber: table.table_number,
        orders: tableOrders.length,
        revenue: tableRevenue,
        occupied: table.is_occupied
      }
    })

    setReportData({
      totalRevenue: finalRevenue,
      totalOrders,
      completedOrders,
      avgOrderValue,
      statusDistribution,
      hourlySales,
      topDishes,
      tablePerformance,
      filteredOrders,
      filteredPayments
    })
  }

  const exportPDF = () => {
    if (!reportData) return
    playSuccessSound()

    try {
      const doc = new jsPDF()
      
      // Add title
      doc.setFontSize(20)
      doc.setTextColor(93, 58, 26)
      doc.text('Dhole Patil Khanawal', 14, 20)

      doc.setFontSize(14)
      doc.setTextColor(100, 100, 100)
      doc.text(`${reportType.charAt(0).toUpperCase() + reportType.slice(1)} Report`, 14, 30)
      
      doc.setFontSize(10)
      doc.setTextColor(0, 0, 0)
      doc.text(`Generated: ${new Date().toLocaleString()}`, 14, 40)
      doc.text(`Date Range: ${dateRange === 'custom' ? `${startDate} to ${endDate}` : dateRange}`, 14, 47)

      // Summary section
      doc.setFontSize(12)
      doc.setFont('helvetica', 'bold')
      doc.setTextColor(0, 0, 0)
      doc.text('SUMMARY', 14, 60)
      
      doc.setFontSize(10)
      doc.setFont('helvetica', 'normal')
      doc.text(`Total Revenue: ₹${reportData.totalRevenue.toFixed(2)}`, 14, 68)
      doc.text(`Total Orders: ${reportData.totalOrders}`, 14, 75)
      doc.text(`Completed Orders: ${reportData.completedOrders}`, 14, 82)
      doc.text(`Average Order Value: ₹${reportData.avgOrderValue.toFixed(2)}`, 14, 89)

      // Orders table
      const tableData: string[][] = []
      reportData.filteredOrders.forEach((order: any) => {
        const billNo = formatOrderId(order.id)
        const tableNo = order.tables?.table_number || 'N/A'
        const payment = order.payment_method || 'Cash'
        const amount = order.total_amount || 0
        const status = order.status || 'Pending'
        const date = new Date(order.created_at).toLocaleDateString()
        
        tableData.push([billNo, tableNo, payment, amount.toFixed(2), status, date])
      })

      autoTable(doc, {
        startY: 100,
        head: [['Bill No', 'Table', 'Payment', 'Amount', 'Status', 'Date']],
        body: tableData,
        theme: 'grid',
        headStyles: {
          fillColor: [93, 58, 26],
          textColor: [255, 255, 255],
          fontSize: 9,
          fontStyle: 'bold'
        },
        bodyStyles: {
          fontSize: 8,
          cellPadding: 3
        },
        alternateRowStyles: {
          fillColor: [245, 245, 220]
        }
      })

      doc.save(`${reportType}-report-${new Date().toISOString().split('T')[0]}.pdf`)
      setShowExportModal(false)
    } catch (error) {
      console.error('Error generating PDF:', error)
      alert('Failed to generate PDF')
    }
  }

  const exportCSV = () => {
    if (!reportData) return
    playSuccessSound()

    let csvContent = ''
    
    if (reportType === 'sales') {
      csvContent = 'Bill No,Table No,Payment,Amount,Status,Date\n'
      reportData.filteredOrders.forEach((order: any) => {
        const billNo = formatOrderId(order.id)
        const tableNo = order.tables?.table_number || 'N/A'
        const payment = order.payment_method || 'Cash'
        const amount = order.total_amount || 0
        const status = order.status || 'Pending'
        const date = new Date(order.created_at).toLocaleDateString()
        
        csvContent += `"${billNo}","${tableNo}","${payment}",${amount.toFixed(2)},"${status}","${date}"\n`
      })
    } else if (reportType === 'tables') {
      csvContent = 'Table Number,Orders,Revenue,Status\n'
      reportData.tablePerformance.forEach((table: any) => {
        csvContent += `${table.tableNumber},${table.orders},${table.revenue.toFixed(2)},${table.occupied ? 'Occupied' : 'Available'}\n`
      })
    } else if (reportType === 'dishes') {
      csvContent = 'Dish Name,Orders,Revenue\n'
      reportData.topDishes.forEach((dish: any) => {
        csvContent += `"${dish.name}",${dish.orders},${dish.revenue.toFixed(2)}\n`
      })
    }

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${reportType}-report-${new Date().toISOString().split('T')[0]}.csv`
    a.click()
    URL.revokeObjectURL(url)
    setShowExportModal(false)
  }

  const exportExcel = () => {
    if (!reportData) return
    playSuccessSound()

    let data: any[] = []
    
    if (reportType === 'sales') {
      data = reportData.filteredOrders.map((order: any) => ({
        'Bill No': formatOrderId(order.id),
        'Table': order.tables?.table_number || 'N/A',
        'Payment': order.payment_method || 'Cash',
        'Amount': order.total_amount || 0,
        'Status': order.status || 'Pending',
        'Date': new Date(order.created_at).toLocaleDateString()
      }))
    } else if (reportType === 'tables') {
      data = reportData.tablePerformance.map((table: any) => ({
        'Table Number': table.tableNumber,
        'Orders': table.orders,
        'Revenue': table.revenue,
        'Status': table.occupied ? 'Occupied' : 'Available'
      }))
    } else if (reportType === 'dishes') {
      data = reportData.topDishes.map((dish: any) => ({
        'Dish Name': dish.name,
        'Orders': dish.orders,
        'Revenue': dish.revenue
      }))
    }

    const ws = XLSX.utils.json_to_sheet(data)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Report')
    XLSX.writeFile(wb, `${reportType}-report-${new Date().toISOString().split('T')[0]}.xlsx`)
    setShowExportModal(false)
  }

  if (!reportData) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 border-4 border-[#5D3A1A] border-t-transparent rounded-full animate-spin"></div>
          <div className="text-lg font-semibold text-gray-600">Loading report data...</div>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-[#5D3A1A] pt-5">Reports & Analytics</h1>
          <p className="text-gray-600 mt-2 text-sm">Comprehensive business insights and performance metrics</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => { playClickSound(); exportAnalyticsPDF() }} className="flex items-center gap-2 rounded-xl bg-[#5D3A1A] px-4 py-3 font-semibold text-white shadow hover:bg-[#8B4513]"><FileText className="h-4 w-4" />Download PDF</button>
          <button onClick={() => { playClickSound(); exportAnalyticsExcel() }} className="flex items-center gap-2 rounded-xl border border-[#5D3A1A] bg-white px-4 py-3 font-semibold text-[#5D3A1A] hover:bg-[#F5F5DC]"><FileSpreadsheet className="h-4 w-4" />Export Excel</button>
          <button onClick={() => { playClickSound(); printAnalyticsReport() }} className="flex items-center gap-2 rounded-xl border border-[#d8cbb8] bg-white px-4 py-3 font-semibold text-[#5D3A1A] hover:bg-[#F5F5DC]"><Printer className="h-4 w-4" />Print Report</button>
          <button onClick={() => { playClickSound(); setShowExportModal(true) }} className="rounded-xl px-3 py-2 text-sm font-semibold text-gray-600 hover:bg-[#F5F5DC]">More export options</button>
        </div>
      </div>

      {/* Business analytics: all metrics are calculated from the live orders, items and payment records supplied by the dashboard. */}
      <section className="reports-analytics space-y-5">
        <div className="flex flex-col gap-3 rounded-2xl border border-[#e8ddce] bg-[#fffdf9] p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap gap-2">
            {(['daily', 'weekly', 'monthly', 'yearly', 'custom', 'items', 'categories', 'hours', 'payments', 'staff'] as const).map(view => (
              <button key={view} onClick={() => setAnalyticsView(view)} className={`rounded-lg px-3 py-2 text-sm font-semibold capitalize ${analyticsView === view ? 'bg-[#5D3A1A] text-white' : 'bg-[#F5F5DC] text-[#5D3A1A] hover:bg-[#eadfc8]'}`}>{view === 'custom' ? 'Custom Range' : view === 'items' ? 'Dish Sales' : view === 'categories' ? 'Categories' : view === 'hours' ? 'Peak Hours' : view === 'staff' ? 'Staff' : view}</button>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm font-medium text-gray-700">Global date range<select value={itemPeriod} onChange={event => updateGlobalDatePreset(event.target.value as typeof itemPeriod)} className="mt-1 block rounded-lg border border-gray-300 px-3 py-2"><option value="today">Today</option><option value="yesterday">Yesterday</option><option value="week">This Week</option><option value="month">This Month</option><option value="year">This Year</option><option value="custom">Custom Date Range</option></select></label>
            {itemPeriod === 'custom' && <><label className="text-sm text-gray-700">From<input aria-label="Global report start date" type="date" value={itemStart} onChange={event => { setItemStart(event.target.value); setStartDate(event.target.value) }} className="mt-1 block rounded-lg border border-gray-300 px-3 py-2" /></label><label className="text-sm text-gray-700">To<input aria-label="Global report end date" type="date" value={itemEnd} onChange={event => { setItemEnd(event.target.value); setEndDate(event.target.value) }} className="mt-1 block rounded-lg border border-gray-300 px-3 py-2" /></label></>}
            {analyticsView === 'daily' && <label className="text-sm font-medium text-gray-700">Report date<input aria-label="Daily report date" type="date" value={analyticsDate} onChange={event => { setAnalyticsDate(event.target.value); applyGlobalCustomRange(event.target.value, event.target.value) }} className="mt-1 block rounded-lg border border-gray-300 px-3 py-2" /></label>}
            {analyticsView === 'weekly' && <label className="text-sm font-medium text-gray-700">Week containing<input aria-label="Week selection date" type="date" value={analyticsDate} onChange={event => { const start = weekStart(new Date(event.target.value)); const end = new Date(start); end.setDate(end.getDate() + 6); setAnalyticsDate(event.target.value); applyGlobalCustomRange(localDateInput(start), localDateInput(end)) }} className="mt-1 block rounded-lg border border-gray-300 px-3 py-2" /></label>}
            {analyticsView === 'monthly' && <label className="text-sm font-medium text-gray-700">Month<input aria-label="Month selection" type="month" value={analyticsMonth} onChange={event => { const [year, month] = event.target.value.split('-').map(Number); setAnalyticsMonth(event.target.value); applyGlobalCustomRange(`${year}-${String(month).padStart(2, '0')}-01`, localDateInput(new Date(year, month, 0))) }} className="mt-1 block rounded-lg border border-gray-300 px-3 py-2" /></label>}
            {analyticsView === 'yearly' && <label className="text-sm font-medium text-gray-700">Year<input aria-label="Year selection" type="number" min="2000" max="2100" value={analyticsYear} onChange={event => { setAnalyticsYear(event.target.value); applyGlobalCustomRange(`${event.target.value}-01-01`, `${event.target.value}-12-31`) }} className="mt-1 block w-32 rounded-lg border border-gray-300 px-3 py-2" /></label>}
            {analyticsView === 'items' && <>
              <input aria-label="Search dishes" value={itemSearch} onChange={event => setItemSearch(event.target.value)} placeholder="Search dish or category" className="min-w-48 rounded-lg border border-gray-300 px-3 py-2" />
              <label className="text-sm text-gray-700">Sort<select value={itemSort} onChange={event => setItemSort(event.target.value as any)} className="mt-1 block rounded-lg border border-gray-300 px-3 py-2"><option value="revenue">Revenue</option><option value="quantity">Quantity</option><option value="name">Name</option></select></label>
            </>}
            <p className="ml-auto text-xs text-gray-500">Shared date filter · cancelled and open orders excluded from sales</p>
          </div>
        </div>

        {analyticsView !== 'items' && analyticsView !== 'categories' && analyticsView !== 'hours' && analyticsView !== 'payments' && analyticsView !== 'staff' && (() => {
          const result = analytics.selectedPeriodSummary
          return <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                ['Revenue', money(result.revenue)], ['Orders', String(result.orders.length)], ['Items Sold', String(result.quantity)], ['Average Order', money(result.average)],
                ['vs Previous Period', `${analytics.periodGrowth >= 0 ? '+' : ''}${analytics.periodGrowth.toFixed(1)}%`],
                ...(analyticsView === 'daily' ? [['Completed', String(result.completed)], ['Cancelled', String(result.cancelled)], ['Peak Hour', analytics.hourlyPeak?.revenue ? analytics.hourlyPeak.label : '—'], ['Most Selling Dish', analytics.topDailyDish ? `${analytics.topDailyDish.name} · ${analytics.topDailyDish.quantity}` : '—']] : []),
                ...(analyticsView === 'weekly' ? [['Highest Day', `${analytics.bestDay.label} · ${money(analytics.bestDay.revenue)}`], ['Lowest Day', `${analytics.lowDay.label} · ${money(analytics.lowDay.revenue)}`], ['Avg Daily Revenue', money(result.revenue / 7)]] : []),
                ...(analyticsView === 'monthly' ? [['Highest Day', `${analytics.topDay.label} · ${money(analytics.topDay.revenue)}`], ['Lowest Day', `${analytics.bottomDay.label} · ${money(analytics.bottomDay.revenue)}`], ['Most Selling Dish', analytics.topMonthDish ? `${analytics.topMonthDish.name} · ${analytics.topMonthDish.quantity}` : '—'], ['Avg Daily Revenue', money(result.revenue / analytics.monthDays.length)], ['Previous Month', money(analytics.previousMonth.revenue)]] : []),
                ...(analyticsView === 'yearly' ? [['Highest Month', analytics.yearMonths.reduce((a: any, b: any) => a.revenue > b.revenue ? a : b).label], ['Lowest Month', analytics.yearMonths.reduce((a: any, b: any) => a.revenue < b.revenue ? a : b).label], ['Prior Year Revenue', money(analytics.previousYear.revenue)]] : []),
                ...(analyticsView === 'custom' && analytics.comparisonChart.length ? [['Highest Period', analytics.comparisonChart.reduce((a: any, b: any) => a.revenue > b.revenue ? a : b).label], ['Lowest Period', analytics.comparisonChart.reduce((a: any, b: any) => a.revenue < b.revenue ? a : b).label]] : [])
              ].map(([label, value]) => <div key={label} className="rounded-xl border border-[#eadfc8] bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</p><p className="mt-1 break-words text-xl font-bold text-[#5D3A1A]">{value}</p></div>)}
            </div>
            <div className="rounded-2xl border border-[#eadfc8] bg-white p-4 shadow-sm sm:p-5">
              <h3 className="mb-4 font-bold text-[#5D3A1A]">{analyticsView === 'daily' ? 'Hourly Revenue' : analyticsView === 'weekly' ? 'Monday to Sunday' : analyticsView === 'monthly' ? 'Daily Revenue' : analyticsView === 'yearly' ? 'Monthly Revenue' : 'Custom Range Revenue'}</h3>
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={analytics.comparisonChart} margin={{ top: 8, right: 8, bottom: 8, left: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="label" tick={{ fontSize: 11 }} interval={analyticsView === 'monthly' ? 2 : 0} /><YAxis tickFormatter={(value: number) => `₹${value}`} tick={{ fontSize: 11 }} /><Tooltip formatter={(value: any) => money(Number(value) || 0)} /><Legend /><Bar dataKey="revenue" name="Selected period" fill="#8B5E3C" radius={[4, 4, 0, 0]} /><Bar dataKey="previous" name="Previous period" fill="#D6BFA7" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
              {result.orders.length === 0 && <p className="mt-2 text-center text-sm text-gray-500">No order records for this period.</p>}
            </div>
          </>
        })()}

        {(analyticsView === 'items' || analyticsView === 'categories') && <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><div className="rounded-xl bg-white p-4 shadow-sm"><p className="text-xs text-gray-500">Veg Items Sold</p><strong className="text-xl text-[#5D3A1A]">{analytics.allDishRows.filter((row: any) => row.foodType === 'veg').reduce((sum: number, row: any) => sum + row.quantity, 0)}</strong></div><div className="rounded-xl bg-white p-4 shadow-sm"><p className="text-xs text-gray-500">Non-Veg Items Sold</p><strong className="text-xl text-[#5D3A1A]">{analytics.allDishRows.filter((row: any) => row.foodType === 'nonveg').reduce((sum: number, row: any) => sum + row.quantity, 0)}</strong></div><div className="rounded-xl bg-white p-4 shadow-sm"><p className="text-xs text-gray-500">Top Seller</p><strong className="text-xl text-[#5D3A1A]">{[...analytics.allDishRows].sort((a: any, b: any) => b.quantity - a.quantity)[0]?.name || '—'}</strong></div><div className="rounded-xl bg-white p-4 shadow-sm"><p className="text-xs text-gray-500">Highest Revenue Dish</p><strong className="text-xl text-[#5D3A1A]">{[...analytics.allDishRows].sort((a: any, b: any) => b.revenue - a.revenue)[0]?.name || '—'}</strong></div></div>
          {analyticsView === 'items' && <div className="overflow-hidden rounded-2xl border border-[#eadfc8] bg-white shadow-sm"><div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm"><thead className="bg-[#F5F5DC] text-left text-xs uppercase text-gray-700"><tr>{['Dish', 'Category', 'Type', 'Quantity', 'Revenue', 'Avg Selling Price'].map(label => <th key={label} className="px-4 py-3">{label}</th>)}</tr></thead><tbody className="text-[#4A3424]">{analytics.dishRows.map((row: any) => <tr key={row.id} className="border-t border-gray-100"><td className="px-4 py-3 font-semibold">{row.name}</td><td className="px-4 py-3">{row.category}</td><td className="px-4 py-3 capitalize">{row.foodType}</td><td className="px-4 py-3">{row.quantity}</td><td className="px-4 py-3 font-semibold text-[#5D3A1A]">{money(row.revenue)}</td><td className="px-4 py-3">{money(row.averagePrice)}</td></tr>)}{analytics.dishRows.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-600">No finalized dish sales in this date range.</td></tr>}</tbody></table></div></div>}
          <div className="grid gap-5 lg:grid-cols-2"><div className="rounded-xl bg-white p-5 shadow-sm"><h3 className="mb-3 font-bold text-[#5D3A1A]">Category-wise Item Sales</h3><div className="overflow-x-auto"><table className="w-full min-w-[420px] text-sm"><thead className="text-xs uppercase text-gray-500"><tr><th className="py-2 text-left">Category</th><th className="py-2 text-right">Quantity Sold</th><th className="py-2 text-right">Revenue</th></tr></thead><tbody>{analytics.categories.map((row: any) => <tr key={row.category} className="border-t"><td className="py-2">{row.category}</td><td className="py-2 text-right">{row.quantity}</td><td className="py-2 text-right font-semibold">{money(row.revenue)}</td></tr>)}{analytics.categories.length === 0 && <tr><td colSpan={3} className="py-6 text-center text-gray-500">No category sales for this date range.</td></tr>}</tbody></table></div></div><div className="rounded-xl bg-white p-5 shadow-sm"><h3 className="mb-3 font-bold text-[#5D3A1A]">Top 5 / Least 5 by Quantity</h3><div className="grid grid-cols-2 gap-4"><div><p className="mb-2 text-xs font-semibold text-gray-500">BEST SELLING</p>{[...analytics.allDishRows].sort((a: any, b: any) => b.quantity - a.quantity).slice(0, 5).map((row: any) => <p key={row.id} className="py-1 text-sm">{row.name} <b className="float-right">{row.quantity}</b></p>)}</div><div><p className="mb-2 text-xs font-semibold text-gray-500">LEAST SELLING</p>{[...analytics.allMenuDishes].sort((a: any, b: any) => a.quantity - b.quantity).slice(0, 5).map((row: any) => <p key={row.id} className="py-1 text-sm">{row.name} <b className="float-right">{row.quantity}</b></p>)}</div></div></div></div>
        </>}

        {analyticsView === 'hours' && <><div className="grid grid-cols-2 gap-3"><div className="rounded-xl bg-white p-4 shadow-sm"><p className="text-xs text-gray-500">Busiest Hour by Orders</p><strong className="text-xl text-[#5D3A1A]">{analytics.busiestHour.orders ? `${analytics.busiestHour.label} · ${analytics.busiestHour.orders} orders` : 'No orders'}</strong></div><div className="rounded-xl bg-white p-4 shadow-sm"><p className="text-xs text-gray-500">Highest Revenue Hour</p><strong className="text-xl text-[#5D3A1A]">{analytics.highestRevenueHour.revenue ? `${analytics.highestRevenueHour.label} · ${money(analytics.highestRevenueHour.revenue)}` : 'No sales'}</strong></div></div><div className="grid gap-5 lg:grid-cols-2"><div className="rounded-2xl border border-[#eadfc8] bg-white p-5 shadow-sm"><h3 className="mb-4 font-bold text-[#5D3A1A]">Orders and Revenue by Hour</h3><ResponsiveContainer width="100%" height={340}><ComposedChart data={analytics.peakHours}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="label" tick={{ fontSize: 10 }} /><YAxis yAxisId="revenue" tickFormatter={(value: number) => `₹${value}`} /><YAxis yAxisId="orders" orientation="right" allowDecimals={false} /><Tooltip formatter={(value: any, name: string) => name === 'Revenue' ? money(Number(value) || 0) : value} /><Legend /><Bar yAxisId="revenue" dataKey="revenue" name="Revenue" fill="#8B5E3C" /><Line yAxisId="orders" type="monotone" dataKey="orders" name="Orders" stroke="#C58B45" strokeWidth={2} dot={false} /></ComposedChart></ResponsiveContainer>{analytics.peakHours.every((row: any) => row.orders === 0) && <p className="text-center text-sm text-gray-500">No order records in this date range.</p>}</div><div className="overflow-hidden rounded-2xl border border-[#eadfc8] bg-white p-5 shadow-sm"><h3 className="mb-3 font-bold text-[#5D3A1A]">Hourly Breakdown</h3><div className="max-h-[340px] overflow-auto"><table className="w-full min-w-[300px] text-sm"><thead className="sticky top-0 bg-[#F5F5DC] text-left"><tr><th className="px-3 py-2">Hour</th><th className="px-3 py-2 text-right">Orders</th><th className="px-3 py-2 text-right">Revenue</th></tr></thead><tbody>{analytics.peakHours.map((row: any) => <tr key={row.label} className="border-t"><td className="px-3 py-2">{row.label}</td><td className="px-3 py-2 text-right">{row.orders}</td><td className="px-3 py-2 text-right">{money(row.revenue)}</td></tr>)}</tbody></table></div></div></div></>}

        {analyticsView === 'payments' && <div className="grid gap-4 md:grid-cols-3"><div className="rounded-xl bg-white p-5 shadow-sm"><p className="text-sm text-gray-500">Total Collections</p><strong className="text-2xl text-[#5D3A1A]">{money(analytics.paymentTotal)}</strong></div><div className="rounded-xl bg-white p-5 shadow-sm"><p className="text-sm text-gray-500">Pending Payments</p><strong className="text-2xl text-[#5D3A1A]">{money(analytics.pendingPayments)}</strong></div><div className="rounded-xl bg-white p-5 shadow-sm">{analytics.paymentGroups.length ? analytics.paymentGroups.map((row: any) => <div key={row.method} className="flex justify-between border-b py-2 text-sm"><span>{row.method} ({analytics.paymentTotal ? (row.amount / analytics.paymentTotal * 100).toFixed(1) : 0}%)</span><b>{money(row.amount)}</b></div>) : <p className="text-sm text-gray-500">No completed payment records for this period.</p>}</div></div>}
        {analyticsView === 'staff' && <div className="overflow-x-auto rounded-2xl border border-[#eadfc8] bg-white shadow-sm"><table className="w-full min-w-[600px] text-sm"><thead className="bg-[#F5F5DC] text-left text-xs uppercase"><tr>{['Waiter', 'Orders Handled', 'Sales Generated', 'Average Order', 'Completed'].map(label => <th key={label} className="px-4 py-3">{label}</th>)}</tr></thead><tbody>{analytics.staff.map((row: any, index: number) => <tr key={row.name} className="border-t"><td className="px-4 py-3 font-semibold">{row.name}{index === 0 && <span className="ml-2 rounded-full bg-amber-100 px-2 py-1 text-xs text-amber-900">Top performer</span>}</td><td className="px-4 py-3">{row.orders}</td><td className="px-4 py-3">{money(row.revenue)}</td><td className="px-4 py-3">{money(row.average)}</td><td className="px-4 py-3">{row.completed}</td></tr>)}{analytics.staff.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-gray-500">No finalized waiter orders in {analyticsYear}.</td></tr>}</tbody></table></div>}
        <style jsx global>{`
          .reports-analytics tbody td { color: #4A3424 !important; }
          .reports-analytics tbody tr:hover { background-color: #fbf7ef; }
          .reports-analytics h3 + .grid p,
          .reports-analytics h3 + .grid b { color: #4A3424 !important; }
        `}</style>
      </section>

      {/* Report Type Selector */}
      <div className="bg-white rounded-2xl shadow-xl overflow-hidden">
        <div className="p-6 border-b border-gray-200 bg-[#F5F5DC]">
          <h3 className="text-lg font-bold text-gray-900 mb-4">Report Type</h3>
          <div className="flex flex-wrap gap-3">
            <button
              onClick={() => { playClickSound(); setReportType('sales') }}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl font-semibold transition-all ${
                reportType === 'sales'
                  ? 'bg-[#5D3A1A] text-white shadow-lg'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              <DollarSign className="w-4 h-4" />
              Sales Report
            </button>
            <button
              onClick={() => { playClickSound(); setReportType('orders') }}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl font-semibold transition-all ${
                reportType === 'orders'
                  ? 'bg-[#5D3A1A] text-white shadow-lg'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              <FileText className="w-4 h-4" />
              Orders Report
            </button>
            <button
              onClick={() => { playClickSound(); setReportType('tables') }}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl font-semibold transition-all ${
                reportType === 'tables'
                  ? 'bg-[#5D3A1A] text-white shadow-lg'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              <TableIcon className="w-4 h-4" />
              Table Performance
            </button>
            <button
              onClick={() => { playClickSound(); setReportType('dishes') }}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl font-semibold transition-all ${
                reportType === 'dishes'
                  ? 'bg-[#5D3A1A] text-white shadow-lg'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              <UtensilsCrossed className="w-4 h-4" />
              Dish Analytics
            </button>
            <button
              onClick={() => { playClickSound(); setReportType('staff') }}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl font-semibold transition-all ${
                reportType === 'staff'
                  ? 'bg-[#5D3A1A] text-white shadow-lg'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              <UserCheck className="w-4 h-4" />
              Staff Performance
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="p-6 space-y-4">
          {/* Date Range */}
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">Date Range</label>
            <div className="flex flex-wrap gap-2">
              {(['today', 'yesterday', 'week', 'month', 'year', 'custom'] as const).map((range) => (
                <button
                  key={range}
                  onClick={() => { playClickSound(); updateGlobalDatePreset(range) }}
                  className={`px-4 py-2 rounded-lg font-semibold transition-all ${
                    dateRange === range
                      ? 'bg-[#5D3A1A] text-white'
                      : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  {{ today: 'Today', yesterday: 'Yesterday', week: 'This Week', month: 'This Month', year: 'This Year', custom: 'Custom Range' }[range]}
                </button>
              ))}
              {dateRange === 'custom' && (
                <>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => { setStartDate(e.target.value); setItemStart(e.target.value) }}
                    className="px-4 py-2 border-2 border-gray-200 rounded-lg focus:border-[#5D3A1A] focus:outline-none"
                  />
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => { setEndDate(e.target.value); setItemEnd(e.target.value) }}
                    className="px-4 py-2 border-2 border-gray-200 rounded-lg focus:border-[#5D3A1A] focus:outline-none"
                  />
                </>
              )}
            </div>
          </div>

          {/* Additional Filters */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            {/* Table Filter */}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Filter by Table</label>
              <select
                value={selectedTable}
                onChange={(e) => { playClickSound(); setSelectedTable(e.target.value) }}
                className="w-full px-4 py-2 border-2 border-gray-200 rounded-lg focus:border-[#5D3A1A] focus:outline-none"
              >
                <option value="all">All Tables</option>
                {tables.map(table => (
                  <option key={table.id} value={table.id}>Table {table.table_number}</option>
                ))}
              </select>
            </div>

            {/* Waiter Filter */}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Filter by Waiter</label>
              <select
                value={selectedWaiter}
                onChange={(e) => { playClickSound(); setSelectedWaiter(e.target.value) }}
                className="w-full px-4 py-2 border-2 border-gray-200 rounded-lg focus:border-[#5D3A1A] focus:outline-none"
              >
                <option value="all">All Waiters</option>
                {[...new Map(orders.map(order => [order.waiter_id || getWaiterName(order), getWaiterName(order)])).entries()].map(([id, name]) => (
                  <option key={id} value={id}>{name}</option>
                ))}
              </select>
            </div>

            {/* Payment Method Filter */}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Payment Method</label>
              <select
                value={paymentMethod}
                onChange={(e) => { playClickSound(); setPaymentMethod(e.target.value as any) }}
                className="w-full px-4 py-2 border-2 border-gray-200 rounded-lg focus:border-[#5D3A1A] focus:outline-none"
              >
                <option value="all">All Methods</option>
                <option value="cash">Cash</option>
                <option value="upi">UPI</option>
                <option value="card">Card</option>
              </select>
            </div>

            {/* Food Type Filter */}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Food Type</label>
              <select
                value={foodTypeFilter}
                onChange={(e) => { playClickSound(); setFoodTypeFilter(e.target.value as any) }}
                className="w-full px-4 py-2 border-2 border-gray-200 rounded-lg focus:border-[#5D3A1A] focus:outline-none"
              >
                <option value="all">All Types</option>
                <option value="veg">Veg</option>
                <option value="nonveg">Non-Veg</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl shadow-lg p-6 hover:shadow-xl transition-all">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-gray-600 text-sm font-semibold">Total Revenue</p>
              <p className="text-2xl font-bold text-[#5D3A1A]">₹{reportData.totalRevenue.toFixed(2)}</p>
            </div>
            <div className="bg-green-100 p-3 rounded-xl">
              <DollarSign className="w-6 h-6 text-green-600" />
            </div>
          </div>
        </div>

        <div className="bg-white rounded-xl shadow-lg p-6 hover:shadow-xl transition-all">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-gray-600 text-sm font-semibold">Total Orders</p>
              <p className="text-2xl font-bold text-[#5D3A1A]">{reportData.totalOrders}</p>
            </div>
            <div className="bg-blue-100 p-3 rounded-xl">
              <FileText className="w-6 h-6 text-blue-600" />
            </div>
          </div>
        </div>

        <div className="bg-white rounded-xl shadow-lg p-6 hover:shadow-xl transition-all">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-gray-600 text-sm font-semibold">Completed</p>
              <p className="text-2xl font-bold text-[#5D3A1A]">{reportData.completedOrders}</p>
            </div>
            <div className="bg-green-100 p-3 rounded-xl">
              <CheckCircle className="w-6 h-6 text-green-600" />
            </div>
          </div>
        </div>

        <div className="bg-white rounded-xl shadow-lg p-6 hover:shadow-xl transition-all">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-gray-600 text-sm font-semibold">Avg Order Value</p>
              <p className="text-2xl font-bold text-[#5D3A1A]">₹{reportData.avgOrderValue.toFixed(2)}</p>
            </div>
            <div className="bg-purple-100 p-3 rounded-xl">
              <TrendingUp className="w-6 h-6 text-purple-600" />
            </div>
          </div>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Hourly Sales Chart */}
        <div className="bg-white rounded-xl shadow-lg p-6">
          <h3 className="text-lg font-bold text-gray-900 mb-4">Hourly Sales</h3>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={reportData.hourlySales}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="hour" />
              <YAxis />
              <Tooltip />
              <Bar dataKey="sales" fill="#5D3A1A" />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Order Status Distribution */}
        <div className="bg-white rounded-xl shadow-lg p-6">
          <h3 className="text-lg font-bold text-gray-900 mb-4">Order Status</h3>
          <ResponsiveContainer width="100%" height={300}>
            <PieChart>
              <Pie
                data={reportData.statusDistribution}
                cx="50%"
                cy="50%"
                outerRadius={80}
                label
              >
                {reportData.statusDistribution.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={entry.color} />
                ))}
              </Pie>
              <Tooltip />
            </PieChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Top Dishes */}
      <div className="bg-white rounded-xl shadow-lg p-6">
        <h3 className="text-lg font-bold text-gray-900 mb-4">Top Selling Dishes</h3>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="bg-[#F5F5DC]">
                <th className="px-6 py-3 text-left text-xs font-bold text-gray-700 uppercase">Dish Name</th>
                <th className="px-6 py-3 text-left text-xs font-bold text-gray-700 uppercase">Orders</th>
                <th className="px-6 py-3 text-left text-xs font-bold text-gray-700 uppercase">Revenue</th>
              </tr>
            </thead>
            <tbody>
              {reportData.topDishes.map((dish: any, index: number) => (
                <tr key={index} className="border-b border-gray-200">
                  <td className="px-6 py-3 font-semibold text-gray-900">{dish.name}</td>
                  <td className="px-6 py-3 text-gray-600">{dish.orders}</td>
                  <td className="px-6 py-3 font-bold text-[#5D3A1A]">₹{dish.revenue.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Export Modal */}
      {showExportModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-white rounded-2xl shadow-2xl p-8 w-full max-w-md mx-4">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-2xl font-bold text-[#5D3A1A]">Export Report</h2>
              <button
                onClick={() => { playClickSound(); setShowExportModal(false) }}
                className="text-gray-500 hover:text-gray-700"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">Export Format</label>
                <div className="grid grid-cols-3 gap-3">
                  <button
                    onClick={() => { playClickSound(); setExportFormat('pdf') }}
                    className={`p-4 rounded-xl border-2 transition-all ${
                      exportFormat === 'pdf'
                        ? 'border-[#5D3A1A] bg-[#5D3A1A] text-white'
                        : 'border-gray-200 hover:border-[#5D3A1A]'
                    }`}
                  >
                    <FileText className="w-6 h-6 mx-auto mb-2" />
                    <span className="text-sm font-semibold">PDF</span>
                  </button>
                  <button
                    onClick={() => { playClickSound(); setExportFormat('csv') }}
                    className={`p-4 rounded-xl border-2 transition-all ${
                      exportFormat === 'csv'
                        ? 'border-[#5D3A1A] bg-[#5D3A1A] text-white'
                        : 'border-gray-200 hover:border-[#5D3A1A]'
                    }`}
                  >
                    <FileSpreadsheet className="w-6 h-6 mx-auto mb-2" />
                    <span className="text-sm font-semibold">CSV</span>
                  </button>
                  <button
                    onClick={() => { playClickSound(); setExportFormat('excel') }}
                    className={`p-4 rounded-xl border-2 transition-all ${
                      exportFormat === 'excel'
                        ? 'border-[#5D3A1A] bg-[#5D3A1A] text-white'
                        : 'border-gray-200 hover:border-[#5D3A1A]'
                    }`}
                  >
                    <FileDown className="w-6 h-6 mx-auto mb-2" />
                    <span className="text-sm font-semibold">Excel</span>
                  </button>
                </div>
              </div>

              <button
                onClick={() => {
                  if (exportFormat === 'pdf') exportPDF()
                  else if (exportFormat === 'csv') exportCSV()
                  else if (exportFormat === 'excel') exportExcel()
                }}
                className="w-full bg-[#5D3A1A] text-white px-6 py-3 rounded-xl font-semibold hover:bg-[#8B4513] transition-all duration-300"
              >
                Download Report
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
