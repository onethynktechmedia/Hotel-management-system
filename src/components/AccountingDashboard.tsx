'use client'

import { ChangeEvent, useMemo, useState } from 'react'
import {
  Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis
} from 'recharts'
import {
  Download, FileSpreadsheet, FileText, Pencil, Plus, Search, Trash2, X
} from 'lucide-react'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import * as XLSX from 'xlsx'
import { Order, Payment } from '@/types'

type AccountingTab = 'overview' | 'gst' | 'payments' | 'expenses' | 'reconciliation' | 'profit-loss'
type DatePreset = 'today' | 'yesterday' | 'week' | 'month' | 'last-month' | 'quarter' | 'year' | 'custom'
type AccountingOrder = Order & {
  gst_rate?: number | null
  taxable_amount?: number | null
  cgst_amount?: number | null
  sgst_amount?: number | null
  igst_amount?: number | null
}
type AccountingPayment = Payment & {
  provider?: string | null
  reference_id?: string | null
  transaction_id?: string | null
}
type Transaction = {
  id: string
  date: string
  type: 'income' | 'expense'
  category: string
  amount: number
  description?: string | null
  payment_method?: string | null
  reference?: string | null
  attachment_data?: string | null
  status?: string | null
}

type Props = {
  orders: AccountingOrder[]
  payments: AccountingPayment[]
  transactions: Transaction[]
  settings: { hotel_name?: string; gstin?: string; gst_rate?: string | number }
  onTransactionsChange: (transactions: Transaction[]) => void
  onPaymentsChange: (payments: AccountingPayment[]) => void
}

const expenseCategories = [
  'Raw Materials and Groceries', 'Staff Salaries', 'Electricity', 'Water', 'Gas',
  'Rent', 'Maintenance', 'Marketing', 'Delivery Expenses', 'Other'
]
const money = (value: number) => `₹${(Number(value) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const dayKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
const validDate = (value?: string | null) => {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}
const withinRange = (value: string | null | undefined, start: Date, end: Date) => {
  const date = validDate(value)
  return !!date && date >= start && date <= end
}
const isPaid = (order: AccountingOrder) => ['paid', 'completed'].includes(String(order.status).toLowerCase())
const isCancelled = (order: AccountingOrder) => String(order.status).toLowerCase() === 'cancelled'
const isSuccessfulPayment = (payment: AccountingPayment) => String(payment.status).toLowerCase() === 'completed'
const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100

const getRange = (preset: DatePreset, startInput: string, endInput: string) => {
  const now = new Date()
  let start: Date
  let end: Date
  if (preset === 'custom') {
    start = startInput ? new Date(`${startInput}T00:00:00`) : new Date(0)
    end = endInput ? new Date(`${endInput}T23:59:59.999`) : new Date()
  } else if (preset === 'yesterday') {
    start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
    end = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 23, 59, 59, 999)
  } else if (preset === 'week') {
    start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7))
    end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999)
  } else if (preset === 'month') {
    start = new Date(now.getFullYear(), now.getMonth(), 1)
    end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999)
  } else if (preset === 'last-month') {
    start = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999)
  } else if (preset === 'quarter') {
    start = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1)
    end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999)
  } else if (preset === 'year') {
    start = new Date(now.getFullYear(), 0, 1)
    end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999)
  } else {
    start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999)
  }
  return { start, end }
}

export default function AccountingDashboard({
  orders, payments, transactions, settings, onTransactionsChange, onPaymentsChange
}: Props) {
  const [tab, setTab] = useState<AccountingTab>('overview')
  const [preset, setPreset] = useState<DatePreset>('month')
  const [startDate, setStartDate] = useState(dayKey(new Date()))
  const [endDate, setEndDate] = useState(dayKey(new Date()))
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [statusMessage, setStatusMessage] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Transaction | null>(null)
  const [form, setForm] = useState({
    date: dayKey(new Date()), type: 'expense' as 'income' | 'expense', category: '',
    amount: '', description: '', payment_method: '', reference: '', attachment_data: ''
  })
  const [paymentFormOpen, setPaymentFormOpen] = useState(false)
  const [paymentForm, setPaymentForm] = useState({
    order_id: '', amount: '', payment_method: 'upi', provider: '', reference_id: '',
    transaction_id: '', status: 'completed'
  })
  const [saving, setSaving] = useState(false)
  const [transactionStatus, setTransactionStatus] = useState('all')
  const [transactionPage, setTransactionPage] = useState(1)
  const [paymentStatus, setPaymentStatus] = useState('all')
  const [paymentPage, setPaymentPage] = useState(1)

  const range = useMemo(() => getRange(preset, startDate, endDate), [preset, startDate, endDate])
  const paidOrders = useMemo(() => orders.filter(order => isPaid(order) && !isCancelled(order) && withinRange(order.created_at, range.start, range.end)), [orders, range])
  const selectedTransactions = useMemo(() => transactions.filter(item => withinRange(item.date, range.start, range.end)), [transactions, range])
  const selectedPayments = useMemo(() => payments.filter(item => withinRange(item.created_at, range.start, range.end)), [payments, range])
  const selectedExpenses = selectedTransactions.filter(item => item.type === 'expense' && item.status !== 'void')
  const selectedOtherIncome = selectedTransactions.filter(item => item.type === 'income' && !['sales', 'pos sales', 'restaurant sales'].includes(item.category.trim().toLowerCase()) && item.status !== 'void')
  const recordedGstOrders = paidOrders.filter(order => order.taxable_amount !== null && order.taxable_amount !== undefined)
  const salesTaxable = recordedGstOrders.reduce((total, order) => total + (Number(order.taxable_amount) || 0), 0)
  const gstTotal = recordedGstOrders.reduce((total, order) => total + (Number(order.cgst_amount) || 0) + (Number(order.sgst_amount) || 0) + (Number(order.igst_amount) || 0), 0)
  const expenses = selectedExpenses.reduce((total, item) => total + (Number(item.amount) || 0), 0)
  const otherIncome = selectedOtherIncome.reduce((total, item) => total + (Number(item.amount) || 0), 0)
  const refunds = selectedPayments.filter(item => String(item.status).toLowerCase() === 'refunded').reduce((total, item) => total + (Number(item.amount) || 0), 0)
  const directCosts = selectedExpenses.filter(item => /raw material|grocer/i.test(item.category)).reduce((total, item) => total + (Number(item.amount) || 0), 0)
  const operatingExpenses = expenses - directCosts
  const grossProfit = salesTaxable - directCosts
  const netProfit = grossProfit + otherIncome - operatingExpenses
  const paymentsByOrder = useMemo(() => {
    const totals = new Map<string, number>()
    payments.forEach(item => {
      const current = totals.get(item.order_id) || 0
      const amount = Number(item.amount) || 0
      const status = String(item.status).toLowerCase()
      if (status === 'completed') totals.set(item.order_id, current + amount)
      else if (status === 'refunded') totals.set(item.order_id, current - amount)
    })
    totals.forEach((amount, orderId) => totals.set(orderId, Math.max(0, round2(amount))))
    return totals
  }, [payments])
  const methodTotals = useMemo(() => {
    const totals = new Map<string, { amount: number; count: number }>()
    selectedPayments.filter(isSuccessfulPayment).forEach(item => {
      const method = String(item.payment_method || 'other').toLowerCase()
      const entry = totals.get(method) || { amount: 0, count: 0 }
      entry.amount += Number(item.amount) || 0
      entry.count += 1
      totals.set(method, entry)
    })
    return [...totals.entries()].map(([method, value]) => ({ method, ...value }))
  }, [selectedPayments])

  const reconciliations = useMemo(() => paidOrders.map(order => {
    const paid = paymentsByOrder.get(order.id) || 0
    const difference = round2((Number(order.total_amount) || 0) - paid)
    return { order, paid, difference, status: payments.some(p => p.order_id === order.id) ? (Math.abs(difference) < 0.01 ? 'Matched' : paid > 0 ? 'Partial' : 'Unmatched') : 'Missing payment record' }
  }), [paidOrders, payments, paymentsByOrder])

  const gstRates = (() => {
    const breakdown = new Map<number, { invoices: number; taxable: number; cgst: number; sgst: number; igst: number }>()
    recordedGstOrders.forEach(order => {
      const rate = Number(order.gst_rate) || 0
      const row = breakdown.get(rate) || { invoices: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0 }
      row.invoices++
      row.taxable += Number(order.taxable_amount) || 0
      row.cgst += Number(order.cgst_amount) || 0
      row.sgst += Number(order.sgst_amount) || 0
      row.igst += Number(order.igst_amount) || 0
      breakdown.set(rate, row)
    })
    return [...breakdown.entries()].sort((a, b) => a[0] - b[0]).map(([rate, row]) => ({ rate: `${rate}%`, ...row, gst: row.cgst + row.sgst + row.igst }))
  })()

  const chartData = (() => {
    const result = new Map<string, { period: string; sales: number; expenses: number }>()
    paidOrders.forEach(order => {
      if (order.taxable_amount === null || order.taxable_amount === undefined) return
      const date = validDate(order.created_at)
      if (!date) return
      const key = dayKey(date)
      const row = result.get(key) || { period: key.slice(5), sales: 0, expenses: 0 }
      row.sales += Number(order.taxable_amount) || 0
      result.set(key, row)
    })
    selectedExpenses.forEach(item => {
      const date = validDate(item.date)
      if (!date) return
      const key = dayKey(date)
      const row = result.get(key) || { period: key.slice(5), sales: 0, expenses: 0 }
      row.expenses += Number(item.amount) || 0
      result.set(key, row)
    })
    return [...result.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-31).map(([, row]) => row)
  })()
  const topItems = (() => {
    const itemTotals = new Map<string, { name: string; quantity: number; sales: number }>()
    paidOrders.forEach(order => (order.order_items || []).forEach(item => {
      const name = item.dishes?.name || item.dish?.name || item.dish_id
      const row = itemTotals.get(name) || { name, quantity: 0, sales: 0 }
      const quantity = Number(item.quantity) || 0
      row.quantity += quantity
      row.sales += (Number(item.price ?? item.dishes?.price ?? item.dish?.price) || 0) * quantity
      itemTotals.set(name, row)
    }))
    return [...itemTotals.values()].sort((a, b) => b.quantity - a.quantity).slice(0, 5)
  })()

  const filteredTransactions = useMemo(() => selectedTransactions.filter(item => {
    const matchesStatus = transactionStatus === 'all' || item.type === transactionStatus
    const haystack = `${item.category} ${item.description || ''} ${item.reference || ''}`.toLowerCase()
    return matchesStatus && haystack.includes(search.toLowerCase())
  }), [selectedTransactions, transactionStatus, search])
  const filteredPayments = useMemo(() => selectedPayments.filter(item => {
    const matchesStatus = paymentStatus === 'all' || String(item.status).toLowerCase() === paymentStatus
    const haystack = `${item.payment_method} ${item.provider || ''} ${item.reference_id || ''} ${item.transaction_id || ''} ${item.order_id}`.toLowerCase()
    return matchesStatus && haystack.includes(search.toLowerCase())
  }), [selectedPayments, paymentStatus, search])
  const pageSize = 12
  const pagedTransactions = filteredTransactions.slice((transactionPage - 1) * pageSize, transactionPage * pageSize)
  const pagedPayments = filteredPayments.slice((paymentPage - 1) * pageSize, paymentPage * pageSize)
  const pagedReconciliations = reconciliations.filter(item => `${item.order.id} ${item.status}`.toLowerCase().includes(search.toLowerCase())).slice((page - 1) * pageSize, page * pageSize)

  const refreshTransactions = async () => {
    const response = await fetch('/api/transactions', { cache: 'no-store' })
    if (!response.ok) throw new Error('Could not reload accounting transactions')
    onTransactionsChange(await response.json())
  }
  const refreshPayments = async () => {
    const response = await fetch('/api/payments', { cache: 'no-store' })
    if (!response.ok) throw new Error('Could not reload payment records')
    onPaymentsChange(await response.json())
  }
  const reportRows = () => {
    if (tab === 'payments') return selectedPayments.map(payment => ({
      Date: payment.created_at, Order: payment.order_id, Method: payment.payment_method,
      Provider: payment.provider || '', 'Transaction ID': payment.transaction_id || '',
      'UPI Reference': payment.reference_id || '', Status: payment.status, Amount: Number(payment.amount) || 0
    }))
    if (tab === 'expenses') return selectedTransactions.map(item => ({
      Date: item.date, Type: item.type, Category: item.category, Description: item.description || '',
      'Payment Method': item.payment_method || '', Reference: item.reference || '', Amount: Number(item.amount) || 0
    }))
    if (tab === 'reconciliation') return reconciliations.map(item => ({
      Invoice: item.order.id, Date: item.order.created_at, Billed: Number(item.order.total_amount) || 0,
      Received: item.paid, Difference: item.difference, Status: item.status
    }))
    if (tab === 'gst') return recordedGstOrders.map(order => ({
      Invoice: order.id, Date: order.created_at, 'Taxable Amount': Number(order.taxable_amount) || 0,
      'GST Rate': Number(order.gst_rate) || 0, CGST: Number(order.cgst_amount) || 0,
      SGST: Number(order.sgst_amount) || 0, IGST: Number(order.igst_amount) || 0
    }))
    return [
      { Particular: 'Sales (taxable)', Amount: salesTaxable },
      { Particular: 'GST collected (not income)', Amount: gstTotal },
      { Particular: 'Other income', Amount: otherIncome },
      { Particular: 'Direct costs', Amount: directCosts },
      { Particular: 'Operating expenses', Amount: operatingExpenses },
      { Particular: 'Gross profit', Amount: grossProfit },
      { Particular: 'Net profit / loss', Amount: netProfit }
    ]
  }
  const exportReport = (format: 'csv' | 'xlsx' | 'pdf') => {
    const rows = reportRows()
    const title = `${settings.hotel_name || 'Dhole Patil Khanawal'} - ${tab.replace('-', ' ')}`
    const dateRange = `${dayKey(range.start)} to ${dayKey(range.end)}`
    if (format === 'csv') {
      const worksheet = XLSX.utils.json_to_sheet(rows)
      const csv = XLSX.utils.sheet_to_csv(worksheet)
      const generatedAt = new Date().toLocaleString()
      const url = URL.createObjectURL(new Blob([`"${title}"\n"Date range: ${dateRange}"\n"Generated: ${generatedAt}"\n${csv}`], { type: 'text/csv;charset=utf-8' }))
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `accounting-${tab}-${dayKey(range.start)}.csv`
      anchor.click()
      URL.revokeObjectURL(url)
    } else if (format === 'xlsx') {
      const worksheet = XLSX.utils.aoa_to_sheet([])
      XLSX.utils.sheet_add_aoa(worksheet, [[title], [`Date range: ${dateRange}`], [`Generated: ${new Date().toLocaleString()}`], []], { origin: 'A1' })
      XLSX.utils.sheet_add_json(worksheet, rows, { origin: 'A5', skipHeader: false })
      worksheet['!ref'] = XLSX.utils.encode_range({
        s: { r: 0, c: 0 },
        e: { r: rows.length + 4, c: Math.max(0, Object.keys(rows[0] || {}).length - 1) }
      })
      const workbook = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(workbook, worksheet, tab.slice(0, 31))
      XLSX.writeFile(workbook, `accounting-${tab}-${dayKey(range.start)}.xlsx`)
    } else {
      const document = new jsPDF()
      document.setFontSize(15)
      document.text(title, 14, 18)
      document.setFontSize(10)
      document.text(`Date range: ${dateRange} | Generated: ${new Date().toLocaleString()}`, 14, 25)
      autoTable(document, {
        startY: 32,
        head: [Object.keys(rows[0] || { Message: 'No records for this period' })],
        body: rows.length ? rows.map(row => Object.values(row).map(value => value ?? '')) : [['No records for this period']]
      })
      document.save(`accounting-${tab}-${dayKey(range.start)}.pdf`)
    }
  }

  const openNewTransaction = (type: 'income' | 'expense' = 'expense') => {
    setEditing(null)
    setForm({ date: dayKey(new Date()), type, category: '', amount: '', description: '', payment_method: '', reference: '', attachment_data: '' })
    setFormOpen(true)
    setStatusMessage('')
  }
  const openEditTransaction = (item: Transaction) => {
    setEditing(item)
    setForm({
      date: item.date?.slice(0, 10) || '', type: item.type, category: item.category || '',
      amount: String(item.amount ?? ''), description: item.description || '',
      payment_method: item.payment_method || '', reference: item.reference || '',
      attachment_data: item.attachment_data || ''
    })
    setFormOpen(true)
    setStatusMessage('')
  }
  const handleReceipt = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    if (!['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setStatusMessage('Receipt must be a PDF, JPG, PNG, or WebP file.')
      event.target.value = ''
      return
    }
    if (file.size > 1024 * 1024) {
      setStatusMessage('Receipt files must be 1 MB or smaller.')
      event.target.value = ''
      return
    }
    const reader = new FileReader()
    reader.onload = () => setForm(previous => ({ ...previous, attachment_data: String(reader.result || '') }))
    reader.onerror = () => setStatusMessage('Could not read the selected receipt.')
    reader.readAsDataURL(file)
  }
  const saveTransaction = async () => {
    const amount = Number(form.amount)
    if (!form.date || !form.category.trim() || !Number.isFinite(amount) || amount <= 0) {
      setStatusMessage('Enter a date, category, and amount greater than zero.')
      return
    }
    setSaving(true)
    setStatusMessage('')
    try {
      const response = await fetch(editing ? `/api/transactions/${editing.id}` : '/api/transactions', {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, amount, category: form.category.trim() })
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not save transaction')
      await refreshTransactions()
      setFormOpen(false)
      setStatusMessage('Transaction saved.')
    } catch (error) {
      console.error('Accounting transaction save failed:', error)
      setStatusMessage(error instanceof Error ? error.message : 'Could not save transaction.')
    } finally {
      setSaving(false)
    }
  }
  const deleteTransaction = async (id: string) => {
    if (!window.confirm('Delete this accounting transaction?')) return
    try {
      const response = await fetch(`/api/transactions/${id}`, { method: 'DELETE' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not delete transaction')
      await refreshTransactions()
      setStatusMessage('Transaction deleted.')
    } catch (error) {
      console.error('Accounting transaction delete failed:', error)
      setStatusMessage(error instanceof Error ? error.message : 'Could not delete transaction.')
    }
  }
  const savePayment = async () => {
    const amount = Number(paymentForm.amount)
    if (!paymentForm.order_id || !Number.isFinite(amount) || amount <= 0) {
      setStatusMessage('Select an invoice and enter a payment amount greater than zero.')
      return
    }
    setSaving(true)
    try {
      const response = await fetch('/api/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...paymentForm, amount })
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not record payment')
      await refreshPayments()
      setPaymentFormOpen(false)
      setStatusMessage('Payment record saved.')
    } catch (error) {
      console.error('Accounting payment save failed:', error)
      setStatusMessage(error instanceof Error ? error.message : 'Could not save payment.')
    } finally {
      setSaving(false)
    }
  }
  const updatePaymentStatus = async (payment: AccountingPayment, status: string) => {
    try {
      const response = await fetch(`/api/payments/${payment.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status })
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not update payment status')
      await refreshPayments()
      setStatusMessage(`Payment marked ${status}.`)
    } catch (error) {
      console.error('Payment status update failed:', error)
      setStatusMessage(error instanceof Error ? error.message : 'Could not update payment status.')
    }
  }

  const tabs: { id: AccountingTab; label: string }[] = [
    { id: 'overview', label: 'Overview' }, { id: 'gst', label: 'GST Reports' },
    { id: 'payments', label: 'Payments' }, { id: 'expenses', label: 'Income & Expenses' },
    { id: 'reconciliation', label: 'Reconciliation' }, { id: 'profit-loss', label: 'Profit & Loss' }
  ]
  const presetOptions: { id: DatePreset; label: string }[] = [
    { id: 'today', label: 'Today' }, { id: 'yesterday', label: 'Yesterday' },
    { id: 'week', label: 'This week' }, { id: 'month', label: 'This month' },
    { id: 'last-month', label: 'Last month' }, { id: 'quarter', label: 'This quarter' },
    { id: 'year', label: 'This year' }, { id: 'custom', label: 'Custom' }
  ];

  return (
    <div className="animate-fade-in space-y-6">
      <header className="flex flex-col gap-4 pt-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-3xl font-bold text-[#6B3E26]">Accounting</h1>
          <p className="mt-2 text-gray-600">Sales, GST, payments, expenses and reconciliation from recorded transactions.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => exportReport('pdf')} className="inline-flex items-center gap-2 rounded-lg border border-[#6B3E26] px-3 py-2 text-sm font-semibold text-[#6B3E26] hover:bg-[#F5F5DC]"><FileText size={16}/> PDF</button>
          <button onClick={() => exportReport('xlsx')} className="inline-flex items-center gap-2 rounded-lg border border-[#6B3E26] px-3 py-2 text-sm font-semibold text-[#6B3E26] hover:bg-[#F5F5DC]"><FileSpreadsheet size={16}/> Excel</button>
          <button onClick={() => exportReport('csv')} className="inline-flex items-center gap-2 rounded-lg bg-[#6B3E26] px-3 py-2 text-sm font-semibold text-white hover:bg-[#9A572D]"><Download size={16}/> CSV</button>
        </div>
      </header>

      <section className="rounded-2xl border border-[#eadfc5] bg-white p-4 shadow-sm">
        <div className="flex flex-wrap gap-2">
          {presetOptions.map(option => <button key={option.id} onClick={() => { setPreset(option.id); setPage(1); setPaymentPage(1); setTransactionPage(1) }} className={`rounded-full px-4 py-2 text-sm font-medium ${preset === option.id ? 'bg-[#6B3E26] text-white' : 'bg-[#F5F5DC] text-[#6B3E26] hover:bg-[#eadfc5]'}`}>{option.label}</button>)}
          <label className="ml-auto flex min-w-56 flex-1 items-center gap-2 rounded-lg border border-gray-200 px-3 text-sm text-gray-600 sm:flex-none">
            <Search size={16}/>
            <input value={search} onChange={event => { setSearch(event.target.value); setPage(1); setPaymentPage(1); setTransactionPage(1) }} placeholder="Search reports" className="w-full py-2 outline-none"/>
          </label>
        </div>
        {preset === 'custom' && <div className="mt-3 flex flex-wrap items-center gap-3 text-sm"><label>From <input type="date" value={startDate} onChange={event => setStartDate(event.target.value)} className="ml-2 rounded border p-2"/></label><label>To <input type="date" value={endDate} onChange={event => setEndDate(event.target.value)} className="ml-2 rounded border p-2"/></label></div>}
        <p className="mt-3 text-xs text-gray-500">Period: {dayKey(range.start)} – {dayKey(range.end)} · {settings.hotel_name || 'Dhole Patil Khanawal'}</p>
      </section>

      <nav className="flex gap-2 overflow-x-auto rounded-2xl bg-[#F5F5DC] p-2">
        {tabs.map(item => <button key={item.id} onClick={() => { setTab(item.id); setPage(1) }} className={`whitespace-nowrap rounded-xl px-4 py-2 text-sm font-semibold ${tab === item.id ? 'bg-[#6B3E26] text-white shadow' : 'text-[#6B3E26] hover:bg-white'}`}>{item.label}</button>)}
      </nav>

      {statusMessage && <div role="status" className="flex items-center justify-between rounded-lg border border-[#d8c6a0] bg-[#fff9e9] px-4 py-3 text-sm text-[#6B3E26]">{statusMessage}<button onClick={() => setStatusMessage('')} aria-label="Dismiss message"><X size={16}/></button></div>}

      {tab === 'overview' && <>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <SummaryCard title="Total Income" value={money(salesTaxable + otherIncome)} note="Taxable sales + recorded other income; GST excluded"/>
          <SummaryCard title="Total Expenses" value={money(expenses)} note="Recorded expense transactions"/>
          <SummaryCard title="Net Profit / Loss" value={money(netProfit)} note="Excludes GST collected from revenue"/>
          <SummaryCard title="GST Collected" value={money(gstTotal)} note={`${recordedGstOrders.length} invoices with saved tax snapshots`}/>
          <SummaryCard title="UPI Received" value={money(methodTotals.filter(row => row.method === 'upi').reduce((sum, row) => sum + row.amount, 0))} note="Successful payment records"/>
          <SummaryCard title="Cash Received" value={money(methodTotals.filter(row => row.method === 'cash').reduce((sum, row) => sum + row.amount, 0))} note="Successful payment records"/>
          <SummaryCard title="Card Received" value={money(methodTotals.filter(row => row.method === 'card').reduce((sum, row) => sum + row.amount, 0))} note="Successful payment records"/>
          <SummaryCard title="Pending Payments" value={money(selectedPayments.filter(row => row.status === 'pending').reduce((sum, row) => sum + (Number(row.amount) || 0), 0))} note={`${selectedPayments.filter(row => row.status === 'pending').length} pending records`}/>
          <SummaryCard title="Refunds" value={money(refunds)} note="Recorded refunded payment amounts"/>
        </div>
        {recordedGstOrders.length < paidOrders.length && <p className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">GST is reported only for invoices with a saved tax snapshot. {paidOrders.length - recordedGstOrders.length} paid invoice(s) do not have recorded tax data yet; no historic tax has been guessed. Apply the accounting database migration before recording future bills.</p>}
        <div className="grid gap-6 xl:grid-cols-[2fr_1fr]">
          <section className="rounded-2xl bg-white p-5 shadow-sm">
            <h2 className="mb-4 text-lg font-bold text-[#6B3E26]">Sales and Expenses</h2>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%"><BarChart data={chartData}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="period"/><YAxis/><Tooltip formatter={(value) => money(Number(value))}/><Bar dataKey="sales" name="Taxable sales" fill="#6B3E26"/><Bar dataKey="expenses" name="Expenses" fill="#C97B7B"/></BarChart></ResponsiveContainer>
            </div>
          </section>
          <section className="rounded-2xl bg-white p-5 shadow-sm">
            <h2 className="mb-4 text-lg font-bold text-[#6B3E26]">Payment Methods</h2>
            <div className="space-y-3">{methodTotals.length ? methodTotals.map(row => <div key={row.method} className="flex justify-between border-b border-gray-100 pb-3 text-sm"><span className="capitalize">{row.method} <span className="text-gray-500">({row.count})</span></span><strong>{money(row.amount)}</strong></div>) : <p className="text-sm text-gray-500">No successful payments recorded for this period.</p>}</div>
          </section>
        </div>
        <section className="rounded-2xl bg-white p-5 shadow-sm">
          <h2 className="mb-4 text-lg font-bold text-[#6B3E26]">Top-selling Items</h2>
          <ReportTable headers={['Item', 'Quantity', 'Recorded item sales']} rows={topItems.map(item => [item.name, item.quantity, money(item.sales)])} empty="No paid order item details are available for this period."/>
        </section>
      </>}

      {tab === 'gst' && <div className="space-y-5">
        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <SummaryCard title="Taxable Amount" value={money(salesTaxable)} note="Only invoices with saved tax snapshots"/>
          <SummaryCard title="Total GST" value={money(gstTotal)} note={`Configured default rate ${settings.gst_rate || 'not set'}%`}/>
          <SummaryCard title="CGST + SGST" value={money(recordedGstOrders.reduce((sum, order) => sum + (Number(order.cgst_amount) || 0) + (Number(order.sgst_amount) || 0), 0))} note="Intra-state tax recorded on invoices"/>
          <SummaryCard title="IGST" value={money(recordedGstOrders.reduce((sum, order) => sum + (Number(order.igst_amount) || 0), 0))} note="Inter-state tax recorded on invoices"/>
          <SummaryCard title="GSTR-1 Summary" value={money(salesTaxable + gstTotal)} note="Recorded outward supplies for the selected period"/>
          <SummaryCard title="GSTR-3B Summary" value={money(gstTotal)} note="Recorded output tax liability; verify before filing"/>
        </section>
        <section className="rounded-2xl bg-white p-5 shadow-sm">
          <h2 className="mb-4 text-lg font-bold text-[#6B3E26]">GST Rate Breakdown</h2>
          <ReportTable headers={['Rate', 'Invoices', 'Taxable amount', 'CGST', 'SGST', 'IGST', 'Total GST']} rows={gstRates.map(row => [row.rate, row.invoices, money(row.taxable), money(row.cgst), money(row.sgst), money(row.igst), money(row.gst)])} empty="No invoice GST snapshots are recorded for this period."/>
          <p className="mt-3 text-xs text-gray-500">GSTR-1 and GSTR-3B summaries are based only on tax snapshots saved with invoices; verify them against books before filing. HSN/SAC and place-of-supply details are not part of legacy invoice records. Select month, quarter, year, or custom dates above to review filing periods.</p>
        </section>
        <section className="rounded-2xl bg-white p-5 shadow-sm">
          <h2 className="mb-4 text-lg font-bold text-[#6B3E26]">Invoice-wise GST</h2>
          <ReportTable
            headers={['Invoice', 'Date', 'Taxable amount', 'Rate', 'CGST', 'SGST', 'IGST', 'GST']}
            rows={recordedGstOrders.map(order => [
              order.id,
              validDate(order.created_at)?.toLocaleDateString('en-IN') || '—',
              money(Number(order.taxable_amount) || 0),
              `${Number(order.gst_rate) || 0}%`,
              money(Number(order.cgst_amount) || 0),
              money(Number(order.sgst_amount) || 0),
              money(Number(order.igst_amount) || 0),
              money((Number(order.cgst_amount) || 0) + (Number(order.sgst_amount) || 0) + (Number(order.igst_amount) || 0))
            ])}
            empty="No GST-bearing invoices in this date range."
          />
        </section>
      </div>}

      {tab === 'payments' && <section className="rounded-2xl bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-lg font-bold text-[#6B3E26]">Payment Records</h2><p className="text-sm text-gray-500">Provider, reference, transaction ID, amount and recorded status.</p></div>
          <div className="flex gap-2"><select value={paymentStatus} onChange={event => { setPaymentStatus(event.target.value); setPaymentPage(1) }} className="rounded-lg border p-2 text-sm"><option value="all">All statuses</option>{['completed', 'pending', 'failed', 'refunded'].map(value => <option key={value} value={value}>{value}</option>)}</select><button onClick={() => { setPaymentForm({ order_id: '', amount: '', payment_method: 'upi', provider: '', reference_id: '', transaction_id: '', status: 'completed' }); setPaymentFormOpen(true) }} className="inline-flex items-center gap-2 rounded-lg bg-[#6B3E26] px-3 py-2 text-sm font-semibold text-white"><Plus size={16}/> Record payment</button></div>
        </div>
        <ReportTable headers={['Date', 'Invoice', 'Method / Provider', 'Transaction ID', 'UPI reference', 'Status', 'Amount', 'Update']} rows={pagedPayments.map(payment => [validDate(payment.created_at)?.toLocaleString('en-IN') || '—', payment.order_id, `${payment.payment_method}${payment.provider ? ` / ${payment.provider}` : ''}`, payment.transaction_id || '—', payment.reference_id || '—', payment.reference_id && selectedPayments.filter(item => item.reference_id === payment.reference_id).length > 1 ? `${payment.status} · possible duplicate reference` : payment.status, money(Number(payment.amount) || 0), <select key={payment.id} value={payment.status} onChange={event => updatePaymentStatus(payment, event.target.value)} className="rounded border p-1 text-xs"><option value="pending">Pending</option><option value="completed">Completed</option><option value="failed">Failed</option><option value="refunded">Refunded</option></select>])} empty="No payment records for the selected period."/>
        <Pager page={paymentPage} total={filteredPayments.length} pageSize={pageSize} onPage={setPaymentPage}/>
      </section>}

      {tab === 'expenses' && <section className="rounded-2xl bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-lg font-bold text-[#6B3E26]">Income & Expense Register</h2><p className="text-sm text-gray-500">Create, search, update, and attach expense receipts.</p></div>
          <div className="flex gap-2"><select value={transactionStatus} onChange={event => { setTransactionStatus(event.target.value); setTransactionPage(1) }} className="rounded-lg border p-2 text-sm"><option value="all">All transactions</option><option value="income">Income</option><option value="expense">Expenses</option></select><button onClick={() => openNewTransaction('expense')} className="inline-flex items-center gap-2 rounded-lg bg-[#6B3E26] px-3 py-2 text-sm font-semibold text-white"><Plus size={16}/> Add transaction</button></div>
        </div>
        <ReportTable headers={['Date', 'Type', 'Category', 'Description', 'Method', 'Amount', 'Receipt', 'Actions']} rows={pagedTransactions.map(item => [item.date?.slice(0, 10) || '—', item.type, item.category, item.description || '—', item.payment_method || '—', money(Number(item.amount) || 0), item.attachment_data ? <a key={`${item.id}-receipt`} href={item.attachment_data} download={`receipt-${item.id}`} target="_blank" rel="noreferrer" className="text-[#6B3E26] underline">View / Download</a> : '—', <div key={`${item.id}-actions`} className="flex gap-2"><button onClick={() => openEditTransaction(item)} aria-label="Edit transaction" className="rounded bg-[#F5F5DC] p-2 text-[#6B3E26]"><Pencil size={15}/></button><button onClick={() => deleteTransaction(item.id)} aria-label="Delete transaction" className="rounded bg-red-50 p-2 text-red-700"><Trash2 size={15}/></button></div>])} empty="No income or expense transactions for this period."/>
        <Pager page={transactionPage} total={filteredTransactions.length} pageSize={pageSize} onPage={setTransactionPage}/>
      </section>}

      {tab === 'reconciliation' && <section className="rounded-2xl bg-white p-5 shadow-sm">
        <h2 className="mb-1 text-lg font-bold text-[#6B3E26]">Bill-to-Payment Reconciliation</h2>
        <p className="mb-4 text-sm text-gray-500">Compares paid invoice totals with successful payment entries. Missing legacy payment records remain visible as unmatched.</p>
        <ReportTable headers={['Invoice', 'Date', 'Bill total', 'Received', 'Difference', 'Status']} rows={pagedReconciliations.map(item => [item.order.id, validDate(item.order.created_at)?.toLocaleString('en-IN') || '—', money(Number(item.order.total_amount) || 0), money(item.paid), money(item.difference), item.difference < -0.01 ? 'Overpaid / possible duplicate' : item.status])} empty="No paid orders for the selected period."/>
        <Pager page={page} total={reconciliations.filter(item => `${item.order.id} ${item.status}`.toLowerCase().includes(search.toLowerCase())).length} pageSize={pageSize} onPage={setPage}/>
      </section>}

      {tab === 'profit-loss' && <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <SummaryCard title="Total Revenue (before GST)" value={money(salesTaxable)} note="Recorded taxable invoice amount"/>
          <SummaryCard title="Gross Profit" value={money(grossProfit)} note="Revenue minus recorded raw materials / groceries"/>
          <SummaryCard title="Total Expenses" value={money(expenses)} note="Direct and operating expenses"/>
          <SummaryCard title="Net Profit / Loss" value={money(netProfit)} note="GST collected excluded from income"/>
        </div>
        <section className="rounded-2xl bg-white p-5 shadow-sm">
          <h2 className="mb-4 text-lg font-bold text-[#6B3E26]">Profit & Loss Statement</h2>
          <ReportTable headers={['Particulars', 'Amount']} rows={[
            ['Sales revenue (excluding GST)', money(salesTaxable)],
            ['Less: Cost of goods sold (raw materials / groceries)', money(directCosts)],
            ['Gross profit', money(grossProfit)],
            ['Add: Other recorded income', money(otherIncome)],
            ['Less: Operating expenses', money(operatingExpenses)],
            ['Net profit / loss', money(netProfit)],
            ['GST collected (liability; excluded from revenue)', money(gstTotal)]
          ]}/>
          <p className="mt-3 text-xs text-gray-500">No inventory COGS or prior-period snapshots exist unless entered in the accounting register; this statement uses recorded transactions only.</p>
        </section>
      </div>}

      {formOpen && <Modal title={editing ? 'Edit accounting transaction' : 'Add income or expense'} onClose={() => setFormOpen(false)}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Date"><input type="date" value={form.date} onChange={event => setForm({ ...form, date: event.target.value })} className="accounting-input"/></Field>
          <Field label="Type"><select value={form.type} onChange={event => setForm({ ...form, type: event.target.value as 'income' | 'expense' })} className="accounting-input"><option value="income">Income</option><option value="expense">Expense</option></select></Field>
          <Field label="Category"><input list="expense-category-options" value={form.category} onChange={event => setForm({ ...form, category: event.target.value })} placeholder="Choose or enter a category" className="accounting-input"/><datalist id="expense-category-options">{expenseCategories.map(category => <option key={category} value={category}/>)}</datalist></Field>
          <Field label="Amount (₹)"><input type="number" min="0.01" step="0.01" value={form.amount} onChange={event => setForm({ ...form, amount: event.target.value })} className="accounting-input"/></Field>
          <Field label="Payment method"><select value={form.payment_method} onChange={event => setForm({ ...form, payment_method: event.target.value })} className="accounting-input"><option value="">Select</option><option>Cash</option><option>UPI</option><option>Card</option><option>Bank transfer</option><option>Other</option></select></Field>
          <Field label="Reference"><input value={form.reference} onChange={event => setForm({ ...form, reference: event.target.value })} className="accounting-input"/></Field>
          <div className="sm:col-span-2"><Field label="Description"><textarea rows={2} value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} className="accounting-input"/></Field></div>
          <Field label="Receipt attachment (PDF/image, max 1 MB)"><input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={handleReceipt} className="block w-full text-sm"/>{form.attachment_data && <a className="mt-1 inline-block text-sm text-[#6B3E26] underline" href={form.attachment_data} target="_blank" rel="noreferrer">Preview selected receipt</a>}</Field>
        </div>
        <div className="mt-5 flex justify-end gap-2"><button onClick={() => setFormOpen(false)} className="rounded-lg border px-4 py-2 text-sm">Cancel</button><button disabled={saving} onClick={saveTransaction} className="rounded-lg bg-[#6B3E26] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? 'Saving…' : editing ? 'Update' : 'Save transaction'}</button></div>
      </Modal>}

      {paymentFormOpen && <Modal title="Record a payment" onClose={() => setPaymentFormOpen(false)}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Invoice"><select value={paymentForm.order_id} onChange={event => { const order = paidOrders.find(item => item.id === event.target.value); setPaymentForm({ ...paymentForm, order_id: event.target.value, amount: order ? String(Math.max(0, (Number(order.total_amount) || 0) - (paymentsByOrder.get(order.id) || 0))) : '' }) }} className="accounting-input"><option value="">Select invoice</option>{paidOrders.map(order => <option key={order.id} value={order.id}>{order.id} · {money(Number(order.total_amount) || 0)}</option>)}</select></Field>
          <Field label="Amount (₹)"><input type="number" min="0.01" step="0.01" value={paymentForm.amount} onChange={event => setPaymentForm({ ...paymentForm, amount: event.target.value })} className="accounting-input"/></Field>
          <Field label="Method"><select value={paymentForm.payment_method} onChange={event => setPaymentForm({ ...paymentForm, payment_method: event.target.value })} className="accounting-input"><option value="upi">UPI</option><option value="cash">Cash</option><option value="card">Card</option></select></Field>
          <Field label="UPI provider"><select value={paymentForm.provider} onChange={event => setPaymentForm({ ...paymentForm, provider: event.target.value })} className="accounting-input"><option value="">Not specified</option>{['Google Pay', 'PhonePe', 'Paytm', 'Other UPI'].map(item => <option key={item}>{item}</option>)}</select></Field>
          <Field label="UPI reference ID"><input value={paymentForm.reference_id} onChange={event => setPaymentForm({ ...paymentForm, reference_id: event.target.value })} className="accounting-input"/></Field>
          <Field label="Transaction ID"><input value={paymentForm.transaction_id} onChange={event => setPaymentForm({ ...paymentForm, transaction_id: event.target.value })} className="accounting-input"/></Field>
          <Field label="Status"><select value={paymentForm.status} onChange={event => setPaymentForm({ ...paymentForm, status: event.target.value })} className="accounting-input">{['completed', 'pending', 'failed', 'refunded'].map(value => <option key={value}>{value}</option>)}</select></Field>
        </div>
        <div className="mt-5 flex justify-end gap-2"><button onClick={() => setPaymentFormOpen(false)} className="rounded-lg border px-4 py-2 text-sm">Cancel</button><button disabled={saving} onClick={savePayment} className="rounded-lg bg-[#6B3E26] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save payment'}</button></div>
      </Modal>}
    </div>
  )
}

function SummaryCard({ title, value, note }: { title: string; value: string; note: string }) {
  return <article className="rounded-2xl border border-[#eadfc5] bg-white p-5 shadow-sm"><p className="text-sm font-semibold text-gray-600">{title}</p><p className="mt-2 text-2xl font-bold text-[#6B3E26]">{value}</p><p className="mt-1 text-xs text-gray-500">{note}</p></article>
}

function ReportTable({ headers, rows, empty }: { headers: string[]; rows: React.ReactNode[][]; empty?: string }) {
  return <div className="overflow-x-auto rounded-xl border border-gray-100"><table className="w-full min-w-max text-left text-sm"><thead className="bg-[#F5F5DC] text-xs uppercase text-[#6B3E26]"><tr>{headers.map(header => <th key={header} className="px-4 py-3">{header}</th>)}</tr></thead><tbody className="divide-y divide-gray-100">{rows.length ? rows.map((row, index) => <tr key={index} className="hover:bg-amber-50/50">{row.map((cell, cellIndex) => <td key={cellIndex} className="px-4 py-3 text-gray-700">{cell}</td>)}</tr>) : <tr><td colSpan={headers.length} className="px-4 py-9 text-center text-gray-500">{empty || 'No records found.'}</td></tr>}</tbody></table></div>
}

function Pager({ page, total, pageSize, onPage }: { page: number; total: number; pageSize: number; onPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  return <div className="mt-4 flex items-center justify-between text-sm text-gray-500"><span>{total ? `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}` : '0 records'}</span><div className="flex gap-2"><button disabled={page <= 1} onClick={() => onPage(page - 1)} className="rounded border px-3 py-1 disabled:opacity-40">Previous</button><button disabled={page >= pages} onClick={() => onPage(page + 1)} className="rounded border px-3 py-1 disabled:opacity-40">Next</button></div></div>
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block text-sm font-medium text-gray-700">{label}<div className="mt-1">{children}</div></label>
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"><div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl"><div className="mb-5 flex items-center justify-between"><h2 className="text-xl font-bold text-[#6B3E26]">{title}</h2><button onClick={onClose} aria-label="Close dialog"><X/></button></div>{children}</div></div>
}
