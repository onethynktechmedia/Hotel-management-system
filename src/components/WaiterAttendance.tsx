'use client'

import { useEffect, useMemo, useState } from 'react'
import { Calendar, CheckCircle, Clock, Download, Edit, MapPin, Plus, Search, Trash2, Users, X } from 'lucide-react'
import * as XLSX from 'xlsx'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'

type Waiter = { id: string; name: string; email: string }
type Attendance = {
  id: string
  waiter_id?: string
  staff_id?: string
  date: string
  check_in?: string
  check_out?: string
  check_in_at?: string
  check_out_at?: string
  status?: string
  gps_status?: string
  last_location_at?: string
  notes?: string
}

const today = () => new Date().toISOString().slice(0, 10)
const time = (value?: string) => {
  if (!value) return '-'
  if (value.includes('T')) return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return value
}
const workingHours = (record: Attendance) => {
  const startValue = record.check_in_at || (record.check_in ? `${record.date}T${record.check_in}` : '')
  if (!startValue) return '-'
  const endValue = record.check_out_at || (record.check_out ? `${record.date}T${record.check_out}` : '')
  const finish = endValue ? new Date(endValue) : new Date()
  const minutes = Math.max(0, Math.round((finish.getTime() - new Date(startValue).getTime()) / 60000))
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

export default function WaiterAttendance() {
  const [waiters, setWaiters] = useState<Waiter[]>([])
  const [records, setRecords] = useState<Attendance[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [date, setDate] = useState(today())
  const [period, setPeriod] = useState<'day' | 'week' | 'month'>('day')
  const [status, setStatus] = useState('all')
  const [modal, setModal] = useState(false)
  const [editing, setEditing] = useState<Attendance | null>(null)
  const [form, setForm] = useState({ waiter_id: '', date: today(), check_in: '', check_out: '', status: 'present', notes: '' })

  const load = async () => {
    setLoading(true)
    try {
      const [waiterRes, attendanceRes] = await Promise.all([fetch('/api/waiters'), fetch('/api/attendance')])
      setWaiters(waiterRes.ok ? await waiterRes.json() : [])
      setRecords(attendanceRes.ok ? await attendanceRes.json() : [])
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { void load() }, [])

  const filtered = useMemo(() => records.filter(record => {
    const recordDate = new Date(`${record.date.slice(0, 10)}T00:00:00`)
    const selected = new Date(`${date}T00:00:00`)
    let inPeriod = record.date.slice(0, 10) === date
    if (period === 'week') {
      const start = new Date(selected)
      start.setDate(selected.getDate() - selected.getDay())
      const end = new Date(start)
      end.setDate(start.getDate() + 6)
      inPeriod = recordDate >= start && recordDate <= end
    }
    if (period === 'month') inPeriod = recordDate.getFullYear() === selected.getFullYear() && recordDate.getMonth() === selected.getMonth()
    if (!inPeriod) return false
    if (status !== 'all' && record.status !== status) return false
    const waiter = waiters.find(item => item.id === (record.waiter_id || record.staff_id))
    return !search || waiter?.name?.toLowerCase().includes(search.toLowerCase()) || waiter?.email?.toLowerCase().includes(search.toLowerCase())
  }), [records, waiters, search, status, date, period])

  const todayRecords = records.filter(record => record.date.slice(0, 10) === today())
  const present = todayRecords.filter(record => record.status === 'present' || record.status === 'late' || record.check_in || record.check_in_at).length
  const working = todayRecords.filter(record => (record.check_in || record.check_in_at) && !(record.check_out || record.check_out_at)).length
  const late = todayRecords.filter(record => record.status === 'late').length

  const openNew = () => {
    setEditing(null)
    setForm({ waiter_id: '', date: today(), check_in: '', check_out: '', status: 'present', notes: '' })
    setModal(true)
  }
  const openEdit = (record: Attendance) => {
    setEditing(record)
    setForm({
      waiter_id: record.waiter_id || record.staff_id || '',
      date: record.date.slice(0, 10),
      check_in: record.check_in || (record.check_in_at ? new Date(record.check_in_at).toTimeString().slice(0, 5) : ''),
      check_out: record.check_out || (record.check_out_at ? new Date(record.check_out_at).toTimeString().slice(0, 5) : ''),
      status: record.status || 'present',
      notes: record.notes || ''
    })
    setModal(true)
  }
  const save = async () => {
    if (!form.waiter_id || !form.date) return alert('Waiter and date are required')
    const payload = { ...form, waiter_id: form.waiter_id, source: 'manual' }
    const response = await fetch(editing ? `/api/attendance/${editing.id}` : '/api/attendance', {
      method: editing ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
    if (!response.ok) return alert('Failed to save attendance')
    setModal(false)
    await load()
  }
  const remove = async (record: Attendance) => {
    if (!confirm('Delete this attendance record?')) return
    await fetch(`/api/attendance/${record.id}`, { method: 'DELETE' })
    await load()
  }
  const rows = filtered.map(record => {
    const waiter = waiters.find(item => item.id === (record.waiter_id || record.staff_id))
    return [waiter?.name || 'Unknown Waiter', record.date.slice(0, 10), time(record.check_in_at || record.check_in), time(record.check_out_at || record.check_out), workingHours(record), record.status || 'present', record.gps_status || '-', record.last_location_at ? new Date(record.last_location_at).toLocaleString() : '-']
  })
  const exportExcel = () => {
    const sheet = XLSX.utils.aoa_to_sheet([['Waiter Name','Date','Check-in','Check-out','Working Hours','Status','GPS Status','Last Location Update'], ...rows])
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, sheet, 'Attendance')
    XLSX.writeFile(book, `waiter-attendance-${today()}.xlsx`)
  }
  const exportPdf = () => {
    const doc = new jsPDF({ orientation: 'landscape' })
    doc.text('Waiter Attendance', 14, 16)
    autoTable(doc, { startY: 22, head: [['Waiter','Date','Check-in','Check-out','Hours','Status','GPS','Last Update']], body: rows })
    doc.save(`waiter-attendance-${today()}.pdf`)
  }

  return (
    <div className="animate-fade-in">
      <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div><h1 className="text-3xl font-bold text-[#6B3E26] pt-5">Waiter Attendance</h1><p className="text-gray-600 mt-2">GPS-enabled attendance and working hours</p></div>
        <div className="flex flex-wrap gap-2">
          <button onClick={exportExcel} className="flex items-center gap-2 rounded-xl border border-[#6B3E26] px-3 py-2 text-sm font-semibold text-[#6B3E26]"><Download className="h-4 w-4" />Excel</button>
          <button onClick={exportPdf} className="flex items-center gap-2 rounded-xl border border-[#6B3E26] px-3 py-2 text-sm font-semibold text-[#6B3E26]"><Download className="h-4 w-4" />PDF</button>
          <button onClick={openNew} className="flex items-center gap-2 rounded-xl bg-[#6B3E26] px-4 py-2 text-sm font-semibold text-white"><Plus className="h-4 w-4" />Manual Record</button>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 mb-6 sm:grid-cols-2 xl:grid-cols-5">
        {[
          ['Total Waiters', waiters.length, Users],
          ['Present Today', present, CheckCircle],
          ['Absent Today', Math.max(0, waiters.length - present), X],
          ['Currently Working', working, Clock],
          ['Late Arrivals', late, Calendar]
        ].map(([label, value, Icon]: any) => (
          <div key={label} className="bg-white rounded-2xl shadow-xl p-5 flex items-center justify-between">
            <div><p className="text-sm font-semibold text-gray-600">{label}</p><p className="text-2xl font-bold text-[#6B3E26]">{value}</p></div>
            <div className="w-11 h-11 rounded-full bg-[#F5F5DC] flex items-center justify-center"><Icon className="w-5 h-5 text-[#6B3E26]" /></div>
          </div>
        ))}
      </div>
      <div className="bg-white rounded-2xl shadow-xl overflow-hidden">
        <div className="p-5 border-b border-gray-200 bg-[#F5F5DC] flex flex-col gap-3 lg:flex-row lg:items-end">
          <div className="relative flex-1 max-w-md">
            <label className="mb-1 block text-xs font-bold uppercase text-[#6B3E26]">Search Waiter</label>
            <Search className="absolute bottom-[0.625rem] left-3 h-4 w-4 text-[#6B3E26]" />
            <input
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Search waiter name..."
              className="w-full rounded-xl border border-gray-300 bg-white py-2 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-500"
            />
          </div>
          <label className="text-xs font-bold uppercase text-[#6B3E26]">
            Date
            <input
              type="date"
              value={date}
              onChange={event => setDate(event.target.value)}
              className="mt-1 block h-10 rounded-xl border border-gray-300 bg-white px-3 text-sm font-medium text-gray-900"
            />
          </label>
          <label className="text-xs font-bold uppercase text-[#6B3E26]">
            Period
            <select
              value={period}
              onChange={event => setPeriod(event.target.value as any)}
              className="mt-1 block h-10 rounded-xl border border-gray-300 bg-white px-3 text-sm font-medium text-gray-900"
            >
              <option value="day">Daily</option>
              <option value="week">Weekly</option>
              <option value="month">Monthly</option>
            </select>
          </label>
          <label className="text-xs font-bold uppercase text-[#6B3E26]">
            Attendance Status
            <select
              value={status}
              onChange={event => setStatus(event.target.value)}
              className="mt-1 block h-10 rounded-xl border border-gray-300 bg-white px-3 text-sm font-medium text-gray-900"
            >
              <option value="all">All statuses</option>
              <option value="present">Present</option>
              <option value="absent">Absent</option>
              <option value="late">Late</option>
              <option value="half_day">Half-day</option>
            </select>
          </label>
        </div>
        <div className="overflow-x-auto"><table className="w-full min-w-[1050px]">
          <thead className="bg-[#F5F5DC]"><tr>{['Waiter Name','Date','Check-in','Check-out','Working Hours','Status','GPS Status','Last Update','Actions'].map(label => <th key={label} className="px-5 py-3 text-left text-xs font-bold uppercase text-[#6B3E26]">{label}</th>)}</tr></thead>
          <tbody className="divide-y divide-gray-200">
            {loading ? <tr><td colSpan={9} className="py-12 text-center text-gray-500">Loading attendance...</td></tr> : filtered.length === 0 ? <tr><td colSpan={9} className="py-12 text-center text-gray-500">No attendance records found</td></tr> : filtered.map(record => {
              const waiter = waiters.find(item => item.id === (record.waiter_id || record.staff_id))
              return <tr key={record.id} className="hover:bg-[#FFFDF5]">
                <td className="px-5 py-4 font-semibold text-gray-800">{waiter?.name || 'Unknown Waiter'}</td><td className="px-5 py-4 text-sm">{record.date.slice(0,10)}</td>
                <td className="px-5 py-4 text-sm">{time(record.check_in_at || record.check_in)}</td><td className="px-5 py-4 text-sm">{time(record.check_out_at || record.check_out)}</td>
                <td className="px-5 py-4 text-sm">{workingHours(record)}</td><td className="px-5 py-4"><span className="rounded-full bg-[#F5F5DC] px-3 py-1 text-xs font-semibold text-[#6B3E26]">{record.status || 'present'}</span></td>
                <td className="px-5 py-4"><span className="flex items-center gap-1 text-sm"><MapPin className="h-4 w-4" />{record.gps_status || '-'}</span></td>
                <td className="px-5 py-4 text-sm">{record.last_location_at ? new Date(record.last_location_at).toLocaleString() : '-'}</td>
                <td className="px-5 py-4"><div className="flex gap-2"><button onClick={() => openEdit(record)} className="rounded-lg bg-[#F5F5DC] p-2 text-[#6B3E26]"><Edit className="h-4 w-4" /></button><button onClick={() => void remove(record)} className="rounded-lg bg-red-50 p-2 text-red-600"><Trash2 className="h-4 w-4" /></button></div></td>
              </tr>
            })}
          </tbody>
        </table></div>
      </div>
      {modal && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"><div className="w-full max-w-2xl rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b p-5"><h3 className="text-xl font-bold text-[#6B3E26]">{editing ? 'Correct Attendance' : 'Manual Attendance'}</h3><button onClick={() => setModal(false)}><X className="h-5 w-5" /></button></div>
        <div className="grid gap-4 p-5 md:grid-cols-2">
          <label className="text-sm font-semibold">Waiter<select value={form.waiter_id} onChange={event => setForm({ ...form, waiter_id: event.target.value })} className="mt-2 w-full rounded-xl border p-2"><option value="">Select waiter</option>{waiters.map(waiter => <option key={waiter.id} value={waiter.id}>{waiter.name}</option>)}</select></label>
          <label className="text-sm font-semibold">Date<input type="date" value={form.date} onChange={event => setForm({ ...form, date: event.target.value })} className="mt-2 w-full rounded-xl border p-2" /></label>
          <label className="text-sm font-semibold">Check-in<input type="time" value={form.check_in} onChange={event => setForm({ ...form, check_in: event.target.value })} className="mt-2 w-full rounded-xl border p-2" /></label>
          <label className="text-sm font-semibold">Check-out<input type="time" value={form.check_out} onChange={event => setForm({ ...form, check_out: event.target.value })} className="mt-2 w-full rounded-xl border p-2" /></label>
          <label className="text-sm font-semibold">Status<select value={form.status} onChange={event => setForm({ ...form, status: event.target.value })} className="mt-2 w-full rounded-xl border p-2"><option value="present">Present</option><option value="absent">Absent</option><option value="late">Late</option><option value="half_day">Half-day</option></select></label>
          <label className="text-sm font-semibold md:col-span-2">Notes<textarea value={form.notes} onChange={event => setForm({ ...form, notes: event.target.value })} className="mt-2 w-full rounded-xl border p-2" rows={3} /></label>
        </div>
        <div className="flex justify-end gap-3 border-t p-5"><button onClick={() => setModal(false)} className="rounded-xl border px-4 py-2 font-semibold text-[#6B3E26]">Cancel</button><button onClick={() => void save()} className="rounded-xl bg-[#6B3E26] px-5 py-2 font-semibold text-white">Save</button></div>
      </div></div>}
    </div>
  )
}
