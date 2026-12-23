'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import supabase from '@/lib/db'
import { User, Order, Dish, Table, CartItem } from '@/types'
import { LogOut, ShoppingCart, Plus, Minus, ArrowLeft, Users, Clock, CheckCircle, X, Crown, Printer, RotateCcw, History, UtensilsCrossed, Link as LinkIcon, Bell, Search, MapPin, Navigation } from 'lucide-react'
import { playClickSound, playSuccessSound, playErrorSound, playPrintSound, playNotificationSound } from '@/lib/sound-effects'
import GoogleTranslate from '@/components/GoogleTranslate'
import DPKLoader from '@/components/DPKLoader'
import DashboardRefreshButton from '@/components/DashboardRefreshButton'
import { printSilently, generateKOTESCPOS } from '@/lib/webusb-printer'
import { WAITER_SESSION_DURATION_MS, WAITER_SESSION_EXPIRY_KEY } from '@/lib/session'

type Step = 'tables' | 'order-options' | 'dishes' | 'cart' | 'success' | 'alter-table' | 'repeat-order' | 'bill-preview' | 'previous-orders' | 'active-orders'

type CustomerFavorite = { name: string; count: number }
type CustomerProfile = {
  id: string | null
  name: string
  mobile: string
  totalVisits: number
  totalOrders: number
  totalSpending: number
  lastVisit: string | null
  favoriteItems: CustomerFavorite[]
  favoriteThalis: CustomerFavorite[]
  spicePreference: string | null
  lastOrdered: string | null
  lastInstruction: string
  category: 'New' | 'Returning' | 'Regular' | 'VIP'
  isNew: boolean
}
type CustomerRecognitionToast =
  | { type: 'new' }
  | { type: 'repeat'; name: string; totalVisits: number }
  | { type: 'error' }

// Utility function to format order ID as DPK-XXX
const formatOrderId = (orderId: string) => {
  // Extract a number from the UUID and format it
  const hash = orderId.split('').reduce((acc, char) => {
    return acc + char.charCodeAt(0)
  }, 0)
  const orderNumber = (hash % 999) + 1 // Ensure it's between 1-999
  return `DPK-${String(orderNumber).padStart(3, '0')}`
}

const normalizeCustomerMobile = (value: string) => {
  const digits = value.replace(/\D/g, '')
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2)
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1)
  return digits
}

export default function WaiterPage() {
  const router = useRouter()
  const [user, setUser] = useState<User | null>(null)
  const [dishes, setDishes] = useState<Dish[]>([])
  const [tables, setTables] = useState<Table[]>([])
  const [orders, setOrders] = useState<Order[]>([])
  const [cart, setCart] = useState<CartItem[]>([])
  const [selectedTable, setSelectedTable] = useState<Table | null>(null)
  const [orderType, setOrderType] = useState<'Normal' | 'Parcel'>('Normal')
  const [currentStep, setCurrentStep] = useState<Step>('tables')
  const [loading, setLoading] = useState(true)
  const [showLoader, setShowLoader] = useState(true)
  const [selectedCategory, setSelectedCategory] = useState<string>('all')
  const [selectedFoodType, setSelectedFoodType] = useState<string>('all')
  const [submitting, setSubmitting] = useState(false)
  const orderSubmissionLock = useRef(false)
  const [alteringOrder, setAlteringOrder] = useState<Order | null>(null)
  const [newTableId, setNewTableId] = useState<string | null>(null)
  const [showMasterTableModal, setShowMasterTableModal] = useState(false)
  const [selectedTablesForMaster, setSelectedTablesForMaster] = useState<string[]>([])
  const [confirmingOrder, setConfirmingOrder] = useState(false)
  const [viewingOrderItems, setViewingOrderItems] = useState<Order | null>(null)
  const [orderItems, setOrderItems] = useState<any[]>([])
  const [addingItem, setAddingItem] = useState(false)
  const [selectedDishTypes, setSelectedDishTypes] = useState<{[key: string]: string}>({})
  const [repeatingOrder, setRepeatingOrder] = useState<Order | null>(null)
  const [repeatOrderCart, setRepeatOrderCart] = useState<CartItem[]>([])
  const [viewingBill, setViewingBill] = useState<Order | null>(null)
  const [billOrderItems, setBillOrderItems] = useState<any[]>([])
  const [tableOrders, setTableOrders] = useState<Order[]>([])
  const [selectedItemsToRepeat, setSelectedItemsToRepeat] = useState<any[]>([])
  const [previousOrderCount, setPreviousOrderCount] = useState(0)
  const [customerName, setCustomerName] = useState('')
  const [customerMobile, setCustomerMobile] = useState('')
  const [customerProfile, setCustomerProfile] = useState<CustomerProfile | null>(null)
  const [customerRecognitionToast, setCustomerRecognitionToast] = useState<CustomerRecognitionToast | null>(null)
  const lastCustomerLookupMobile = useRef('')
  const [orderDescription, setOrderDescription] = useState('')
  const [tableFilter, setTableFilter] = useState<string>('all')
  const [searchTerm, setSearchTerm] = useState<string>('')
  const [dishSearchTerm, setDishSearchTerm] = useState('')
  const [isDishSearchActive, setIsDishSearchActive] = useState(false)
  const [showProfileDropdown, setShowProfileDropdown] = useState(false)
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'requesting' | 'tracking' | 'denied' | 'configured'>('idle')
  const [gpsMessage, setGpsMessage] = useState('GPS permission has not been started')
  const [todayAttendance, setTodayAttendance] = useState<any>(null)

  const dishTypes = ['Normal', 'Medium', 'Spicy', 'Extra Spicy']

  useEffect(() => {
    const mobile = normalizeCustomerMobile(customerMobile)
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      lastCustomerLookupMobile.current = ''
      setCustomerProfile(null)
      return
    }
    if (lastCustomerLookupMobile.current === mobile) return

    let active = true
    const lookupCustomer = async () => {
      try {
        const response = await fetch(`/api/customers?mobile=${encodeURIComponent(mobile)}`)
        if (!response.ok) throw new Error('Customer lookup failed')
        const profile = await response.json() as CustomerProfile
        if (!active) return
        const isNewCustomer = !profile.id && profile.totalVisits === 0
        lastCustomerLookupMobile.current = mobile
        setCustomerProfile(profile)
        if (!isNewCustomer && profile.name) setCustomerName(profile.name)
        setCustomerRecognitionToast(isNewCustomer
          ? { type: 'new' }
          : { type: 'repeat', name: profile.name, totalVisits: profile.totalVisits })
      } catch (error) {
        if (!active) return
        console.error('Customer recognition failed:', error)
        setCustomerRecognitionToast({ type: 'error' })
      }
    }
    void lookupCustomer()

    return () => {
      active = false
    }
  }, [customerMobile])

  useEffect(() => {
    if (!customerRecognitionToast) return
    const timeout = window.setTimeout(() => setCustomerRecognitionToast(null), 8000)
    return () => window.clearTimeout(timeout)
  }, [customerRecognitionToast])

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (showProfileDropdown) {
        const target = event.target as HTMLElement
        if (!target.closest('.profile-dropdown-container')) {
          setShowProfileDropdown(false)
        }
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [showProfileDropdown])

  useEffect(() => {
    const verifySession = async () => {
      try {
        // Check role from cookie first for quick redirect
        const role = document.cookie
          .split('; ')
          .find(row => row.startsWith('hotel_role='))
          ?.split('=')[1]

        if (role !== 'waiter' && role !== 'admin') {
          router.push('/auth-portal-xyz789')
          return
        }

        const response = await fetch('/api/auth/verify')
        const data = await response.json()

        if (!response.ok || !data.authenticated) {
          router.push('/auth-portal-xyz789')
          return
        }

        // Check if user has waiter role (admin can also access)
        if (data.user.role !== 'waiter' && data.user.role !== 'admin') {
          router.push('/auth-portal-xyz789')
          return
        }

        setUser(data.user)
        fetchData()

        // Use polling instead of real-time subscription to avoid CSP issues
        const interval = setInterval(() => {
          if (navigator.onLine) {
            fetchData()
          }
        }, 5000)

        return () => {
          clearInterval(interval)
        }
      } catch (error) {
        console.error('Session verification failed:', error)
        router.push('/auth-portal-xyz789')
      }
    }

    verifySession()
  }, [router])

  useEffect(() => {
    if (!user) return
    let watchId: number | null = null
    let lastSent = 0

    const refreshAttendance = async () => {
      try {
        const response = await fetch('/api/attendance')
        if (!response.ok) return
        const records = await response.json()
        const date = new Date().toISOString().slice(0, 10)
        setTodayAttendance(records.find((record: any) =>
          (record.waiter_id || record.staff_id) === user.id && record.date?.slice(0, 10) === date
        ) || null)
      } catch {
        // Attendance status remains available on the next successful refresh.
      }
    }

    refreshAttendance()
    const statusInterval = window.setInterval(refreshAttendance, 30000)

    if (!navigator.geolocation) {
      setGpsStatus('denied')
      setGpsMessage('Geolocation is not supported by this browser')
      return () => window.clearInterval(statusInterval)
    }

    setGpsStatus('requesting')
    setGpsMessage('Requesting location permission...')
    watchId = navigator.geolocation.watchPosition(
      async position => {
        setGpsStatus('tracking')
        setGpsMessage(`Location active • accuracy ${Math.round(position.coords.accuracy)}m`)
        const now = Date.now()
        if (now - lastSent < 30000) return
        lastSent = now
        try {
          const response = await fetch('/api/attendance', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'location_update',
              latitude: position.coords.latitude,
              longitude: position.coords.longitude,
              accuracy_m: position.coords.accuracy
            })
          })
          const result = await response.json()
          if (!response.ok) {
            setGpsStatus('configured')
            setGpsMessage(result.error || 'GPS is not ready')
            return
          }
          setTodayAttendance(result.attendance)
        } catch {
          setGpsMessage('Location active, but the server is offline')
        }
      },
      error => {
        setGpsStatus('denied')
        setGpsMessage(error.code === 1 ? 'Location permission denied' : 'Unable to determine location')
      },
      { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 }
    )

    return () => {
      window.clearInterval(statusInterval)
      if (watchId !== null) navigator.geolocation.clearWatch(watchId)
    }
  }, [user])

  useEffect(() => {
    const role = document.cookie
      .split('; ')
      .find(row => row.startsWith('hotel_role='))
      ?.split('=')[1]
    if (role !== 'waiter') return

    // Give sessions created before this expiry was introduced a fresh 12-hour window.
    let expiresAt = Number(localStorage.getItem(WAITER_SESSION_EXPIRY_KEY))
    if (!expiresAt || !Number.isFinite(expiresAt)) {
      expiresAt = Date.now() + WAITER_SESSION_DURATION_MS
      localStorage.setItem(WAITER_SESSION_EXPIRY_KEY, String(expiresAt))
    }

    let expired = false
    const expireSession = () => {
      if (expired || Date.now() < expiresAt) return
      expired = true
      void fetch('/api/auth/logout', { method: 'POST' }).finally(() => {
        localStorage.clear()
        router.replace('/auth-portal-xyz789')
      })
    }

    const timeout = window.setTimeout(expireSession, Math.max(0, expiresAt - Date.now()))
    document.addEventListener('visibilitychange', expireSession)
    window.addEventListener('focus', expireSession)

    return () => {
      window.clearTimeout(timeout)
      document.removeEventListener('visibilitychange', expireSession)
      window.removeEventListener('focus', expireSession)
    }
  }, [router])

  const fetchData = async () => {
    try {
      const [dishesRes, tablesRes, ordersRes] = await Promise.all([
        fetch('/api/dishes').then(res => res.json()),
        fetch('/api/tables').then(res => res.json()),
        fetch('/api/orders').then(res => res.json())
      ])

      setDishes(dishesRes || [])
      setTables(tablesRes || [])

      // Filter orders: show active orders (pending, preparing, ready) by current waiter
      // OR recent orders (last 1 hour) for visibility
      const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000)
      const filteredOrders = (ordersRes || []).filter((order: Order) => {
        const isRecent = new Date(order.created_at) > oneHourAgo
        const isActive = ['pending', 'preparing', 'ready'].includes(order.status)
        const isWaiterOrder = order.waiter_id === user?.id
        // Show order if it's recent OR if it's active AND belongs to current waiter
        return isRecent || (isActive && isWaiterOrder)
      })

      // Remove duplicate orders by ID
      const uniqueOrders = filteredOrders.filter((order: Order, index: number, self: Order[]) =>
        index === self.findIndex((o: Order) => o.id === order.id)
      )

      // Set the orders to state
      setOrders(uniqueOrders)

      // Play notification sound if new orders detected
      if (uniqueOrders.length > previousOrderCount && previousOrderCount > 0) {
        playNotificationSound('order')
      }
      setPreviousOrderCount(uniqueOrders.length)
    } catch (error) {
      console.error('Error fetching data:', error)
    } finally {
      setLoading(false)
    }
  }

  const handleTableSelect = async (table: Table) => {
    setSelectedTable(table)
    setOrderType('Normal')
    setDishSearchTerm('')

    // For master tables, always allow taking orders (regardless of occupied status)
    if (table.is_master) {
      setCurrentStep('dishes')
      return
    }

    // For child tables (part of master table), show error
    if (table.master_table_id) {
      alert('This table is part of a master table. Please use the master table to place orders.')
      return
    }

    // For regular tables, check if occupied
    if (table.is_occupied) {
      const tableOrder = orders.find(o => o.table_id === table.id && !['paid', 'completed'].includes(o.status))
      if (tableOrder) {
        handleViewBill(tableOrder)
      } else {
        alert('No active order found for this table.')
      }
      return
    }

    // For available regular tables, go to dishes
    setCurrentStep('dishes')
  }

  const handleBackToTables = () => {
    setSelectedTable(null)
    setOrderType('Normal')
    setDishSearchTerm('')
    setCart([])
    setTableOrders([])
    setSelectedItemsToRepeat([])
    setCustomerName('')
    setCustomerMobile('')
    setCustomerProfile(null)
    setCustomerRecognitionToast(null)
    setCurrentStep('tables')
  }

  const handleNewOrder = () => {
    setCart([])
    setRepeatOrderCart([])
    setSelectedItemsToRepeat([])
    setDishSearchTerm('')
    setCurrentStep('dishes')
  }

  const handleViewPreviousOrders = () => {
    setSelectedItemsToRepeat([])
    setRepeatOrderCart([])
    setCurrentStep('previous-orders')
  }

  const handleViewActiveOrders = () => {
    setCurrentStep('active-orders')
  }

  const getFoodTypeIcon = (foodType?: string) => {
    if (foodType === 'veg') {
      return (
        <div className="w-5 h-5 flex items-center justify-center border-2 border-amber-600 bg-amber-50 rounded-sm">
          <div className="w-2.5 h-2.5 bg-amber-900 rounded-full"></div>
        </div>
      )
    } else if (foodType === 'nonveg') {
      return (
        <div className="w-5 h-5 flex items-center justify-center border-2 border-amber-600 bg-amber-50 rounded-sm">
          <div className="w-2.5 h-2.5 bg-amber-900 rounded-full"></div>
        </div>
      )
    } else if (foodType === 'custom' || foodType === 'parcel') {
      return (
        <div className="w-5 h-5 flex items-center justify-center border-2 border-amber-600 bg-amber-50 rounded-sm">
          <span className="text-xs font-bold text-gray-900">C</span>
        </div>
      )
    }
    return null
  }

  const toggleItemSelection = (item: any) => {
    setSelectedItemsToRepeat(prev => {
      const exists = prev.find(i => i.id === item.id)
      if (exists) {
        return prev.filter(i => i.id !== item.id)
      } else {
        return [...prev, item]
      }
    })
  }

  const handleRepeatOrder = async (order: Order) => {
    // Only use selected items - must select at least one
    const itemsToUse = selectedItemsToRepeat

    if (itemsToUse.length === 0) {
      alert('Please select at least one item to repeat')
      return
    }

    if (orderSubmissionLock.current) return
    orderSubmissionLock.current = true

    const cartItems: CartItem[] = itemsToUse.map(item => ({
      dish_id: item.dish_id,
      name: item.dishes?.name || 'Unknown',
      price: item.price,
      quantity: item.quantity,
      image_url: item.dishes?.image_url || null,
      dish_type: item.dish_type || 'Normal'
    }))

    // Submit the repeated order immediately
    setSubmitting(true)
    try {
      console.log('Submitting repeated order for table:', selectedTable?.id)
      console.log('Cart items:', cartItems)

      // Get user_id from cookie
      const userIdMatch = document.cookie.match(/hotel_user_id=([^;]+)/)
      const userId = userIdMatch ? decodeURIComponent(userIdMatch[1]) : null

      // Check if there's an existing pending order for this table
      const allOrdersResponse = await fetch('/api/orders')
      const allOrders = await allOrdersResponse.json()
      const existingOrder = allOrders.find((o: any) =>
        o.table_id === selectedTable?.id &&
        o.status === 'pending' &&
        (o.customer_name === order.customer_name || (!o.customer_name && !order.customer_name))
      )

      let orderData: any

      if (existingOrder) {
        // Add items to existing order
        console.log('Found existing order, adding items to it:', existingOrder.id)

        // Update order total
        const currentTotal = existingOrder.total_amount || 0
        const newTotal = currentTotal + cartItems.reduce((sum, item) => sum + (item.price * item.quantity), 0)

        await fetch(`/api/orders/${existingOrder.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            total_amount: newTotal
          })
        })

        // Create order items for the existing order
        const orderItems = cartItems.map(item => ({
          order_id: existingOrder.id,
          dish_id: item.dish_id,
          quantity: item.quantity,
          price: item.price,
          status: 'pending',
          dish_type: item.dish_type || 'Normal'
        }))

        const itemsResponse = await fetch('/api/order-items', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(orderItems)
        })

        if (!itemsResponse.ok) {
          const errorData = await itemsResponse.json()
          console.error('Order items API error:', errorData)
          throw new Error(errorData.error || 'Failed to create order items')
        }

        // Ensure table is marked as occupied
        await fetch('/api/tables', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: selectedTable?.id, is_occupied: true })
        })

        // Create notifications for kitchen and admin staff
        const usersResponse = await fetch('/api/users')
        const allUsers = await usersResponse.json()
        const kitchenAndAdminUsers = allUsers.filter((u: any) => u.role === 'kitchen' || u.role === 'admin')

        for (const targetUser of kitchenAndAdminUsers) {
          await fetch('/api/notifications', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              user_id: targetUser.id,
              order_id: existingOrder.id,
              type: 'new_order',
              message: `Repeated order for Table ${selectedTable?.table_number} by ${user?.name}`,
              is_read: false
            })
          })
        }

        orderData = existingOrder
      } else {
        // Create new order
        console.log('No existing order, creating new order')

        const orderResponse = await fetch('/api/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            table_id: selectedTable?.id || null,
            waiter_id: userId,
            status: 'pending',
            total_amount: cartItems.reduce((sum, item) => sum + (item.price * item.quantity), 0),
            customer_name: order.customer_name || null
          })
        })

        if (!orderResponse.ok) {
          throw new Error('Failed to create order')
        }

        orderData = await orderResponse.json()
        console.log('Order created:', orderData)

        // Create order items via API
        const orderItems = cartItems.map(item => ({
          order_id: orderData.id,
          dish_id: item.dish_id,
          quantity: item.quantity,
          price: item.price,
          status: 'pending',
          dish_type: item.dish_type || 'Normal'
        }))

        const itemsResponse = await fetch('/api/order-items', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(orderItems)
        })

        if (!itemsResponse.ok) {
          const errorData = await itemsResponse.json()
          console.error('Order items API error:', errorData)
          throw new Error(errorData.error || 'Failed to create order items')
        }

        console.log('Order items created via API')

        // Update table status to occupied via API
        const tableResponse = await fetch('/api/tables', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: selectedTable?.id, is_occupied: true })
        })

        if (!tableResponse.ok) {
          console.error('Table update failed')
          throw new Error('Failed to update table status')
        }

        console.log('Table updated to occupied')

        // Create notifications for kitchen and admin staff
        const usersResponse = await fetch('/api/users')
        const allUsers = await usersResponse.json()
        const kitchenAndAdminUsers = allUsers.filter((u: any) => u.role === 'kitchen' || u.role === 'admin')

        for (const targetUser of kitchenAndAdminUsers) {
          await fetch('/api/notifications', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              user_id: targetUser.id,
              order_id: orderData.id,
              type: 'new_order',
              message: `Repeated order for Table ${selectedTable?.table_number} by ${user?.name}`,
              is_read: false
            })
          })
        }

        console.log(`Notifications sent to ${kitchenAndAdminUsers.length} kitchen/admin users`)
      }

      // Play success sound
      playSuccessSound()

      setCurrentStep('success')
      setCart([])
      setSelectedItemsToRepeat([])
      setSelectedTable(null)

      // Refresh data
      await fetchData()
    } catch (error) {
      console.error('Error submitting repeated order:', error)
      alert('Failed to submit repeated order. Please try again.')
    } finally {
      orderSubmissionLock.current = false
      setSubmitting(false)
    }
  }

  const addToCart = (dish: Dish, dishType: string = 'Normal') => {
    const existingItem = cart.find(item => item.dish_id === dish.id && item.dish_type === dishType)
    if (existingItem) {
      setCart(cart.map(item => 
        item.dish_id === dish.id && item.dish_type === dishType
          ? { ...item, quantity: item.quantity + 1 }
          : item
      ))
    } else {
      setCart([...cart, {
        dish_id: dish.id,
        name: dish.name,
        price: dish.price,
        quantity: 1,
        image_url: dish.image_url,
        dish_type: dishType
      }])
    }

  }

  const removeFromCart = (dishId: string, dishType: string = 'Normal') => {
    setCart(cart.filter(item => !(item.dish_id === dishId && item.dish_type === dishType)))
  }

  const updateQuantity = (dishId: string, delta: number, dishType: string = 'Normal') => {
    setCart(cart.map(item => {
      if (item.dish_id === dishId && item.dish_type === dishType) {
        const newQuantity = Math.max(1, item.quantity + delta)
        return { ...item, quantity: newQuantity }
      }
      return item
    }))
  }

  const getCartTotal = () => {
    return cart.reduce((sum, item) => sum + (item.price * item.quantity), 0)
  }

  const submitOrder = async () => {
    if (cart.length === 0) {
      alert('Please add items to your cart')
      return
    }

    if (orderSubmissionLock.current) return
    orderSubmissionLock.current = true

    setSubmitting(true)
    try {
      console.log('Submitting order for table:', selectedTable?.id)
      console.log('Cart items:', cart)

      // Get user_id from cookie
      const userIdMatch = document.cookie.match(/hotel_user_id=([^;]+)/)
      const userId = userIdMatch ? decodeURIComponent(userIdMatch[1]) : null
      console.log('User ID from cookie:', userId)
      console.log('User name from state:', user?.name)
      console.log('All cookies:', document.cookie)

      // Check if there's already a pending order for this table and customer
      const existingOrdersResponse = await fetch('/api/orders')
      const allOrders = await existingOrdersResponse.json()
      const currentMobile = normalizeCustomerMobile(customerMobile)
      const existingOrder = orderType === 'Parcel' ? null : allOrders.find((o: any) =>
        o.table_id === selectedTable?.id &&
        o.status === 'pending' &&
        (currentMobile
          ? String(o.customer_mobile || '').replace(/\D/g, '') === currentMobile
          : (o.customer_name === customerName || (!o.customer_name && !customerName)))
      )

      let orderData: any

      if (existingOrder) {
        // Add items to existing order
        console.log('Found existing order, adding items to it:', existingOrder.id)

        // Update order total
        const currentTotal = existingOrder.total_amount || 0
        const newTotal = currentTotal + getCartTotal()

        await fetch(`/api/orders/${existingOrder.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            total_amount: newTotal,
            customer_name: customerName || existingOrder.customer_name || null,
            customer_mobile: customerMobile || existingOrder.customer_mobile || null,
            order_description: orderDescription || existingOrder.order_description || null
          })
        })

        // Create order items for the existing order
        const orderItems = cart.map(item => ({
          order_id: existingOrder.id,
          dish_id: item.dish_id,
          quantity: item.quantity,
          price: item.price,
          status: 'pending',
          dish_type: item.dish_type || 'Normal'
        }))

        const itemsResponse = await fetch('/api/order-items', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(orderItems)
        })

        if (!itemsResponse.ok) {
          const errorData = await itemsResponse.json()
          console.error('Order items API error:', errorData)
          throw new Error(errorData.error || 'Failed to create order items')
        }

        // Ensure table is marked as occupied
        await fetch('/api/tables', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: selectedTable?.id, is_occupied: true })
        })

        // Create notifications for kitchen and admin staff
        const usersResponse = await fetch('/api/users')
        const allUsers = await usersResponse.json()
        const kitchenAndAdminUsers = allUsers.filter((u: any) => u.role === 'kitchen' || u.role === 'admin')

        for (const targetUser of kitchenAndAdminUsers) {
          await fetch('/api/notifications', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              user_id: targetUser.id,
              order_id: existingOrder.id,
              type: 'new_order',
              message: `New order for Table ${selectedTable?.table_number} by ${user?.name}`,
              is_read: false
            })
          })
        }

        orderData = existingOrder
      } else {
        // Create new order
        console.log('No existing order, creating new order')

        const orderResponse = await fetch('/api/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            table_id: selectedTable?.id || null,
            order_type: orderType,
            waiter_id: userId,
            status: 'pending',
            total_amount: getCartTotal(),
            customer_name: customerName || null,
            customer_mobile: customerMobile || null,
            order_description: orderDescription || null
          })
        })

        console.log('Order response status:', orderResponse.status)
        if (!orderResponse.ok) {
          const errorData = await orderResponse.json()
          console.error('Order API error:', errorData)
          throw new Error(errorData.error || 'Failed to create order')
        }

        orderData = await orderResponse.json()
        console.log('Order created:', orderData)

        // Create order items via API
        const orderItems = cart.map(item => ({
          order_id: orderData.id,
          dish_id: item.dish_id,
          quantity: item.quantity,
          price: item.price,
          status: 'pending',
          dish_type: item.dish_type || 'Normal'
        }))

        // Use API to create order items instead of direct Supabase
        const itemsResponse = await fetch('/api/order-items', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(orderItems)
        })

        if (!itemsResponse.ok) {
          const errorData = await itemsResponse.json()
          console.error('Order items API error:', errorData)
          throw new Error(errorData.error || 'Failed to create order items')
        }

        console.log('Order items created via API')

        // Parcel orders have no table to occupy.
        if (selectedTable) {
          const tableResponse = await fetch('/api/tables', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: selectedTable.id, is_occupied: true })
          })

          if (!tableResponse.ok) {
            console.error('Table update failed')
            throw new Error('Failed to update table status')
          }
        }

        console.log('Table updated to occupied')

        // If this is a master table, ensure all child tables remain occupied
        if (selectedTable?.is_master) {
          const childTables = tables.filter(t => t.master_table_id === selectedTable.id)
          for (const childTable of childTables) {
            await fetch('/api/tables', {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                id: childTable.id,
                is_occupied: true
              })
            })
          }
        }

        // Create notifications for kitchen and admin staff
        const usersResponse = await fetch('/api/users')
        const allUsers = await usersResponse.json()
        const kitchenAndAdminUsers = allUsers.filter((u: any) => u.role === 'kitchen' || u.role === 'admin')

        for (const targetUser of kitchenAndAdminUsers) {
          await fetch('/api/notifications', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              user_id: targetUser.id,
              order_id: orderData.id,
              type: 'new_order',
              message: `${orderType === 'Parcel' ? 'New Parcel order' : `New order for Table ${selectedTable?.table_number}`} by ${user?.name}`,
              is_read: false
            })
          })
        }

        console.log(`Notifications sent to ${kitchenAndAdminUsers.length} kitchen/admin users`)
      }

      let customerRegistrationFailed = false
      const mobile = normalizeCustomerMobile(customerMobile)
      if (/^[6-9]\d{9}$/.test(mobile) && customerName.trim() && !customerProfile?.id) {
        try {
          const customerResponse = await fetch('/api/customers', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: customerName.trim(),
              mobile
            })
          })
          if (!customerResponse.ok) {
            customerRegistrationFailed = true
            console.error('Order placed but customer profile registration failed:', await customerResponse.text())
          }
        } catch (customerError) {
          customerRegistrationFailed = true
          console.error('Order placed but customer profile registration failed:', customerError)
        }
      }

      // Play success sound
      playSuccessSound()

      // Auto-print KOT silently
      try {
        // Fetch order items for the new order
        const itemsResponse = await fetch(`/api/orders/${orderData.id}/items`)
        if (itemsResponse.ok) {
          const orderItems = await itemsResponse.json()

          // Generate and print KOT for veg items
          const vegItems = orderItems.filter((item: any) => {
            const dish = dishes.find(d => d.id === item.dish_id)
            return dish?.food_type === 'veg'
          })

          if (vegItems.length > 0) {
            const kotESCPOS = generateKOTESCPOS(orderData, vegItems, dishes, selectedTable, 'veg')
            await printSilently(kotESCPOS, '')
          }

          // Generate and print KOT for non-veg items
          const nonVegItems = orderItems.filter((item: any) => {
            const dish = dishes.find(d => d.id === item.dish_id)
            return dish?.food_type === 'nonveg'
          })

          if (nonVegItems.length > 0) {
            const kotESCPOS = generateKOTESCPOS(orderData, nonVegItems, dishes, selectedTable, 'nonveg')
            await printSilently(kotESCPOS, '')
          }

          // Generate and print KOT for other items
          const otherItems = orderItems.filter((item: any) => {
            const dish = dishes.find(d => d.id === item.dish_id)
            return dish?.food_type !== 'veg' && dish?.food_type !== 'nonveg'
          })

          if (otherItems.length > 0) {
            const kotESCPOS = generateKOTESCPOS(orderData, otherItems, dishes, selectedTable, 'other')
            await printSilently(kotESCPOS, '')
          }
        }
      } catch (printError) {
        console.log('Auto-print KOT failed (printer not connected):', printError)
        // Silently fail - don't block order submission
      }

      setCurrentStep('success')
      setCart([])
      setSelectedTable(null)
      setCustomerName('')
      setCustomerMobile('')
      setCustomerProfile(null)
      setCustomerRecognitionToast(null)
      if (customerRegistrationFailed) {
        alert('Order placed successfully, but the customer profile could not be saved. Please register the customer again.')
      }

      // Refresh data
      await fetchData()
    } catch (error) {
      console.error('Error submitting order:', error)
      alert('Failed to submit order. Please try again.')
    } finally {
      orderSubmissionLock.current = false
      setSubmitting(false)
    }
  }

  const handleLogout = async () => {
    playClickSound()
    try {
      await fetch('/api/auth/logout', { method: 'POST' })
    } catch (error) {
      console.error('Logout error:', error)
    }
    localStorage.clear()
    router.push('/auth-portal-xyz789')
  }

  const handleCreateMasterTable = async () => {
    if (selectedTablesForMaster.length < 2) {
      alert('Please select at least 2 tables to create a master table')
      return
    }

    try {
      // Use the first selected table as the master
      const masterTableId = selectedTablesForMaster[0]
      const masterTable = tables.find(t => t.id === masterTableId)

      if (!masterTable) {
        alert('Error: Master table not found')
        return
      }

      // Calculate total capacity
      const totalCapacity = selectedTablesForMaster.reduce((sum, id) => {
        const table = tables.find(t => t.id === id)
        return sum + (table?.capacity || 0)
      }, 0)

      // Update the first table to become master and mark as occupied
      await fetch('/api/tables', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: masterTableId,
          is_master: true,
          capacity: totalCapacity,
          is_occupied: true
        })
      })

      // Update all other selected tables to reference the master table and mark as occupied
      // (Child tables should be occupied to prevent others from using them)
      for (let i = 1; i < selectedTablesForMaster.length; i++) {
        const tableId = selectedTablesForMaster[i]
        await fetch('/api/tables', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: tableId,
            master_table_id: masterTableId,
            is_occupied: true
          })
        })
      }

      setShowMasterTableModal(false)
      setSelectedTablesForMaster([])
      await fetchData()
      playSuccessSound()
      alert(`Table ${masterTable.table_number} is now the master table with ${selectedTablesForMaster.length} ${selectedTablesForMaster.length === 1 ? 'table' : 'tables'} combined. All tables are now occupied and reserved.`)
    } catch (error) {
      console.error('Error creating master table:', error)
      playErrorSound()
      alert('Failed to create master table')
    }
  }

  const handleSelectMasterTableNumber = (number: number) => {
    // This function is no longer needed with the new modal approach
  }

  const handleAlterTable = async () => {
    if (!alteringOrder || !newTableId) {
      alert('Please select a new table')
      return
    }

    try {
      const response = await fetch('/api/orders/alter-table', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: alteringOrder.id,
          new_table_id: newTableId
        })
      })

      if (!response.ok) {
        throw new Error('Failed to alter table')
      }

      await fetchData()
      setAlteringOrder(null)
      setNewTableId(null)
      setCurrentStep('tables')
      alert('Table changed successfully!')
    } catch (error) {
      console.error('Error altering table:', error)
      alert('Failed to change table. Please try again.')
    }
  }

  const handleStartAlterTable = (order: Order) => {
    setAlteringOrder(order)
    setNewTableId(null)
    setCurrentStep('alter-table')
  }

  const handleConfirmOrder = async (orderId: string) => {
    setConfirmingOrder(true)
    try {
      const response = await fetch(`/api/orders/${orderId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'confirmed' })
      })

      if (!response.ok) {
        throw new Error('Failed to confirm order')
      }

      await fetchData()
      alert('Order confirmed and sent to kitchen!')
    } catch (error) {
      console.error('Error confirming order:', error)
      alert('Failed to confirm order. Please try again.')
    } finally {
      setConfirmingOrder(false)
    }
  }

  const getTableOrders = (tableId: string) => {
    const tableOrders = orders.filter(o => o.table_id === tableId && !['paid', 'completed'].includes(o.status))
    // Remove duplicate orders by ID
    return tableOrders.filter((order: Order, index: number, self: Order[]) => 
      index === self.findIndex((o: Order) => o.id === order.id)
    )
  }

  const handleViewOrderItems = async (order: Order) => {
    try {
      const response = await fetch(`/api/orders/${order.id}/items`)
      if (!response.ok) throw new Error('Failed to fetch order items')
      const items = await response.json()
      setOrderItems(items)
      
      // Fetch updated order to get current total
      const orderResponse = await fetch(`/api/orders`)
      const allOrders = await orderResponse.json()
      const updatedOrder = allOrders.find((o: Order) => o.id === order.id)
      
      setViewingOrderItems(updatedOrder || order)
    } catch (error) {
      console.error('Error fetching order items:', error)
      alert('Failed to fetch order items')
    }
  }

  const handleAddItemToOrder = async (dishId: string, quantity: number = 1) => {
    if (!viewingOrderItems) return

    setAddingItem(true)
    try {
      const dish = dishes.find(d => d.id === dishId)
      if (!dish) return

      const response = await fetch('/api/order-items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: viewingOrderItems.id,
          dish_id: dishId,
          quantity: quantity,
          price: dish.price,
          status: 'pending',
          dish_type: selectedDishTypes[dishId] || 'Normal'
        })
      })

      if (!response.ok) throw new Error('Failed to add item')

      // Recalculate total from all items
      const itemsResponse = await fetch(`/api/orders/${viewingOrderItems.id}/items`)
      const allItems = await itemsResponse.json()
      const newTotal = allItems.reduce((sum: number, item: any) => sum + (item.price * item.quantity), 0)

      // Update order total
      const updateResponse = await fetch(`/api/orders/${viewingOrderItems.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          total_amount: newTotal
        })
      })

      if (updateResponse.ok) {
        const updatedOrder = await updateResponse.json()
        setViewingOrderItems(updatedOrder)
        setOrderItems(allItems)
      }

      await fetchData()
      alert('Item added successfully!')
    } catch (error) {
      console.error('Error adding item:', error)
      alert('Failed to add item')
    } finally {
      setAddingItem(false)
    }
  }

  const handleDeleteOrderItem = async (itemId: string) => {
    if (!viewingOrderItems) return

    if (!confirm('Are you sure you want to delete this item?')) return

    try {
      await fetch(`/api/order-items/${itemId}`, {
        method: 'DELETE'
      })

      // Recalculate total from remaining items
      const itemsResponse = await fetch(`/api/orders/${viewingOrderItems.id}/items`)
      const allItems = await itemsResponse.json()
      const newTotal = allItems.reduce((sum: number, item: any) => sum + (item.price * item.quantity), 0)

      // Update order total
      const updateResponse = await fetch(`/api/orders/${viewingOrderItems.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          total_amount: newTotal
        })
      })

      if (updateResponse.ok) {
        const updatedOrder = await updateResponse.json()
        setViewingOrderItems(updatedOrder)
        setOrderItems(allItems)
      }

      await fetchData()
      alert('Item deleted successfully!')
    } catch (error) {
      console.error('Error deleting item:', error)
      alert('Failed to delete item')
    }
  }

  const handleDeleteOrder = async (orderId: string) => {
    if (!confirm('Are you sure you want to delete this order? This action cannot be undone.')) return

    try {
      const response = await fetch(`/api/orders/${orderId}`, {
        method: 'DELETE'
      })

      if (!response.ok) {
        const errorData = await response.json()
        throw new Error(errorData.error || 'Failed to delete order')
      }

      await fetchData()
      alert('Order deleted successfully!')
    } catch (error: any) {
      console.error('Error deleting order:', error)
      alert(`Failed to delete order: ${error.message}`)
    }
  }

  const handleDeleteMasterTable = async (tableId: string, tableNumber: number) => {
    const table = tables.find(t => t.id === tableId)

    const message = table?.is_occupied
      ? `Table ${tableNumber} is currently occupied. This will delete the master table, release all associated tables, and delete all orders. Are you sure you want to proceed?`
      : `This will delete Master Table ${tableNumber}, release all associated tables, and delete all orders. Are you sure you want to proceed?`

    if (!confirm(message)) return

    try {
      // Get all orders for this table
      const ordersResponse = await fetch(`/api/orders`)
      const allOrders = await ordersResponse.json()
      const tableOrders = allOrders.filter((o: any) => o.table_id === tableId)

      // Delete all orders
      for (const order of tableOrders) {
        await fetch(`/api/orders?id=${order.id}`, {
          method: 'DELETE'
        })
      }

      // Release all child tables
      const childTables = tables.filter(t => t.master_table_id === tableId)
      for (const childTable of childTables) {
        await fetch('/api/tables', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: childTable.id,
            is_occupied: false,
            master_table_id: null
          })
        })
      }

      // Delete the master table
      const response = await fetch(`/api/tables?id=${tableId}`, {
        method: 'DELETE'
      })

      if (!response.ok) throw new Error('Failed to delete table')

      await fetchData()
      alert(`Master Table ${tableNumber} deleted successfully! All associated tables have been released.`)
    } catch (error) {
      console.error('Error deleting master table:', error)
      alert('Failed to delete master table')
    }
  }

  const handleDeleteTable = async (tableId: string, tableNumber: number) => {
    const table = tables.find(t => t.id === tableId)
    
    const message = table?.is_occupied 
      ? `Table ${tableNumber} is currently occupied. Deleting it will also delete all associated orders. Are you sure you want to proceed?`
      : `Are you sure you want to delete Table ${tableNumber}? This action cannot be undone.`

    if (!confirm(message)) return

    try {
      const response = await fetch(`/api/tables?id=${tableId}`, {
        method: 'DELETE'
      })

      if (!response.ok) throw new Error('Failed to delete table')

      await fetchData()
      alert(`Table ${tableNumber} deleted successfully!`)
    } catch (error) {
      console.error('Error deleting table:', error)
      alert('Failed to delete table')
    }
  }

  const handleStartRepeatOrder = async (order: Order) => {
    // Each repeat session starts empty so a previous cart cannot be submitted
    // accidentally for a different order.
    setRepeatOrderCart([])
    setSelectedItemsToRepeat([])
    setSelectedTable(order.tables || null)
    setRepeatingOrder(order)

    if (order.order_type === 'Parcel' || !order.table_id) {
      setCurrentStep('repeat-order')
      return
    }
    
    // Fetch orders for this table
    try {
      const { data: tableOrdersData } = await supabase
        .from('orders')
        .select(`
          *,
          order_items (
            *,
            dishes (*)
          )
        `)
        .eq('table_id', order.table_id)
        .in('status', ['pending', 'preparing', 'ready', 'served'])
        .order('created_at', { ascending: false })
      
      setTableOrders(tableOrdersData || [])
      setCurrentStep('order-options')
    } catch (error) {
      console.error('Error fetching table orders:', error)
      alert('Failed to fetch table orders')
    }
  }

  const handleAddToRepeatOrderCart = (dish: Dish) => {
    setRepeatOrderCart(prev => {
      const existing = prev.find(item => item.dish_id === dish.id)
      if (existing) {
        return prev.map(item => 
          item.dish_id === dish.id 
            ? { ...item, quantity: item.quantity + 1 }
            : item
        )
      }
      return [...prev, { 
        dish_id: dish.id, 
        name: dish.name, 
        price: dish.price, 
        image_url: dish.image_url, 
        quantity: 1,
        dish_type: 'Normal'
      }]
    })
  }

  const handleRemoveFromRepeatOrderCart = (dishId: string) => {
    setRepeatOrderCart(prev => prev.filter(item => item.dish_id !== dishId))
  }

  const handleUpdateRepeatOrderCartQuantity = (dishId: string, delta: number) => {
    setRepeatOrderCart(prev => prev.map(item => {
      if (item.dish_id === dishId) {
        const newQuantity = Math.max(1, item.quantity + delta)
        return { ...item, quantity: newQuantity }
      }
      return item
    }))
  }

  const handleSubmitRepeatOrder = async () => {
    if (!repeatingOrder || repeatOrderCart.length === 0) {
      alert('Please add items to cart first')
      return
    }

    if (orderSubmissionLock.current) return
    orderSubmissionLock.current = true

    setSubmitting(true)
    try {
      // Add items to existing order
      for (const item of repeatOrderCart) {
        await fetch('/api/order-items', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            order_id: repeatingOrder.id,
            dish_id: item.dish_id,
            quantity: item.quantity,
            price: item.price,
            status: 'pending',
            dish_type: item.dish_type || 'Normal'
          })
        })
      }

      // Recalculate total
      const itemsResponse = await fetch(`/api/orders/${repeatingOrder.id}/items`)
      const allItems = await itemsResponse.json()
      const newTotal = allItems.reduce((sum: number, item: any) => sum + (item.price * item.quantity), 0)

      // Update order total
      await fetch(`/api/orders/${repeatingOrder.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          total_amount: newTotal
        })
      })

      // Create notification for kitchen with extra order indicator
      await supabase
        .from('notifications')
        .insert({
          user_id: user?.id,
          order_id: repeatingOrder.id,
          type: 'new_order',
          message: `🔔 EXTRA ORDER for Table ${repeatingOrder.tables?.table_number} - Additional items added`,
          is_read: false
        })

      setRepeatOrderCart([])
      setRepeatingOrder(null)
      setCurrentStep('tables')
      await fetchData()
      alert('Repeat order submitted successfully! Kitchen has been notified.')
    } catch (error) {
      console.error('Error submitting repeat order:', error)
      alert('Failed to submit repeat order')
    } finally {
      orderSubmissionLock.current = false
      setSubmitting(false)
    }
  }

  const handleViewBill = async (order: Order) => {
    try {
      // Fetch items only for the specific order
      const response = await fetch(`/api/orders/${order.id}/items`)
      if (!response.ok) throw new Error('Failed to fetch order items')
      const items = await response.json()

      // Set items and viewing bill
      setBillOrderItems(items)
      setViewingBill(order)
      setCurrentStep('bill-preview')
    } catch (error) {
      console.error('Error fetching bill:', error)
      alert('Failed to fetch bill')
    }
  }

  const generateESCPOSBill = () => {
    if (!viewingBill) return ''

    let escpos = ''

    // Initialize printer
    escpos += '\x1B\x40' // Initialize
    escpos += '\x1B\x61\x01' // Center align

    // Header - Simple without logo (thermal printers have limited graphics support)
    escpos += '\x1D\x21\x11' // Double height, double width
    escpos += 'Veg & Non-Veg\n'
    escpos += '\x1D\x21\x00' // Normal size
    escpos += '====================\n'
    escpos += '\x1B\x61\x00' // Left align
    
    // Order details
    const isMasterTable = viewingBill.tables?.is_master || false
    escpos += `Order #: ${formatOrderId(viewingBill.id)}\n`
    escpos += `Table: ${viewingBill.order_type === 'Parcel' || !viewingBill.table_id ? 'PARCEL' : `${viewingBill.tables?.table_number}${isMasterTable ? ' (M)' : ''}`}\n`
    escpos += `Date: ${new Date(viewingBill.created_at).toLocaleString()}\n`
    escpos += `Waiter: ${viewingBill.users?.name}\n`
    escpos += '====================\n'
    
    // Items
    escpos += '\x1B\x61\x01' // Center align
    escpos += 'ITEMS\n'
    escpos += '====================\n'
    escpos += '\x1B\x61\x00' // Left align
    
    billOrderItems.forEach((item) => {
      escpos += `${item.dishes?.name || item.dish?.name}\n`
      escpos += `  Qty: ${item.quantity} x ₹${item.price.toFixed(2)}\n`
      if (item.dish_type) {
        escpos += `  Type: ${item.dish_type}\n`
      }
      escpos += `  Total: ₹${(item.price * item.quantity).toFixed(2)}\n`
      escpos += '--------------------\n'
    })
    
    // Total
    escpos += '\x1B\x61\x01' // Center align
    escpos += '====================\n'
    escpos += '\x1B\x61\x00' // Left align
    escpos += '\x1D\x21\x11' // Double height, double width
    escpos += `TOTAL: ₹${viewingBill.total_amount.toFixed(2)}\n`
    escpos += '\x1D\x21\x00' // Normal size
    escpos += '====================\n'
    escpos += '\x1B\x61\x01' // Center align
    escpos += 'Thank you for dining!\n'
    escpos += '====================\n'
    escpos += 'Developed by onethynk techmedia\n'
    escpos += '====================\n'
    escpos += '\n' // Blank line at the end for proper printing
    
    // Cut paper
    escpos += '\x1D\x56\x00' // Cut paper
    
    return escpos
  }

  const handleThermalPrint = async () => {
    if (!viewingBill) return
    
    playClickSound()
    playPrintSound()
    
    try {
      // Group items by dish name and combine quantities
      const groupedItems: { [key: string]: { name: string, qty: number, total: number, isExtra: boolean } } = {}
      billOrderItems.forEach((item: any) => {
        const name = item.dishes?.name || item.dish?.name || 'Unknown'
        const qty = item.quantity
        const price = (item.dishes?.price || item.dish?.price || item.price || 0)
        const total = price * qty
        const isExtra = item.order_type === 'Extra' || item.item_type === 'Extra'
        
        if (!groupedItems[name]) {
          groupedItems[name] = { name, qty: 0, total: 0, isExtra: false }
        }
        groupedItems[name].qty += qty
        groupedItems[name].total += total
        if (isExtra) {
          groupedItems[name].isExtra = true
        }
      })

      // Generate items list for bill
      const itemsList = Object.values(groupedItems).map((item: any) => {
        const displayName = item.isExtra ? `${item.name} (E)` : item.name
        const itemName = displayName.length > 20 ? displayName.substring(0, 19) + '.' : displayName
        return `<div style="display: flex; font-size: 9px; margin: 2px 0;">
  <span style="flex: 2;">${itemName}</span>
  <span style="flex: 1; text-align: right;">${item.qty}</span>
  <span style="flex: 1; text-align: right;">${item.total.toFixed(2)}</span>
</div>`
      }).join('')

      // Generate properly formatted plain text bill content for thermal printer
      // 58mm paper width = approximately 32-35 characters per line
      const isMasterTable = viewingBill.tables?.is_master || false
      const plainText = `
<div style="text-align: center; margin-bottom: 8px;">
  <img src="/dhole-patil.png" alt="Logo" style="width: 150px; height: auto; margin: 0 auto; display: block;" />
  <div style="font-size: 12px; font-weight: bold; color: #000; margin-top: 4px;">Veg & Non-Veg</div>
</div>
<div style="border-top: 1px dashed #000; margin: 4px 0;"></div>
<div style="text-align: center; font-size: 10px; margin-bottom: 4px; font-weight: bold; color: #000;">
  <div>New Gunjalwadi Road</div>
  <div>Gunjalwadi Sangamner</div>
  <div>PHONE: +91 9371967595</div>
  <div>GSTIN: 29ABCDE1234F1Z5</div>
</div>
<div style="border-top: 1px dashed #000; margin: 4px 0;"></div>
<div style="text-align: center; font-size: 12px; font-weight: 900; margin: 4px 0; color: #000;">BILL / INVOICE</div>
<div style="border-top: 1px dashed #000; margin: 4px 0;"></div>
<div style="margin: 4px 0; font-size: 10px; font-weight: bold; color: #000;">
  <div style="display: flex; justify-content: space-between;">
    <span>BILL NO:</span>
    <span>${formatOrderId(viewingBill.id)}</span>
  </div>
  <div style="display: flex; justify-content: space-between;">
    <span>DATE:</span>
    <span>${new Date().toLocaleDateString()}</span>
  </div>
  <div style="display: flex; justify-content: space-between;">
    <span>TIME:</span>
    <span>${new Date().toLocaleTimeString()}</span>
  </div>
  <div style="display: flex; justify-content: space-between;">
    <span>TABLE:</span>
    <span>${viewingBill.order_type === 'Parcel' || !viewingBill.table_id ? 'PARCEL' : `${viewingBill.tables?.table_number}${isMasterTable ? ' (M)' : ''}`}</span>
  </div>
  <div style="display: flex; justify-content: space-between;">
    <span>WAITER:</span>
    <span>${viewingBill.users?.name}</span>
  </div>
  <div style="display: flex; justify-content: space-between;">
    <span>CUSTOMER:</span>
    <span>${viewingBill.customer_name || 'GUEST'}</span>
  </div>
  <div style="display: flex; justify-content: space-between;">
    <span>PAYMENT:</span>
    <span>${(viewingBill as any).payment_type?.toUpperCase() || 'CASH'}</span>
  </div>
</div>
<div style="border-top: 1px dashed #000; margin: 4px 0;"></div>
<div style="font-size: 10px; font-weight: 900; margin: 4px 0; color: #000;">ITEM DETAILS</div>
<div style="border-top: 1px dashed #000; margin: 4px 0;"></div>
<div style="display: flex; font-size: 9px; font-weight: 900; margin-bottom: 2px; color: #000;">
  <span style="flex: 2;">ITEM</span>
  <span style="flex: 1; text-align: right;">QTY</span>
  <span style="flex: 1; text-align: right;">AMT</span>
</div>
<div style="border-top: 1px dashed #000; margin: 2px 0;"></div>
${itemsList}
<div style="border-top: 1px dashed #000; margin: 4px 0;"></div>
<div style="border-top: 2px solid #000; margin: 6px 0;"></div>
<div style="text-align: center; font-size: 14px; font-weight: 900; color: #000; margin: 4px 0;">
  GRAND TOTAL: RS${viewingBill.total_amount.toFixed(2)}
</div>
<div style="border-top: 2px solid #000; margin: 6px 0;"></div>
<div style="text-align: center; font-size: 10px; margin: 4px 0; font-weight: bold; color: #000;">
  <div>THANK YOU FOR DINING!</div>
  <div>VISIT US AGAIN</div>
</div>
<div style="border-top: 1px dashed #000; margin: 4px 0;"></div>
<div style="text-align: center; font-size: 8px; font-weight: 900; color: #000; margin: 4px 0;">
  DEVELOPED BY ONETHYNK TECHMEDIA
</div>
<div style="border-top: 1px dashed #000; margin: 4px 0;"></div>
`
      
      console.log('Bill content generated')

      // Silent print - no popups
      await printSilently('', plainText)

      // Update order status to completed after printing
      const updateOrderStatus = async () => {
        try {
          await fetch(`/api/orders/${viewingBill.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'completed' })
          })

          // If this is a master table, release all associated tables
          if (viewingBill.tables?.is_master) {
            // Mark master table as not occupied
            await fetch('/api/tables', {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                id: viewingBill.table_id,
                is_occupied: false
              })
            })

            // Release all child tables
            const childTables = tables.filter(t => t.master_table_id === viewingBill.table_id)
            for (const childTable of childTables) {
              await fetch('/api/tables', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  id: childTable.id,
                  is_occupied: false,
                  master_table_id: null
                })
              })
            }

            // Remove master status from the table
            await fetch('/api/tables', {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                id: viewingBill.table_id,
                is_master: false
              })
            })
          } else {
            // Regular table - just mark as not occupied
            await fetch('/api/tables', {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                id: viewingBill.table_id,
                is_occupied: false
              })
            })
          }

          // Refresh orders
          fetchData()
          playSuccessSound()

          // Close bill preview and go back to tables
          setCurrentStep('tables')
          setSelectedTable(null)
          setViewingBill(null)
          setBillOrderItems([])
        } catch (error) {
          console.error('Error updating order status:', error)
        }
      }

      updateOrderStatus()
    } catch (error) {
      console.error('Printing failed:', error)
      // Silently fail - no alert
    }
  }

  const handleInitializeTables = async () => {
    if (!confirm('This will create 8 tables (Table 1-8) with 4 seats each. Continue?')) return

    try {
      const response = await fetch('/api/tables', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initialize: true })
      })

      if (!response.ok) throw new Error('Failed to initialize tables')

      await fetchData()
      alert('Tables initialized successfully!')
    } catch (error) {
      console.error('Error initializing tables:', error)
      alert('Failed to initialize tables')
    }
  }

  const filteredDishes = dishes.filter(dish => {
    const categoryMatch = selectedCategory === 'all' || dish.category === selectedCategory
    const foodTypeMatch = selectedFoodType === 'all' || dish.food_type === selectedFoodType
    const query = dishSearchTerm.trim().toLowerCase()
    const searchMatch = !query || [dish.name, dish.marathi_name, dish.category, dish.description]
      .filter(Boolean)
      .some(value => value!.toLowerCase().includes(query))
    return categoryMatch && foodTypeMatch && searchMatch
  })

  const categories = ['all', 'Starters', 'Main Course', 'Bread', 'Sides', 'Desserts', 'Beverages']

  if (loading) {
    return (
      <div className="min-h-screen bg-amber-50 flex items-center justify-center">
        <div className="text-2xl font-bold text-gray-900">
          Loading...
        </div>
      </div>
    )
  }

  return (
    <>
      <DPKLoader
        duration={2500}
        onComplete={() => setShowLoader(false)}
      />

      {!showLoader && (
        <div className={`min-h-screen bg-amber-50 pb-20 ${currentStep === 'active-orders' ? 'pt-0 mt-0' : ''}`}>
      {/* Header - Hide on active-orders page */}
      {currentStep !== 'active-orders' && (
        <nav className="bg-white shadow-sm sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center py-4">
            <div className="flex items-center gap-4">
              {/* Hamburger Menu */}
              <button onClick={() => playClickSound()} className="text-gray-900 hover:text-gray-900 transition-colors">
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
              {/* Restaurant Logo and Title */}
              <div className="flex items-center gap-2">
                <div>
                  <h1 className="text-lg font-bold text-gray-900">Dhole Patil Khanawal</h1>
                  <p className="text-sm text-gray-900">Staff Portal</p>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-4">
              {/* Online Status */}
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 bg-amber-500 rounded-full animate-pulse"></span>
                <span className="text-gray-900 text-sm font-medium">Online</span>
              </div>
              <DashboardRefreshButton
                onRefresh={() => { playClickSound(); return fetchData() }}
                className="p-2 rounded-xl bg-amber-100 text-amber-900 hover:bg-amber-200 transition-colors"
              />
              {/* Language Selector */}
              <GoogleTranslate variant="white" />
              {/* User Profile */}
              <div className="relative profile-dropdown-container">
                <button
                  onClick={() => { playClickSound(); setShowProfileDropdown(!showProfileDropdown) }}
                  className="w-10 h-10 bg-amber-100 rounded-full flex items-center justify-center hover:bg-amber-200 transition-colors"
                >
                  <span className="text-gray-900 font-bold text-sm">{user?.name?.charAt(0) || 'W'}</span>
                </button>

                {/* Profile Dropdown */}
                {showProfileDropdown && (
                  <div className="absolute right-0 mt-2 w-48 bg-white rounded-xl shadow-xl border-2 border-amber-200 z-50">
                    <div className="p-4 border-b border-amber-200">
                      <p className="text-xs text-gray-900 font-medium mb-1">Waiter</p>
                      <p className="text-sm font-bold text-gray-900">{user?.name || 'Waiter'}</p>
                    </div>
                    <div className="p-2">
                      <button
                        onClick={() => {
                          playClickSound()
                          // Clear session cookies
                          document.cookie = 'hotel_session=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT'
                          document.cookie = 'hotel_role=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT'
                          document.cookie = 'hotel_user_id=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT'
                          document.cookie = 'hotel_user_name=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT'
                          router.push('/dpk')
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 text-sm text-gray-900 hover:bg-amber-50 rounded-lg transition-colors"
                      >
                        <LogOut className="w-4 h-4" />
                        Logout
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
          {/* Table number search stays out of the way while searching the menu. */}
          {!(currentStep === 'dishes' && isDishSearchActive) && <div className="pb-4">
            <div className=" border border-brown-200 rounded-xl px-4 py-3 flex items-center justify-between">
              <div className="flex items-center gap-2 flex-1">
                <svg className="w-5 h-5 text-amber-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                <input
                  type="text"
                  placeholder="Search table number..."
                  className="flex-1 outline-none text-sm text-gray-900 bg-transparent"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>
              {searchTerm && (
                <button
                  onClick={() => { playClickSound(); setSearchTerm('') }}
                  className="text-amber-400 hover:text-gray-900 transition-colors"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              )}
            </div>
          </div>}
        </div>
      </nav>
      )}

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Step 1: Tables Selection */}
        {currentStep === 'tables' && (
          <div>
            <div className="mb-6 rounded-2xl border-2 border-[#DEB887] bg-white p-4 shadow-sm">
              <div className="flex items-start gap-3">
                <div className={`mt-0.5 flex h-10 w-10 items-center justify-center rounded-full ${gpsStatus === 'tracking' ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-800'}`}>
                  {gpsStatus === 'tracking' ? <Navigation className="h-5 w-5" /> : <MapPin className="h-5 w-5" />}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-[#5D3A1A]">GPS Attendance</p>
                  <p className={`mt-1 text-sm ${gpsStatus === 'tracking' ? 'text-green-700' : 'text-gray-600'}`}>{gpsMessage}</p>
                  {todayAttendance ? (
                    <div className="mt-3 flex flex-wrap gap-3 text-sm">
                      <span className="rounded-full bg-[#F5F5DC] px-3 py-1 font-semibold text-[#6B3E26]">Status: {todayAttendance.check_out_at || todayAttendance.check_out ? 'Checked out' : 'Working'}</span>
                      <span className="rounded-full bg-[#F5F5DC] px-3 py-1 text-[#6B3E26]">In: {todayAttendance.check_in_at ? new Date(todayAttendance.check_in_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : todayAttendance.check_in || '-'}</span>
                      <span className="rounded-full bg-[#F5F5DC] px-3 py-1 text-[#6B3E26]">Out: {todayAttendance.check_out_at ? new Date(todayAttendance.check_out_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : todayAttendance.check_out || '-'}</span>
                    </div>
                  ) : (
                    <p className="mt-2 text-sm text-gray-500">Today&apos;s attendance status will appear after GPS tracking starts.</p>
                  )}
                </div>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-3 mb-6">
              <button
                onClick={() => { playClickSound(); setOrderType('Normal'); setSelectedTable(null) }}
                className="flex-1 rounded-xl bg-[#5D3A1A] px-5 py-3 text-left font-semibold text-white"
              >
                Dine In <span className="block text-sm font-normal text-white/80">Select a table below</span>
              </button>
              <button
                onClick={() => {
                  playClickSound()
                  setOrderType('Parcel')
                  setSelectedTable(null)
                  setCart([])
                  setCurrentStep('dishes')
                }}
                className="flex-1 rounded-xl border-2 border-[#8B4513] bg-white px-5 py-3 text-left font-semibold text-[#5D3A1A] hover:bg-amber-50"
              >
                Parcel <span className="block text-sm font-normal text-gray-600">Create a takeaway order</span>
              </button>
            </div>
            {/* Summary Cards */}
            <div className="grid grid-cols-4 gap-2 sm:gap-3 mb-6">
              <div className="bg-white rounded-xl p-3 sm:p-4 shadow-sm border border-amber-200 flex flex-col items-center justify-center">
                <span className="text-xs text-gray-900 font-medium mb-1">Total</span>
                <div className="text-3xl sm:text-4xl font-bold text-gray-900">{tables.length}</div>
              </div>
              <div className="bg-white rounded-xl p-3 sm:p-4 shadow-sm border border-amber-200 flex flex-col items-center justify-center">
                <span className="text-xs text-gray-900 font-medium mb-1">Available</span>
                <div className="text-3xl sm:text-4xl font-bold text-gray-900">{tables.filter(t => !t.is_occupied).length}</div>
              </div>
              <div className="bg-white rounded-xl p-3 sm:p-4 shadow-sm border border-amber-200 flex flex-col items-center justify-center">
                <span className="text-xs text-gray-900 font-medium mb-1">Occupied</span>
                <div className="text-3xl sm:text-4xl font-bold text-gray-900">{tables.filter(t => t.is_occupied).length}</div>
              </div>
              <div className="bg-white rounded-xl p-3 sm:p-4 shadow-sm border border-amber-200 flex flex-col items-center justify-center">
                <span className="text-xs text-gray-900 font-medium mb-1">Pending</span>
                <div className="text-3xl sm:text-4xl font-bold text-gray-900">{orders.filter(o => o.status === 'pending').length}</div>
              </div>
            </div>

            {/* Filter Buttons */}
            <div className="flex gap-2 overflow-x-auto pb-2 mb-4">
              <button
                onClick={() => { playClickSound(); setTableFilter('all') }}
                className={`px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-colors ${
                  tableFilter === 'all'
                    ? 'bg-amber-900 text-white'
                    : 'bg-white text-gray-900 border border-amber-200'
                }`}
              >
                All Tables
              </button>
              <button
                onClick={() => { playClickSound(); setTableFilter('available') }}
                className={`px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap flex items-center gap-2 transition-colors ${
                  tableFilter === 'available'
                    ? 'bg-amber-900 text-white'
                    : 'bg-white text-gray-900 border border-amber-200'
                }`}
              >
                <span className="w-2 h-2 bg-amber-500 rounded-full"></span>
                Available
              </button>
              <button
                onClick={() => { playClickSound(); setTableFilter('occupied') }}
                className={`px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap flex items-center gap-2 transition-colors ${
                  tableFilter === 'occupied'
                    ? 'bg-amber-900 text-white'
                    : 'bg-white text-gray-900 border border-amber-200'
                }`}
              >
                <span className="w-2 h-2 bg-amber-500 rounded-full"></span>
                Occupied
              </button>
              <button
                onClick={() => { playClickSound(); setTableFilter('pending') }}
                className={`px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap flex items-center gap-2 transition-colors ${
                  tableFilter === 'pending'
                    ? 'bg-amber-900 text-white'
                    : 'bg-white text-gray-900 border border-amber-200'
                }`}
              >
                <span className="w-2 h-2 bg-amber-500 rounded-full"></span>
                Pending
              </button>
              <button
                onClick={() => { playClickSound(); setTableFilter('preparing') }}
                className={`px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap flex items-center gap-2 transition-colors ${
                  tableFilter === 'preparing'
                    ? 'bg-amber-900 text-white'
                    : 'bg-white text-gray-900 border border-amber-200'
                }`}
              >
                <span className="w-2 h-2 bg-amber-500 rounded-full"></span>
                Preparing
              </button>
              <button
                onClick={() => { playClickSound(); setTableFilter('ready') }}
                className={`px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap flex items-center gap-2 transition-colors ${
                  tableFilter === 'ready'
                    ? 'bg-amber-900 text-white'
                    : 'bg-white text-gray-900 border border-amber-200'
                }`}
              >
                <span className="w-2 h-2 bg-amber-500 rounded-full"></span>
                Ready
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
              {tables
                .filter(t => !t.master_table_id && !t.is_master)
                .filter(table => {
                  // Filter by table number search
                  if (searchTerm && !table.table_number.toString().includes(searchTerm)) {
                    return false
                  }

                  // Filter by status
                  if (tableFilter === 'all') return true
                  if (tableFilter === 'available') return !table.is_occupied
                  if (tableFilter === 'occupied') return table.is_occupied

                  // For pending, preparing and ready, check if table has orders with that status
                  const tableOrders = orders.filter(o => o.table_id === table.id)
                  if (tableFilter === 'pending') return tableOrders.some(o => o.status === 'pending')
                  if (tableFilter === 'preparing') return tableOrders.some(o => o.status === 'preparing')
                  if (tableFilter === 'ready') return tableOrders.some(o => o.status === 'ready')

                  return true
                })
                .map((table) => (
                <div
                  key={table.id}
                  className={`p-5 sm:p-6 rounded-2xl shadow-lg hover:shadow-2xl transition-all duration-300 transform hover:-translate-y-1 text-left relative border-2 ${
                    table.is_occupied
                      ? 'border-amber-200 bg-amber-100 cursor-not-allowed opacity-75'
                      : 'border-amber-200 bg-white hover:border-amber-300 hover:shadow-amber-100 cursor-pointer'
                  }`}
                >
                  <button
                    onClick={() => { playClickSound(); handleTableSelect(table) }}
                    disabled={table.is_occupied}
                    className="w-full text-left"
                  >
                    <div className="flex justify-between items-start mb-4">
                      <div className={`p-3 sm:p-4 rounded-xl ${
                        table.is_occupied
                          ? 'bg-amber-100'
                          : 'bg-amber-100'
                      }`}>
                        <Users className={`w-6 h-6 sm:w-7 sm:h-7 ${table.is_occupied ? 'text-gray-900' : 'text-gray-900'}`} />
                      </div>
                      <span className={`px-3 py-1.5 rounded-full text-xs font-bold shadow-sm ${
                        table.is_occupied
                          ? 'bg-amber-900 text-white'
                          : 'bg-amber-900 text-white'
                      }`}>
                        {table.is_occupied ? 'Occupied' : 'Available'}
                      </span>
                    </div>
                    <h3 className="text-xl sm:text-2xl font-bold text-gray-900 mb-2">
                      Table {table.table_number}
                    </h3>
                    <p className="text-sm font-medium text-gray-900 mb-1">
                      {table.capacity} seats
                    </p>
                    {table.is_occupied && (
                      <p className="text-xs text-gray-900 font-semibold mt-3 flex items-center gap-1">
                        <span className="w-2 h-2 bg-amber-500 rounded-full animate-pulse"></span>
                        Currently occupied
                      </p>
                    )}
                  </button>
                </div>
              ))}
            </div>

            {/* Master Tables Section */}
            {tables.filter(t => t.is_master).length > 0 && (
              <div className="mt-12" id="master-tables-section">
                <h3 className="text-2xl sm:text-3xl font-bold text-gray-900 mb-6 flex items-center gap-3">
                  <span className="bg-amber-900 p-2 rounded-xl">
                    <Crown className="w-6 h-6 text-white" />
                  </span>
                  Master Tables
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
                  {tables
                    .filter(t => t.is_master)
                    .filter(table => {
                      // Filter by table number search
                      if (searchTerm && !table.table_number.toString().includes(searchTerm)) {
                        return false
                      }

                      // Filter by status
                      if (tableFilter === 'all') return true
                      if (tableFilter === 'available') return !table.is_occupied
                      if (tableFilter === 'occupied') return table.is_occupied

                      // For pending, preparing and ready, check if table has orders with that status
                      const tableOrders = orders.filter(o => o.table_id === table.id)
                      if (tableFilter === 'pending') return tableOrders.some(o => o.status === 'pending')
                      if (tableFilter === 'preparing') return tableOrders.some(o => o.status === 'preparing')
                      if (tableFilter === 'ready') return tableOrders.some(o => o.status === 'ready')

                      return true
                    })
                    .map((table) => (
                <div
                  key={table.id}
                  className="p-5 sm:p-6 rounded-2xl border-2 border-amber-200 bg-amber-50 shadow-lg hover:shadow-2xl transition-all duration-300 transform hover:-translate-y-1 text-left relative cursor-pointer"
                >
                  <button
                    onClick={() => { playClickSound(); handleTableSelect(table) }}
                    className="w-full text-left"
                  >
                    <div className="flex justify-between items-start mb-4">
                      <div className="bg-amber-200 p-3 sm:p-4 rounded-xl">
                        <Crown className="w-6 h-6 sm:w-7 sm:h-7 text-gray-900" />
                      </div>
                      <span className="px-3 py-1.5 rounded-full text-xs font-bold bg-amber-900 text-white shadow-sm">
                        Master
                      </span>
                    </div>
                    <h3 className="text-xl sm:text-2xl font-bold text-gray-900 mb-2">
                      Table {table.table_number} (M)
                    </h3>
                    <p className="text-sm font-medium text-gray-900 mb-1">
                      {table.capacity} seats
                    </p>
                    <p className="text-sm text-gray-900 font-semibold mt-2">
                      {tables.filter(t => t.master_table_id === table.id).length} {tables.filter(t => t.master_table_id === table.id).length === 1 ? 'table' : 'tables'} combined
                    </p>
                  </button>
                </div>
              ))}
                </div>
              </div>
            )}

            {/* My Active Orders - Removed from tables page, now only accessible via Active Orders button */}
          </div>
        )}

        {/* Order Options Step */}
        {currentStep === 'order-options' && selectedTable && (
          <div className="max-w-4xl mx-auto">
            <div className="mb-8">
              <h2 className="text-3xl sm:text-4xl font-bold text-gray-900 mb-2 flex items-center gap-3">
                <span className="bg-amber-900 p-3 rounded-xl">
                  <Users className="w-7 h-7 text-white" />
                </span>
                Table {selectedTable.table_number} - Order Options
              </h2>
              <p className="text-gray-900 ml-14">Choose how you want to proceed with this table</p>
            </div>

            {/* Order Options Buttons */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 mb-6">
              <button
                onClick={() => { playClickSound(); handleNewOrder() }}
                className="bg-white rounded-2xl shadow-lg p-4 border-2 border-amber-200 hover:border-amber-300 hover:shadow-2xl transition-all duration-300 transform hover:-translate-y-1 group"
              >
                <div className="flex flex-col items-center gap-2">
                  <div className="bg-amber-100 w-12 h-12 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform duration-300">
                    <Plus className="w-6 h-6 text-gray-900" />
                  </div>
                  <div className="text-center">
                    <h3 className="text-sm font-bold text-gray-900 mb-1">New Order</h3>
                    <p className="text-xs text-gray-900">Start a fresh order</p>
                  </div>
                </div>
              </button>

              <button
                onClick={() => { playClickSound(); handleViewPreviousOrders() }}
                className="bg-white rounded-2xl shadow-lg p-4 border-2 border-amber-200 hover:border-amber-300 hover:shadow-2xl transition-all duration-300 transform hover:-translate-y-1 group"
              >
                <div className="flex flex-col items-center gap-2">
                  <div className="bg-amber-100 w-12 h-12 rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform duration-300">
                    <History className="w-6 h-6 text-gray-900" />
                  </div>
                  <div className="text-center">
                    <h3 className="text-sm font-bold text-gray-900 mb-1">Repeat Order</h3>
                    <p className="text-xs text-gray-900">Copy from previous orders</p>
                  </div>
                </div>
              </button>
            </div>

            {/* Current Active Orders */}
            {tableOrders.length > 0 && (
              <div className="bg-white rounded-2xl shadow-xl p-6 border-2 border-amber-200 mt-8">
                <h3 className="text-xl font-bold text-gray-900 mb-4 flex items-center gap-2">
                  <span className="bg-amber-900 p-2 rounded-xl">
                    <Clock className="w-5 h-5 text-white" />
                  </span>
                  Current Orders ({tableOrders.length})
                </h3>
                {(() => {
                  // Group orders by customer
                  const customerGroups = tableOrders.reduce((acc: any, order: any) => {
                    const customerName = order.customer_name || 'Guest'
                    if (!acc[customerName]) {
                      acc[customerName] = {
                        customer: customerName,
                        orders: []
                      }
                    }
                    acc[customerName].orders.push(order)
                    return acc
                  }, {})
                  
                  return Object.values(customerGroups).map((group: any) => {
                    // Combine all items from all orders for this customer
                    const allItems: { [key: string]: { name: string, qty: number } } = {}
                    group.orders.forEach((order: any) => {
                      order.order_items?.forEach((item: any) => {
                        const name = item.dishes?.name || item.dish?.name || 'Unknown'
                        const qty = item.quantity
                        if (!allItems[name]) {
                          allItems[name] = { name, qty: 0 }
                        }
                        allItems[name].qty += qty
                      })
                    })
                    
                    const totalAmount = group.orders.reduce((sum: number, o: any) => sum + o.total_amount, 0)
                    const primaryOrder = group.orders[0]
                    
                    return (
                      <div key={group.customer} className="p-4 bg-amber-50 rounded-xl mb-3 last:mb-0">
                        <div className="flex justify-between items-start mb-3">
                          <div>
                            <p className="font-bold text-gray-900">Customer: {group.customer}</p>
                            <p className="text-sm text-gray-900">{group.orders.length} order{group.orders.length > 1 ? 's' : ''}</p>
                          </div>
                          <span className={`px-2 py-1 rounded-full text-xs font-bold ${
                            primaryOrder.status === 'pending' ? 'bg-amber-100 text-gray-900' :
                            primaryOrder.status === 'preparing' ? 'bg-amber-100 text-gray-900' :
                            primaryOrder.status === 'ready' ? 'bg-[#F5F5DC] text-[#5D3A1A]' :
                            primaryOrder.status === 'served' ? 'bg-white border-2 border-amber-900 text-gray-900' :
                            'bg-amber-100 text-gray-900'
                          }`}>
                            {primaryOrder.status}
                          </span>
                        </div>
                        <div className="space-y-2">
                          {Object.values(allItems).map((item: any, index: number) => (
                            <div key={index} className="flex justify-between items-center text-sm">
                              <span className="text-gray-900 font-medium">{item.name}</span>
                              <span className="text-[#8B4513] font-bold">{item.qty}x</span>
                            </div>
                          ))}
                        </div>
                        <div className="mt-3 pt-3 border-t border-amber-200 flex justify-between items-center">
                          <button
                            onClick={() => { playClickSound(); handleViewBill(primaryOrder) }}
                            className="text-sm text-[#8B4513] font-semibold hover:underline"
                          >
                            View Bill
                          </button>
                          <p className="font-bold text-gray-900">₹{totalAmount.toFixed(2)}</p>
                        </div>
                      </div>
                    )
                  })
                })()}
              </div>
            )}
          </div>
        )}

        {/* Previous Orders Step */}
        {currentStep === 'previous-orders' && selectedTable && (
          <div className="max-w-4xl mx-auto">
            <div className="mb-8">
              <h2 className="text-3xl font-bold text-gray-900 mb-2">
                Previous Orders - Table {selectedTable.table_number}
              </h2>
              <p className="text-gray-900">Select an order to repeat or view details</p>
            </div>

            {tableOrders.length === 0 ? (
              <div className="bg-white rounded-2xl shadow-xl p-12 text-center">
                <History className="w-16 h-16 text-amber-300 mx-auto mb-4" />
                <h3 className="text-xl font-bold text-gray-900 mb-2">No Previous Orders</h3>
                <p className="text-gray-900 mb-6">This table doesn't have any active orders yet.</p>
                <button
                  onClick={() => { playClickSound(); handleNewOrder() }}
                  className="flex items-center gap-2 bg-[#5D3A1A] text-white px-6 py-3 rounded-xl font-semibold hover:bg-[#8B4513] transition-all duration-300 mx-auto"
                >
                  <Plus className="w-5 h-5" />
                  Start New Order
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {(() => {
                  // Group orders by customer
                  const customerGroups = tableOrders.reduce((acc: any, order: any) => {
                    const customerName = order.customer_name || 'Guest'
                    if (!acc[customerName]) {
                      acc[customerName] = {
                        customer: customerName,
                        orders: []
                      }
                    }
                    acc[customerName].orders.push(order)
                    return acc
                  }, {})
                  
                  return Object.values(customerGroups).map((group: any) => {
                    // Combine all items from all orders for this customer
                    const allItems: { [key: string]: { name: string, qty: number, price: number, items: any[] } } = {}
                    group.orders.forEach((order: any) => {
                      order.order_items?.forEach((item: any) => {
                        const name = item.dishes?.name || 'Unknown'
                        const qty = item.quantity
                        const price = item.price
                        if (!allItems[name]) {
                          allItems[name] = { name, qty: 0, price, items: [] }
                        }
                        allItems[name].qty += qty
                        allItems[name].items.push(item)
                      })
                    })
                    
                    const totalAmount = group.orders.reduce((sum: number, o: any) => sum + o.total_amount, 0)
                    const primaryOrder = group.orders[0]
                    
                    return (
                      <div key={group.customer} className="bg-white rounded-2xl shadow-xl overflow-hidden border-2 border-[#8B4513] hover:border-[#5D3A1A] transition-all duration-300">
                        <div className="p-6 bg-[#F5F5DC]">
                          <div className="flex justify-between items-start">
                            <div>
                              <h3 className="text-xl font-bold text-gray-900 mb-1">Customer: {group.customer}</h3>
                              <p className="text-sm text-gray-900">{group.orders.length} order{group.orders.length > 1 ? 's' : ''}</p>
                            </div>
                            <div className="text-right">
                              <p className="text-2xl font-bold text-[#5D3A1A]">
                                ₹{totalAmount.toFixed(2)}
                              </p>
                              <span className={`px-3 py-1 rounded-full text-xs font-bold ${
                                primaryOrder.status === 'pending' ? 'bg-amber-100 text-gray-900' :
                                primaryOrder.status === 'preparing' ? 'bg-amber-100 text-gray-900' :
                                primaryOrder.status === 'ready' ? 'bg-[#F5F5DC] text-[#5D3A1A]' :
                                primaryOrder.status === 'served' ? 'bg-white border-2 border-amber-900 text-gray-900' :
                                'bg-amber-100 text-gray-900'
                              }`}>
                                {primaryOrder.status}
                              </span>
                            </div>
                          </div>
                        </div>
                        
                        <div className="p-6">
                          <div className="flex justify-between items-center mb-3">
                            <h4 className="font-bold text-gray-900">Order Items:</h4>
                            <button
                              onClick={() => { playClickSound();
                                playClickSound()
                                const allItemIds = Object.values(allItems).flatMap((g: any) => g.items.map((i: any) => i.id))
                                const allSelected = allItemIds.every(id => selectedItemsToRepeat.find(i => i.id === id))
                                if (allSelected) {
                                  setSelectedItemsToRepeat(prev => prev.filter(i => !allItemIds.includes(i.id)))
                                } else {
                                  setSelectedItemsToRepeat(prev => {
                                    const newItems = Object.values(allItems).flatMap((g: any) => g.items).filter((item: any) => !prev.find(i => i.id === item.id))
                                    return [...prev, ...newItems]
                                  })
                                }
                              }}
                              className="text-sm text-[#5D3A1A] font-semibold hover:text-[#8B4513]"
                            >
                              {Object.values(allItems).every((g: any) => g.items.every((item: any) => selectedItemsToRepeat.find(i => i.id === item.id))) ? 'Deselect All' : 'Select All'}
                            </button>
                          </div>
                          <div className="space-y-2">
                            {Object.values(allItems).map((group: any, index: number) => (
                              <div 
                                key={index} 
                                className="flex items-center justify-between p-3 rounded-xl bg-amber-50"
                              >
                                <div className="flex items-center gap-3">
                                  <div className="flex items-center gap-2">
                                    <button
                                      onClick={() => { playClickSound(); playClickSound();
                                        playClickSound()
                                        // Decrease selection by 1
                                        const currentlySelected = group.items.filter((item: any) => selectedItemsToRepeat.find(i => i.id === item.id))
                                        if (currentlySelected.length > 0) {
                                          setSelectedItemsToRepeat(prev => {
                                            const itemToDeselect = currentlySelected[0]
                                            return prev.filter(i => i.id !== itemToDeselect.id)
                                          })
                                        }
                                      }}
                                      className="w-8 h-8 rounded-full bg-amber-200 hover:bg-amber-300 flex items-center justify-center font-bold text-gray-900 transition-colors"
                                      disabled={!group.items.some((item: any) => selectedItemsToRepeat.find(i => i.id === item.id))}
                                    >
                                      -
                                    </button>
                                    <span className="font-bold text-gray-900 min-w-[20px] text-center">
                                      {group.items.filter((item: any) => selectedItemsToRepeat.find(i => i.id === item.id)).length}
                                    </span>
                                    <button
                                      onClick={() => { playClickSound(); playClickSound();
                                        playClickSound()
                                        // Increase selection by 1
                                        const currentlySelected = group.items.filter((item: any) => selectedItemsToRepeat.find(i => i.id === item.id))
                                        if (currentlySelected.length < group.qty) {
                                          const itemToSelect = group.items.find((item: any) => !selectedItemsToRepeat.find(i => i.id === item.id))
                                          if (itemToSelect) {
                                            setSelectedItemsToRepeat(prev => [...prev, itemToSelect])
                                          }
                                        }
                                      }}
                                      className="w-8 h-8 rounded-full bg-[#5D3A1A] hover:bg-[#8B4513] flex items-center justify-center font-bold text-white transition-colors"
                                      disabled={group.items.every((item: any) => selectedItemsToRepeat.find(i => i.id === item.id))}
                                    >
                                      +
                                    </button>
                                  </div>
                                  {group.items[0]?.dishes?.image_url && (
                                    <img
                                      src={group.items[0].dishes.image_url}
                                      alt={group.name}
                                      className="w-12 h-12 object-cover rounded-lg"
                                    />
                                  )}
                                  <div>
                                    <p className="font-semibold text-gray-900">{group.name}</p>
                                    <p className="text-sm text-gray-900">₹{group.price.toFixed(2)} each</p>
                                  </div>
                                </div>
                                <div className="text-right">
                                  <p className="font-bold text-gray-900">{group.qty}x</p>
                                  <p className="text-sm text-gray-900 font-semibold">₹{(group.price * group.qty).toFixed(2)}</p>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>

                        {selectedItemsToRepeat.length > 0 && (
                          <div className="p-4 bg-[#F5F5DC] border-t-2 border-[#8B4513]">
                            <p className="font-semibold text-gray-900">{selectedItemsToRepeat.length} items selected</p>
                          </div>
                        )}

                        <div className="p-6 bg-[#F5F5DC] flex gap-4">
                          <button
                            onClick={() => { playClickSound(); handleRepeatOrder(primaryOrder) }}
                            className="flex-1 flex items-center justify-center gap-2 bg-[#5D3A1A] text-white px-4 py-2 rounded-lg font-semibold hover:bg-[#8B4513] transition-all duration-300 text-sm"
                          >
                            Repeat Order
                          </button>
                          <button
                            onClick={() => { playClickSound(); setCurrentStep('order-options') }}
                            className="px-4 py-2 border-2 border-amber-300 text-gray-900 rounded-lg font-semibold hover:bg-amber-50 transition-all duration-300 text-sm"
                          >
                            Back
                          </button>
                        </div>
                      </div>
                    )
                  })
                })()}
              </div>
            )}
          </div>
        )}

        {/* Step 2: Dishes Selection */}
        {currentStep === 'dishes' && (selectedTable || orderType === 'Parcel') && (
          <div>
            <div className="mb-3 sm:mb-6 bg-[#F5F5DC] rounded-2xl p-3 sm:p-4 border-2 border-[#8B4513]">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                <div>
                  <h2 className="text-xl sm:text-2xl font-bold text-gray-900 mb-1">
                    {orderType === 'Parcel' ? 'Parcel Order' : `Table ${selectedTable?.table_number}`}
                  </h2>
                  <p className="text-xs sm:text-sm text-gray-900">{orderType === 'Parcel' ? 'Takeaway order' : `${selectedTable?.capacity} seats`}</p>
                </div>
                <button
                  onClick={() => { playClickSound(); handleBackToTables() }}
                  className="flex items-center gap-1 bg-white text-[#5D3A1A] px-2 sm:px-3 py-1.5 sm:py-2 rounded-lg font-semibold hover:bg-[#FAEBD7] transition-all duration-300 border-2 border-[#8B4513] w-full sm:w-auto justify-center text-xs sm:text-sm"
                >
                  <ArrowLeft className="w-3 h-3 sm:w-4 sm:h-4" />
                  Change
                </button>
              </div>
            </div>

            <div className="mb-3 sm:mb-4">
              <label htmlFor="waiter-dish-search" className="sr-only">Search dishes</label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-amber-700" />
                <input
                  id="waiter-dish-search"
                  type="search"
                  value={dishSearchTerm}
                  onChange={(event) => {
                    setDishSearchTerm(event.target.value)
                    setIsDishSearchActive(true)
                  }}
                  onFocus={() => setIsDishSearchActive(true)}
                  placeholder="Search dishes by name..."
                  className="w-full rounded-xl border border-amber-200 bg-white py-3 pl-10 pr-11 text-sm text-gray-900 shadow-sm outline-none transition focus:border-amber-700 focus:ring-2 focus:ring-amber-200"
                />
                {(dishSearchTerm || isDishSearchActive) && (
                  <button
                    type="button"
                    onClick={() => {
                      playClickSound()
                      setDishSearchTerm('')
                      setIsDishSearchActive(false)
                    }}
                    aria-label={dishSearchTerm ? 'Clear dish search' : 'Finish dish search'}
                    className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-gray-500 transition hover:bg-amber-50 hover:text-gray-900"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>

            {!isDishSearchActive && (
              <>
                {/* Category Filter */}
                <div className="flex flex-wrap gap-1 sm:gap-2 mb-2 sm:mb-3">
                  {categories.map((category) => (
                    <button
                      key={category}
                      onClick={() => { playClickSound(); setSelectedCategory(category) }}
                      className={`px-2 sm:px-3 py-1.5 sm:py-2 rounded-lg text-xs font-semibold transition-all duration-300 ${
                        selectedCategory === category
                          ? 'bg-[#5D3A1A] text-white shadow-lg'
                          : 'bg-white text-gray-900 hover:bg-[#F5F5DC] border-2 border-amber-200'
                      }`}
                    >
                      {category === 'all' ? 'All' : category}
                    </button>
                  ))}
                </div>

                {/* Food Type Filter */}
                <div className="flex flex-wrap gap-2 mb-3 sm:mb-4">
              <button
                onClick={() => { playClickSound(); setSelectedFoodType('all') }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  selectedFoodType === 'all'
                    ? 'bg-[#5D3A1A] text-white shadow-lg'
                    : 'bg-white text-gray-900 hover:bg-[#F5F5DC] border-2 border-amber-200'
                }`}
              >
                All
              </button>
              <button
                onClick={() => { playClickSound(); setSelectedFoodType('veg') }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  selectedFoodType === 'veg'
                    ? 'bg-amber-900 text-white shadow-lg'
                    : 'bg-white text-gray-900 hover:bg-amber-50 border-2 border-amber-200'
                }`}
              >
                <div className="w-3 h-3 flex items-center justify-center border-2 border-amber-600 bg-amber-50 rounded-sm">
                  <div className="w-1.5 h-1.5 bg-amber-900 rounded-full"></div>
                </div>
                Veg
              </button>
              <button
                onClick={() => { playClickSound(); setSelectedFoodType('nonveg') }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  selectedFoodType === 'nonveg'
                    ? 'bg-amber-900 text-white shadow-lg'
                    : 'bg-white text-gray-900 hover:bg-amber-50 border-2 border-amber-200'
                }`}
              >
                <div className="w-3 h-3 flex items-center justify-center border-2 border-amber-600 bg-amber-50 rounded-sm">
                  <div className="w-1.5 h-1.5 bg-amber-900 rounded-full"></div>
                </div>
                Non-Veg
              </button>
                </div>
              </>
            )}

            {/* Customer Name Input */}
            {/* Dishes List */}
            <div className="bg-white rounded-2xl shadow-xl overflow-hidden mb-20 sm:mb-8">
              <div className="divide-y divide-gray-200 sm:hidden">
                {filteredDishes.length === 0 ? (
                  <p className="p-6 text-center text-sm text-gray-600">{dishSearchTerm ? `No dishes found for "${dishSearchTerm}".` : 'No dishes match the selected filters.'}</p>
                ) : filteredDishes.map((dish) => {
                  const selectedType = selectedDishTypes[dish.id] || 'Normal'
                  const itemCount = cart
                    .filter(item => item.dish_id === dish.id && item.dish_type === selectedType)
                    .reduce((total, item) => total + item.quantity, 0)

                  return (
                    <div key={dish.id} className="min-w-0 p-3">
                      <div className="flex min-w-0 items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex min-w-0 items-center gap-2">
                            {getFoodTypeIcon(dish.food_type)}
                            <h3 className="truncate font-bold text-sm text-gray-900">{dish.name}</h3>
                          </div>
                          <p className="mt-0.5 truncate pl-7 text-xs text-gray-600">{dish.category}</p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <span className="font-bold text-sm text-gray-900">₹{dish.price.toFixed(2)}</span>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${dish.is_available ? 'bg-amber-100 text-[#5D3A1A]' : 'bg-gray-100 text-gray-600'}`}>
                            {dish.is_available ? 'Available' : 'Unavailable'}
                          </span>
                        </div>
                      </div>
                      <div className="mt-2 flex items-center gap-2">
                        <select
                          aria-label={`Customization for ${dish.name}`}
                          value={selectedType}
                          onChange={(e) => setSelectedDishTypes({ ...selectedDishTypes, [dish.id]: e.target.value })}
                          className="h-9 min-w-0 flex-1 rounded-md border border-amber-300 bg-white px-2 text-xs text-gray-900"
                        >
                          {dishTypes.map(type => <option key={type} value={type}>{type}</option>)}
                        </select>
                        <button
                          onPointerDown={(event) => event.preventDefault()}
                          onClick={() => { playClickSound(); addToCart(dish, selectedType) }}
                          disabled={!dish.is_available}
                          aria-label={itemCount > 0 ? `${itemCount} ${dish.name} added` : `Add ${dish.name}`}
                          className={`flex h-11 min-w-[88px] shrink-0 items-center justify-center gap-1 rounded-lg border-2 px-3 text-sm font-semibold transition-colors disabled:cursor-not-allowed ${
                            !dish.is_available
                              ? 'border-amber-300 bg-amber-200 text-gray-600'
                              : itemCount > 0
                                ? 'border-[#5D3A1A] bg-white text-[#5D3A1A] hover:bg-amber-50'
                                : 'border-[#5D3A1A] bg-[#5D3A1A] text-white hover:bg-[#8B4513]'
                          }`}
                        >
                          {itemCount > 0 ? itemCount : <><Plus className="h-4 w-4" /><span>Add</span></>}
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>

              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-[#D2691E]">
                    <tr>
                      <th className="px-2 sm:px-3 py-1.5 text-left text-xs font-bold text-white uppercase">Dish</th>
                      <th className="px-2 sm:px-3 py-1.5 text-right text-xs font-bold text-white uppercase">Price</th>
                      <th className="px-2 sm:px-3 py-1.5 text-center text-xs font-bold text-white uppercase">Status</th>
                      <th className="px-2 sm:px-3 py-1.5 text-center text-xs font-bold text-white uppercase">Add</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200">
                    {filteredDishes.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-3 py-8 text-center text-sm text-gray-600">
                          {dishSearchTerm ? `No dishes found for "${dishSearchTerm}".` : 'No dishes match the selected filters.'}
                        </td>
                      </tr>
                    ) : filteredDishes.map((dish) => (
                      <tr key={dish.id} className="hover:bg-[#F5F5DC] transition-colors">
                        <td className="px-2 sm:px-3 py-2">
                          <div className="flex flex-col">
                            <div className="flex items-center gap-2">
                              {getFoodTypeIcon(dish.food_type)}
                              <h3 className="font-bold text-gray-900 text-sm">{dish.name}</h3>
                            </div>
                            <span className="text-xs text-gray-900">{dish.category}</span>
                          </div>
                        </td>
                        <td className="px-2 sm:px-3 py-2 text-right">
                          <p className="font-bold text-gray-900 text-sm">₹{dish.price.toFixed(2)}</p>
                        </td>
                        <td className="px-2 sm:px-3 py-2 text-center">
                          <div className={`w-7 h-7 rounded-full flex items-center justify-center mx-auto ${
                            dish.is_available 
                              ? 'bg-[#5D3A1A] text-white' 
                              : 'bg-amber-900 text-white'
                          }`}>
                            {dish.is_available ? (
                              <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
                                <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                              </svg>
                            ) : (
                              <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
                                <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                              </svg>
                            )}
                          </div>
                        </td>
                        <td className="px-2 sm:px-3 py-2 text-center">
                          <div className="flex items-center gap-2 justify-center">
                            {(() => {
                              const selectedType = selectedDishTypes[dish.id] || 'Normal'
                              const itemCount = cart
                                .filter(item => item.dish_id === dish.id && item.dish_type === selectedType)
                                .reduce((total, item) => total + item.quantity, 0)
                              return (
                                <>
                            <select
                              value={selectedType}
                              onChange={(e) => setSelectedDishTypes({...selectedDishTypes, [dish.id]: e.target.value})}
                              className="h-8 w-[84px] rounded-md border border-amber-300 bg-white px-1.5 text-[11px] sm:w-[92px] sm:text-xs"
                            >
                              {dishTypes.map(type => (
                                <option key={type} value={type}>{type}</option>
                              ))}
                            </select>
                            <button
                              onPointerDown={(event) => event.preventDefault()}
                              onClick={() => { playClickSound(); addToCart(dish, selectedType) }}
                              disabled={!dish.is_available}
                              aria-label={itemCount > 0 ? `${itemCount} ${dish.name} added` : `Add ${dish.name}`}
                              className={`flex h-11 min-w-[80px] items-center justify-center gap-1 rounded-lg border-2 px-3 text-sm font-semibold transition-all duration-300 ${
                                !dish.is_available
                                  ? 'bg-amber-300 text-gray-900 border-amber-300 cursor-not-allowed'
                                  : itemCount > 0
                                    ? 'bg-white text-gray-900 border-amber-900 hover:bg-amber-100'
                                    : 'bg-[#5D3A1A] text-white border-[#5D3A1A] hover:bg-[#8B4513]'
                              }`}
                            >
                              {itemCount > 0 ? itemCount : <><Plus className="h-4 w-4" /><span>Add</span></>}
                            </button>
                                </>
                              )
                            })()}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Cart Summary - Only on desktop/tablet */}
            {cart.length > 0 && (
              <div className="hidden sm:block fixed bottom-0 left-0 right-0 bg-white shadow-2xl border-t-2 border-[#8B4513] p-2 sm:p-4 z-50">
                <div className="max-w-7xl mx-auto flex flex-col sm:flex-row justify-between items-center gap-2 sm:gap-0">
                  <div className="text-center sm:text-left">
                    <p className="text-xs text-gray-900">{cart.length} items</p>
                    <p className="text-base sm:text-xl font-bold text-gray-900">
                      ₹{getCartTotal().toFixed(2)}
                    </p>
                  </div>
                  <button
                    onClick={() => { playClickSound(); setCurrentStep('cart') }}
                    className="flex items-center gap-1 sm:gap-2 bg-[#5D3A1A] text-white px-3 sm:px-6 py-2 sm:py-3 rounded-lg sm:rounded-xl font-semibold hover:bg-[#8B4513] transition-all duration-300 w-full sm:w-auto justify-center text-xs sm:text-sm"
                  >
                    <ShoppingCart className="w-3 h-3 sm:w-5 sm:h-5" />
                    <span className="hidden sm:inline">View Cart</span>
                    <span className="sm:hidden">Cart</span>
                  </button>
                </div>
              </div>
            )}

            {/* Floating Cart Button - Only on desktop/tablet when cart has items */}
            {cart.length > 0 && (
              <button
                onClick={() => { playClickSound(); setCurrentStep('cart') }}
                className="hidden sm:block fixed bottom-20 right-4 bg-[#5D3A1A] text-white p-4 rounded-full shadow-2xl hover:bg-[#8B4513] transition-all duration-300 z-50"
              >
                <ShoppingCart className="w-6 h-6" />
                <span className="absolute -top-1 -right-1 bg-red-500 text-white text-xs w-5 h-5 rounded-full flex items-center justify-center font-bold">
                  {cart.length}
                </span>
              </button>
            )}
          </div>
        )}

        {/* Step 3: Cart Review */}
        {currentStep === 'cart' && (selectedTable || orderType === 'Parcel') && (
          <div className="max-w-3xl mx-auto">
            <div className="mb-6 sm:mb-8 bg-[#F5F5DC] rounded-2xl p-4 sm:p-6 border-2 border-[#8B4513]">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                <div>
                  <h2 className="text-2xl sm:text-3xl font-bold text-gray-900 mb-1 sm:mb-2">
                    {orderType === 'Parcel' ? 'Review Parcel Order' : `Review Order - Table ${selectedTable?.table_number}`}
                  </h2>
                  <p className="text-sm sm:text-base text-gray-900">Confirm your order before sending to kitchen</p>
                </div>
                <button
                  onClick={() => { playClickSound(); handleBackToTables() }}
                  className="flex items-center gap-2 bg-white text-[#5D3A1A] px-3 sm:px-4 py-2 rounded-xl font-semibold hover:bg-[#F5F5DC] transition-all duration-300 border-2 border-[#8B4513] w-full sm:w-auto justify-center"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Change Table
                </button>
              </div>
            </div>

            <div className="bg-white rounded-2xl shadow-xl overflow-hidden mb-6">
              <div className="p-4 sm:p-6 border-b border-amber-200 bg-[#F5F5DC]">
                <h3 className="text-lg sm:text-xl font-bold text-gray-900">Order Items</h3>
              </div>

              {cart.length === 0 ? (
                <div className="p-6 sm:p-8 text-center">
                  <ShoppingCart className="w-12 h-12 sm:w-16 sm:h-16 text-amber-300 mx-auto mb-4" />
                  <p className="text-sm sm:text-base text-gray-900 font-semibold">Your cart is empty</p>
                  <button
                    onClick={() => { playClickSound(); setCurrentStep('dishes') }}
                    className="mt-4 text-[#5D3A1A] font-semibold hover:underline text-sm sm:text-base"
                  >
                    Add items to your order
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-gray-200">
                  {cart.map((item) => (
                    <div key={`${item.dish_id}-${item.dish_type}`} className="p-3 sm:p-4 flex flex-col sm:flex-row items-start sm:items-center gap-3 sm:gap-4">
                      <div className="flex-1 w-full">
                        <h4 className="font-bold text-gray-900 text-sm sm:text-base">{item.name}</h4>
                        <div className="flex items-center gap-2">
                          <p className="text-xs sm:text-sm text-gray-900">₹{item.price.toFixed(2)} each</p>
                          <span className="px-2 py-0.5 bg-[#F5F5DC] text-[#5D3A1A] text-xs font-semibold rounded-full">
                            {item.dish_type}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 w-full sm:w-auto justify-between sm:justify-start">
                        <div className="flex items-center gap-3">
                          <button
                            onClick={() => { playClickSound(); updateQuantity(item.dish_id, -1, item.dish_type || 'Normal') }}
                            className="w-8 h-8 rounded-full bg-amber-200 hover:bg-amber-300 flex items-center justify-center transition-colors"
                          >
                            <Minus className="w-4 h-4" />
                          </button>
                          <span className="w-8 text-center font-bold text-gray-900">{item.quantity}</span>
                          <button
                            onClick={() => { playClickSound(); updateQuantity(item.dish_id, 1, item.dish_type || 'Normal') }}
                            className="w-8 h-8 rounded-full bg-[#F5F5DC] hover:bg-[#DEB887] flex items-center justify-center transition-colors"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>
                        <p className="w-20 sm:w-24 text-right font-bold text-gray-900 text-sm sm:text-base">
                          ₹{(item.price * item.quantity).toFixed(2)}
                        </p>
                        <button
                          onClick={() => { playClickSound(); removeFromCart(item.dish_id, item.dish_type || 'Normal') }}
                          className="text-gray-900 hover:text-gray-900 transition-colors"
                        >
                          <X className="w-4 h-4 sm:w-5 sm:h-5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Customer Details (Optional) */}
              <div className="p-4 sm:p-6 bg-white border-t border-amber-200">
                <div className="space-y-3">
                  <div>
                    <label className="block text-sm font-semibold text-gray-900 mb-2">Customer Name (Optional)</label>
                    <input
                      type="text"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Enter customer name"
                      className="w-full px-4 py-2 border-2 border-amber-200 rounded-xl focus:border-amber-500 focus:outline-none text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-900 mb-2">Mobile Number (Optional)</label>
                    <input
                      type="tel"
                      value={customerMobile}
                      onChange={(e) => {
                        setCustomerMobile(e.target.value)
                        setCustomerProfile(null)
                        setCustomerRecognitionToast(null)
                      }}
                      placeholder="Enter mobile number"
                      className="w-full px-4 py-2 border-2 border-amber-200 rounded-xl focus:border-amber-500 focus:outline-none text-sm"
                    />
                  </div>
                  {customerRecognitionToast && (
                    <div
                      className={`rounded-xl border px-4 py-3 shadow-sm ${
                        customerRecognitionToast.type === 'new'
                          ? 'border-blue-200 bg-blue-50 text-blue-900'
                          : customerRecognitionToast.type === 'repeat'
                            ? 'border-green-200 bg-green-50 text-green-900'
                            : 'border-red-200 bg-red-50 text-red-900'
                      }`}
                      role={customerRecognitionToast.type === 'error' ? 'alert' : 'status'}
                      aria-live="polite"
                    >
                      {customerRecognitionToast.type === 'new' ? (
                        <p className="font-bold">🆕 NEW CUSTOMER!</p>
                      ) : customerRecognitionToast.type === 'repeat' ? (
                        <>
                          <p className="font-bold">⭐ REPEAT CUSTOMER!</p>
                          <p className="mt-1 text-sm">{customerRecognitionToast.name || 'Customer'}</p>
                          <p className="text-sm">Total Previous Visits: {customerRecognitionToast.totalVisits} {customerRecognitionToast.totalVisits === 1 ? 'time' : 'times'}</p>
                        </>
                      ) : (
                        <p className="text-sm font-semibold">Could not verify customer. Please check the connection and try again.</p>
                      )}
                    </div>
                  )}
                  <div>
                    <label className="block text-sm font-semibold text-gray-900 mb-2">Order Description (Optional)</label>
                    <textarea
                      value={orderDescription}
                      onChange={(e) => setOrderDescription(e.target.value)}
                      placeholder="Enter any special instructions or description"
                      rows={2}
                      className="w-full px-4 py-2 border-2 border-amber-200 rounded-xl focus:border-amber-500 focus:outline-none text-sm resize-none"
                    />
                  </div>
                </div>
              </div>

              <div className="p-4 sm:p-6 bg-[#F5F5DC]">
                <div className="flex justify-between items-center">
                  <span className="text-lg sm:text-xl font-bold text-gray-900">Total Amount</span>
                  <span className="text-2xl sm:text-3xl font-bold text-gray-900">
                    ₹{getCartTotal().toFixed(2)}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 sm:gap-4">
              <button
                onClick={() => { playClickSound(); setCurrentStep('dishes') }}
                className="flex-1 px-4 sm:px-6 py-3 border-2 border-amber-300 text-gray-900 rounded-xl font-semibold hover:bg-amber-50 transition-all duration-300 text-sm sm:text-base"
              >
                Add More Items
              </button>
              <button
                onClick={() => { playClickSound(); submitOrder() }}
                disabled={cart.length === 0 || submitting}
                className="flex-1 px-4 sm:px-6 py-3 bg-[#5D3A1A] text-white rounded-xl font-semibold hover:bg-[#8B4513] transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed text-sm sm:text-base"
              >
                {submitting ? 'Submitting...' : 'Submit Order to Kitchen'}
              </button>
            </div>
          </div>
        )}

        {/* Step 4: Success */}
        {currentStep === 'success' && (
          <div className="max-w-md mx-auto text-center">
            <div className="bg-white rounded-2xl shadow-xl p-8">
              <div className="bg-[#F5F5DC] w-20 h-20 rounded-full flex items-center justify-center mx-auto mb-6">
                <CheckCircle className="w-10 h-10 text-[#5D3A1A]" />
              </div>
              <h2 className="text-3xl font-bold text-gray-900 mb-4">Order Submitted!</h2>
              <p className="text-gray-900 mb-6">
                Your order has been sent to the kitchen. The table is now locked until payment is completed.
              </p>
              <button
                onClick={() => { playClickSound(); setCurrentStep('tables') }}
                className="w-full px-6 py-3 bg-[#5D3A1A] text-white rounded-xl font-semibold hover:bg-[#8B4513] transition-all duration-300"
              >
                Take Another Order
              </button>
            </div>
          </div>
        )}

        {/* Step 6: Alter Table */}
        {currentStep === 'alter-table' && alteringOrder && (
          <div className="max-w-3xl mx-auto">
            <div className="mb-6 sm:mb-8 bg-amber-100 rounded-2xl p-4 sm:p-6 border-2 border-amber-200">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                <div>
                  <h2 className="text-2xl sm:text-3xl font-bold text-gray-900 mb-1 sm:mb-2">
                    Change Table for Order
                  </h2>
                  <p className="text-sm sm:text-base text-gray-900">
                    Current: Table {alteringOrder.tables?.table_number} → Select new table
                  </p>
                </div>
                <button
                  onClick={() => { playClickSound(); setCurrentStep('tables') }}
                  className="flex items-center gap-2 bg-white text-gray-900 px-3 sm:px-4 py-2 rounded-xl font-semibold hover:bg-amber-50 transition-all duration-300 border-2 border-amber-300 w-full sm:w-auto justify-center"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Cancel
                </button>
              </div>
            </div>

            <div className="mb-6">
              <h3 className="text-xl font-bold text-gray-900 mb-4">Select Available Table</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                {tables.filter(t => !t.is_occupied && t.id !== alteringOrder.table_id).map((table) => (
                  <button
                    key={table.id}
                    onClick={() => { playClickSound(); setNewTableId(table.id) }}
                    className={`p-4 sm:p-6 rounded-2xl border-2 shadow-lg hover:shadow-xl transition-all duration-300 transform hover:-translate-y-1 text-left ${
                      newTableId === table.id
                        ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-500'
                        : 'border-[#8B4513] bg-white hover:border-amber-500'
                    }`}
                  >
                    <div className="flex justify-between items-start mb-4">
                      <div className="bg-[#F5F5DC] p-2 sm:p-3 rounded-xl">
                        <Users className="w-5 h-5 sm:w-6 sm:h-6 text-[#5D3A1A]" />
                      </div>
                      <span className="px-2 sm:px-3 py-1 rounded-full text-xs font-bold bg-[#F5F5DC] text-[#5D3A1A]">
                        Available
                      </span>
                    </div>
                    <h3 className="text-lg sm:text-xl font-bold text-gray-900 mb-2">Table {table.table_number}</h3>
                    <p className="text-xs sm:text-sm font-semibold text-gray-900">Capacity: {table.capacity} seats</p>
                  </button>
                ))}
                {tables.filter(t => !t.is_occupied && t.id !== alteringOrder.table_id).length === 0 && (
                  <div className="col-span-full text-center py-12">
                    <Users className="w-16 h-16 text-amber-300 mx-auto mb-4" />
                    <p className="text-gray-900 font-semibold">No available tables to change to</p>
                  </div>
                )}
              </div>
            </div>

            <button
              onClick={() => { playClickSound(); handleAlterTable() }}
              disabled={!newTableId}
              className="w-full px-6 py-3 bg-amber-900 text-white rounded-xl font-semibold hover:bg-amber-900 transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Confirm Table Change
            </button>
          </div>
        )}

        {/* Step 7: Repeat Order */}
        {currentStep === 'repeat-order' && repeatingOrder && (
          <div className="max-w-7xl mx-auto">
            <div className="mb-6 sm:mb-8 bg-amber-100 rounded-2xl p-4 sm:p-6 border-2 border-amber-200">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                <div>
                  <h2 className="text-2xl sm:text-3xl font-bold text-gray-900 mb-1 sm:mb-2">
                    🔔 Repeat Order for Table {repeatingOrder.tables?.table_number}
                  </h2>
                  <p className="text-sm sm:text-base text-gray-900">
                    Add extra items to this order (will be shown as EXTRA ORDER to kitchen)
                  </p>
                </div>
                <button
                  onClick={() => {
                    setRepeatingOrder(null)
                    setRepeatOrderCart([])
                    setCurrentStep('tables')
                  }}
                  className="flex items-center gap-2 bg-white text-gray-900 px-3 sm:px-4 py-2 rounded-xl font-semibold hover:bg-amber-50 transition-all duration-300 border-2 border-amber-300 w-full sm:w-auto justify-center"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Cancel
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Menu Section */}
              <div className="lg:col-span-2">
                <div className="mb-6">
                  <h3 className="text-xl font-bold text-gray-900 mb-4">Menu</h3>
                  
                  {/* Category Filter */}
                  <div className="flex flex-wrap gap-2 mb-2">
                    {categories.map((category) => (
                      <button
                        key={category}
                        onClick={() => { playClickSound(); setSelectedCategory(category) }}
                        className={`px-3 py-2 rounded-lg text-xs font-semibold transition-all duration-300 ${
                          selectedCategory === category
                            ? 'bg-amber-900 text-white'
                            : 'bg-amber-100 text-gray-900 hover:bg-amber-200'
                        }`}
                      >
                        {category === 'all' ? 'All' : category}
                      </button>
                    ))}
                  </div>

                  {/* Food Type Filter */}
                  <div className="flex flex-wrap gap-2 mb-4">
                    <button
                      onClick={() => { playClickSound(); setSelectedFoodType('all') }}
                      className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all ${
                        selectedFoodType === 'all'
                          ? 'bg-amber-900 text-white'
                          : 'bg-amber-100 text-gray-900 hover:bg-amber-200'
                      }`}
                    >
                      All
                    </button>
                    <button
                      onClick={() => { playClickSound(); setSelectedFoodType('veg') }}
                      className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all ${
                        selectedFoodType === 'veg'
                          ? 'bg-amber-900 text-white'
                          : 'bg-white text-gray-900 hover:bg-amber-50 border border-amber-200'
                      }`}
                    >
                      <div className="w-3 h-3 flex items-center justify-center border-2 border-amber-600 bg-amber-50 rounded-sm">
                        <div className="w-1.5 h-1.5 bg-amber-900 rounded-full"></div>
                      </div>
                      Veg
                    </button>
                    <button
                      onClick={() => { playClickSound(); setSelectedFoodType('nonveg') }}
                      className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all ${
                        selectedFoodType === 'nonveg'
                          ? 'bg-amber-900 text-white'
                          : 'bg-white text-gray-900 hover:bg-amber-50 border border-amber-200'
                      }`}
                    >
                      <div className="w-3 h-3 flex items-center justify-center border-2 border-amber-600 bg-amber-50 rounded-sm">
                        <div className="w-1.5 h-1.5 bg-amber-900 rounded-full"></div>
                      </div>
                      Non-Veg
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {filteredDishes.map((dish) => (
                      <button
                        key={dish.id}
                        onClick={() => { playClickSound(); dish.is_available && handleAddToRepeatOrderCart(dish) }}
                        disabled={!dish.is_available}
                        className={`p-3 sm:p-4 border-2 rounded-xl transition-all duration-300 text-left relative ${
                          !dish.is_available
                            ? 'bg-amber-100 border-amber-300 cursor-not-allowed opacity-60'
                            : 'bg-white border-amber-200 hover:border-amber-500 hover:bg-amber-50'
                        }`}
                      >
                        <div className="absolute top-2 right-2">
                          <div className={`w-6 h-6 rounded-full flex items-center justify-center ${
                            dish.is_available 
                              ? 'bg-[#5D3A1A] text-white' 
                              : 'bg-amber-900 text-white'
                          }`}>
                            {dish.is_available ? (
                              <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
                                <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                              </svg>
                            ) : (
                              <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
                                <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                              </svg>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center justify-between mb-1 pr-8">
                          <div className="flex items-center gap-2">
                            {getFoodTypeIcon(dish.food_type)}
                            <h4 className="font-bold text-gray-900 text-sm">{dish.name}</h4>
                          </div>
                          <span className="text-sm font-bold text-gray-900">₹{dish.price.toFixed(2)}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <p className="text-xs text-gray-900">{dish.category}</p>
                          <div className={`flex items-center gap-1 px-2 py-1 rounded-lg ${
                            dish.is_available
                              ? 'bg-amber-100 text-gray-900'
                              : 'bg-amber-200 text-gray-900'
                          }`}>
                            <Plus className="w-3 h-3 sm:w-4 sm:h-4" />
                            <span className="text-xs font-semibold hidden sm:inline">Add</span>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Cart Section */}
              <div className="lg:col-span-1">
                <div className="bg-white rounded-2xl shadow-lg p-4 sm:p-6 border-2 border-amber-200 sticky top-24">
                  <h3 className="text-xl font-bold text-gray-900 mb-4">Extra Order Cart</h3>
                  
                  {repeatOrderCart.length === 0 ? (
                    <div className="text-center py-8">
                      <ShoppingCart className="w-12 h-12 text-amber-300 mx-auto mb-3" />
                      <p className="text-gray-900 font-semibold">Cart is empty</p>
                    </div>
                  ) : (
                    <div className="space-y-3 max-h-96 overflow-y-auto">
                      {repeatOrderCart.map((item) => (
                        <div key={item.dish_id} className="flex items-center justify-between p-3 bg-amber-50 rounded-lg border border-amber-200">
                          <div className="flex-1">
                            <h4 className="font-bold text-gray-900 text-sm">{item.name}</h4>
                            <p className="text-xs text-gray-900">₹{item.price.toFixed(2)}</p>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => { playClickSound(); playClickSound(); handleUpdateRepeatOrderCartQuantity(item.dish_id, -1) }}
                              className="w-6 h-6 bg-amber-100 text-gray-900 rounded-lg hover:bg-amber-200 transition-colors flex items-center justify-center"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="font-bold text-gray-900 w-6 text-center">{item.quantity}</span>
                            <button
                              onClick={() => { playClickSound(); playClickSound(); handleUpdateRepeatOrderCartQuantity(item.dish_id, 1) }}
                              className="w-6 h-6 bg-amber-100 text-gray-900 rounded-lg hover:bg-amber-200 transition-colors flex items-center justify-center"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                            <button
                              onClick={() => { playClickSound(); playClickSound(); handleRemoveFromRepeatOrderCart(item.dish_id) }}
                              className="ml-2 text-gray-900 hover:text-gray-900"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {repeatOrderCart.length > 0 && (
                    <div className="mt-4 pt-4 border-t border-amber-200">
                      <div className="flex justify-between items-center mb-4">
                        <span className="text-lg font-bold text-gray-900">Total</span>
                        <span className="text-2xl font-bold text-gray-900">
                          ₹{repeatOrderCart.reduce((sum, item) => sum + (item.price * item.quantity), 0).toFixed(2)}
                        </span>
                      </div>
                      <button
                        onClick={() => { playClickSound(); handleSubmitRepeatOrder() }}
                        disabled={submitting}
                        className="w-full px-6 py-3 bg-amber-900 text-white rounded-xl font-semibold hover:bg-amber-900 transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {submitting ? 'Submitting...' : 'Submit Extra Order'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Step 8: Bill Preview */}
        {currentStep === 'bill-preview' && viewingBill && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full max-h-[90vh] overflow-hidden">
              {/* Header */}
              <div className="bg-[#5D3A1A] p-6 rounded-t-2xl">
                <div className="text-center">
                  <h2 className="text-3xl font-bold text-white mb-1">DHOLE PATIL KHANAWAL</h2>
                  <p className="text-[#F5F5DC] text-sm font-semibold">Veg & Non-Veg</p>
                  <div className="mt-2 text-[#F5F5DC] text-xs space-y-1">
                    <p>123, MAIN STREET, CITY, STATE - 123456</p>
                    <p>PHONE: +91 98765 43210</p>
                    <p>GSTIN: 29ABCDE1234F1Z5</p>
                  </div>
                </div>
              </div>

              <div className="p-6 overflow-y-auto max-h-[calc(90vh-250px)]">
                {/* Bill Info */}
                <div className="border-b-2 border-dashed border-amber-300 pb-4 mb-4">
                  <div className="flex justify-between items-center mb-3">
                    <div>
                      <p className="text-xs text-gray-900 uppercase tracking-wide">Bill No</p>
                      <p className="font-bold text-gray-900">{formatOrderId(viewingBill.id)}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-gray-900 uppercase tracking-wide">Date</p>
                      <p className="font-bold text-gray-900">{new Date(viewingBill.created_at).toLocaleDateString()}</p>
                    </div>
                  </div>
                  <div className="flex justify-between items-center mb-3">
                    <div>
                      <p className="text-xs text-gray-900 uppercase tracking-wide">Table</p>
                      <p className="font-bold text-gray-900">{viewingBill.order_type === 'Parcel' || !viewingBill.table_id ? 'PARCEL' : viewingBill.tables?.table_number}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-gray-900 uppercase tracking-wide">Time</p>
                      <p className="font-bold text-gray-900">{new Date(viewingBill.created_at).toLocaleTimeString()}</p>
                    </div>
                  </div>
                  <div className="flex justify-between items-center">
                    <div>
                      <p className="text-xs text-gray-900 uppercase tracking-wide">Waiter</p>
                      <p className="font-bold text-gray-900">{viewingBill.users?.name}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-gray-900 uppercase tracking-wide">Status</p>
                      <span className={`px-2 py-1 rounded-full text-xs font-bold ${
                        viewingBill.status === 'paid' ? 'bg-[#5D3A1A] text-white' :
                        viewingBill.status === 'ready' ? 'bg-[#F5F5DC] text-[#5D3A1A]' :
                        viewingBill.status === 'preparing' ? 'bg-amber-100 text-gray-900' :
                        viewingBill.status === 'served' ? 'bg-white border-2 border-amber-900 text-gray-900' :
                        'bg-amber-100 text-gray-900'
                      }`}>
                        {viewingBill.status}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Items Table */}
                <div className="mb-4">
                  <div className="flex items-center justify-between text-xs font-bold text-gray-900 uppercase tracking-wide mb-2 pb-2 border-b border-amber-200">
                    <span className="flex-1">Item</span>
                    <span className="w-16 text-center">Qty</span>
                    <span className="w-20 text-right">Amount</span>
                  </div>
                  {billOrderItems.length === 0 ? (
                    <div className="text-center py-8 bg-amber-50 rounded-xl">
                      <ShoppingCart className="w-12 h-12 text-amber-300 mx-auto mb-3" />
                      <p className="text-gray-900">No items in this order</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {(() => {
                        // Group items by dish name
                        const groupedItems: { [key: string]: { name: string, qty: number, total: number, isExtra: boolean } } = {}
                        billOrderItems.forEach((item: any) => {
                          const name = item.dishes?.name || item.dish?.name || 'Unknown'
                          const qty = item.quantity
                          const price = item.dishes?.price || item.dish?.price || item.price || 0
                          const total = price * qty
                          const isExtra = item.order_type === 'Extra' || item.item_type === 'Extra'

                          if (!groupedItems[name]) {
                            groupedItems[name] = { name, qty: 0, total: 0, isExtra: false }
                          }
                          groupedItems[name].qty += qty
                          groupedItems[name].total += total
                          if (isExtra) {
                            groupedItems[name].isExtra = true
                          }
                        })
                        
                        return Object.values(groupedItems).map((item: any, index: number) => (
                          <div key={index} className="flex items-center justify-between py-2 border-b border-amber-100">
                            <div className="flex-1">
                              <p className="font-semibold text-gray-900 text-sm">
                                {item.isExtra ? `${item.name} (E)` : item.name}
                              </p>
                            </div>
                            <span className="w-16 text-center text-sm text-gray-900">{item.qty}</span>
                            <span className="w-20 text-right font-bold text-gray-900 text-sm">₹{item.total.toFixed(2)}</span>
                          </div>
                        ))
                      })()}
                    </div>
                  )}
                </div>

                {/* Total */}
                <div className="border-t-2 border-dashed border-amber-300 pt-4 mt-4">
                  <div className="flex justify-between items-center">
                    <span className="text-lg font-bold text-gray-900">GRAND TOTAL</span>
                    <span className="text-2xl font-bold text-[#5D3A1A]">
                      ₹{viewingBill.total_amount.toFixed(2)}
                    </span>
                  </div>
                </div>

                {/* Footer */}
                <div className="mt-6 pt-4 border-t border-amber-200 text-center">
                  <p className="text-xs text-gray-900 mb-2">Thank you for dining with us!</p>
                  <p className="text-xs text-amber-400">Visit us again soon</p>
                </div>

                {/* Action Buttons */}
                <div className="mt-6 space-y-3">
                  <button
                    onClick={() => { playClickSound(); handleThermalPrint() }}
                    className="w-full flex items-center justify-center gap-2 bg-[#5D3A1A] text-white px-6 py-3 rounded-xl font-semibold hover:bg-[#8B4513] transition-all duration-300"
                  >
                    <Printer className="w-5 h-5" />
                    Print Bill
                  </button>
                  <button
                    onClick={() => {
                      setViewingBill(null)
                      setCurrentStep('tables')
                    }}
                    className="w-full flex items-center justify-center gap-2 bg-amber-100 text-gray-900 px-6 py-3 rounded-xl font-semibold hover:bg-amber-200 transition-all duration-300"
                  >
                    <X className="w-5 h-5" />
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Order Items Modal */}
        {viewingOrderItems && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full max-h-[90vh] overflow-hidden">
              <div className="bg-amber-900 p-4 sm:p-6">
                <div className="flex justify-between items-center">
                  <div>
                    <h2 className="text-xl sm:text-2xl font-bold text-white">Order Items</h2>
                    <p className="text-amber-100 text-sm">Order #{viewingOrderItems.id.slice(0, 8)}</p>
                  </div>
                  <button
                    onClick={() => setViewingOrderItems(null)}
                    className="text-white hover:bg-white/20 p-2 rounded-lg transition-colors"
                  >
                    <X className="w-6 h-6" />
                  </button>
                </div>
              </div>

              <div className="p-4 sm:p-6 overflow-y-auto max-h-[calc(90vh-200px)]">
                {/* Current Items */}
                <div className="mb-6">
                  <h3 className="text-lg font-bold text-gray-900 mb-4">Current Items</h3>
                  {orderItems.length === 0 ? (
                    <div className="text-center py-8 bg-amber-50 rounded-xl">
                      <ShoppingCart className="w-12 h-12 text-amber-300 mx-auto mb-3" />
                      <p className="text-gray-900">No items in this order</p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {orderItems.map((item) => (
                        <div key={item.id} className="flex items-center justify-between p-4 bg-amber-50 rounded-xl border border-amber-200">
                          <div className="flex-1">
                            <h4 className="font-bold text-gray-900">{item.dishes?.name}</h4>
                            <p className="text-sm text-gray-900">Qty: {item.quantity} × ₹{item.price.toFixed(2)}</p>
                          </div>
                          <div className="flex items-center gap-3">
                            <p className="font-bold text-gray-900">₹{(item.price * item.quantity).toFixed(2)}</p>
                            <button
                              onClick={() => handleDeleteOrderItem(item.id)}
                              className="text-gray-900 hover:text-gray-900 hover:bg-amber-50 p-2 rounded-lg transition-colors"
                            >
                              <X className="w-5 h-5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Add New Items */}
                <div>
                  <h3 className="text-lg font-bold text-gray-900 mb-4">Add Items</h3>
                  
                  {/* Category Filter */}
                  <div className="flex flex-wrap gap-2 mb-2">
                    {categories.map((category) => (
                      <button
                        key={category}
                        onClick={() => { playClickSound(); setSelectedCategory(category) }}
                        className={`px-3 py-2 rounded-lg text-xs font-semibold transition-all duration-300 ${
                          selectedCategory === category
                            ? 'bg-amber-900 text-white'
                            : 'bg-amber-100 text-gray-900 hover:bg-amber-200'
                        }`}
                      >
                        {category === 'all' ? 'All Dishes' : category}
                      </button>
                    ))}
                  </div>

                  {/* Food Type Filter */}
                  <div className="flex flex-wrap gap-2 mb-4">
                    <button
                      onClick={() => { playClickSound(); setSelectedFoodType('all') }}
                      className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all ${
                        selectedFoodType === 'all'
                          ? 'bg-amber-900 text-white'
                          : 'bg-amber-100 text-gray-900 hover:bg-amber-200'
                      }`}
                    >
                      All
                    </button>
                    <button
                      onClick={() => { playClickSound(); setSelectedFoodType('veg') }}
                      className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all ${
                        selectedFoodType === 'veg'
                          ? 'bg-amber-900 text-white'
                          : 'bg-white text-gray-900 hover:bg-amber-50 border border-amber-200'
                      }`}
                    >
                      <div className="w-3 h-3 flex items-center justify-center border-2 border-amber-600 bg-amber-50 rounded-sm">
                        <div className="w-1.5 h-1.5 bg-amber-900 rounded-full"></div>
                      </div>
                      Veg
                    </button>
                    <button
                      onClick={() => { playClickSound(); setSelectedFoodType('nonveg') }}
                      className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all ${
                        selectedFoodType === 'nonveg'
                          ? 'bg-amber-900 text-white'
                          : 'bg-white text-gray-900 hover:bg-amber-50 border border-amber-200'
                      }`}
                    >
                      <div className="w-3 h-3 flex items-center justify-center border-2 border-amber-600 bg-amber-50 rounded-sm">
                        <div className="w-1.5 h-1.5 bg-amber-900 rounded-full"></div>
                      </div>
                      Non-Veg
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-64 overflow-y-auto">
                    {filteredDishes.map((dish) => (
                      <button
                        key={dish.id}
                        onClick={() => dish.is_available && handleAddItemToOrder(dish.id)}
                        disabled={addingItem || !dish.is_available}
                        className={`p-3 border-2 rounded-xl transition-all duration-300 text-left relative disabled:opacity-50 ${
                          !dish.is_available
                            ? 'bg-amber-100 border-amber-300 cursor-not-allowed'
                            : 'bg-white border-amber-200 hover:border-amber-500 hover:bg-amber-50'
                        }`}
                      >
                        <div className="absolute top-2 right-2">
                          <div className={`w-6 h-6 rounded-full flex items-center justify-center ${
                            dish.is_available 
                              ? 'bg-[#5D3A1A] text-white' 
                              : 'bg-amber-900 text-white'
                          }`}>
                            {dish.is_available ? (
                              <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
                                <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                              </svg>
                            ) : (
                              <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
                                <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                              </svg>
                            )}
                          </div>
                        </div>
                        <div className="flex justify-between items-start mb-1 pr-8">
                          <div className="flex items-center gap-2">
                            {getFoodTypeIcon(dish.food_type)}
                            <h4 className="font-bold text-gray-900 text-sm">{dish.name}</h4>
                          </div>
                          <span className="text-sm font-bold text-[#5D3A1A]">₹{dish.price.toFixed(2)}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <p className="text-xs text-gray-900">{dish.category}</p>
                          <div className={`flex items-center gap-1 px-2 py-1 rounded-lg ${
                            dish.is_available
                              ? 'bg-amber-100 text-gray-900'
                              : 'bg-amber-200 text-gray-900'
                          }`}>
                            <Plus className="w-3 h-3" />
                            <span className="text-xs font-semibold hidden sm:inline">Add</span>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Order Total */}
                <div className="mt-6 p-4 bg-[#F5F5DC] rounded-xl border-2 border-[#8B4513]">
                  <div className="flex justify-between items-center">
                    <span className="text-lg font-bold text-gray-900">Order Total</span>
                    <span className="text-2xl font-bold text-[#5D3A1A]">
                      ₹{viewingOrderItems.total_amount.toFixed(2)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Master Table Modal */}
      {showMasterTableModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 animate-slide-in">
          <div className="bg-white rounded-3xl shadow-2xl p-8 w-full max-w-2xl mx-4 max-h-[85vh] overflow-y-auto border border-amber-200">
            <div className="flex items-center gap-3 mb-6">
              <div className="bg-amber-900 p-3 rounded-xl">
                <Crown className="w-6 h-6 text-white" />
              </div>
              <h2 className="text-2xl font-bold text-gray-900">Create Master Table</h2>
            </div>
            <p className="text-gray-900 mb-6">Select 2 or more tables to combine into a master table. The first selected table will become the master.</p>
            {selectedTablesForMaster.length > 0 && (
              <div className="mb-6 p-4 bg-amber-50 rounded-xl border-2 border-amber-200">
                <p className="font-semibold text-gray-900 flex items-center gap-2">
                  <Crown className="w-4 h-4" />
                  Master Table: Table {tables.find(t => t.id === selectedTablesForMaster[0])?.table_number}
                </p>
              </div>
            )}
            <div className="space-y-3 max-h-96 overflow-y-auto">
              {tables.filter(t => !t.master_table_id && !t.is_occupied).map(table => (
                <label key={table.id} className="flex items-center p-4 border-2 border-amber-200 rounded-xl hover:border-amber-300 hover:bg-amber-50 cursor-pointer transition-all duration-200 group">
                  <input
                    type="checkbox"
                    checked={selectedTablesForMaster.includes(table.id)}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedTablesForMaster([...selectedTablesForMaster, table.id])
                      } else {
                        setSelectedTablesForMaster(selectedTablesForMaster.filter(id => id !== table.id))
                      }
                    }}
                    className="w-5 h-5 text-gray-900 rounded focus:ring-amber-500"
                  />
                  <span className="ml-3 font-semibold text-gray-900">Table {table.table_number}</span>
                  <span className="ml-3 text-gray-900">Capacity: {table.capacity}</span>
                  {selectedTablesForMaster.length > 0 && selectedTablesForMaster[0] === table.id && (
                    <span className="ml-3 px-3 py-1 bg-amber-900 text-white text-xs rounded-full font-bold shadow-sm">Master</span>
                  )}
                </label>
              ))}
              {tables.filter(t => !t.master_table_id && t.is_occupied).length > 0 && (
                <div className="space-y-3 mt-4">
                  <p className="text-sm font-semibold text-gray-900 uppercase tracking-wide">Occupied Tables</p>
                  {tables.filter(t => !t.master_table_id && t.is_occupied).map(table => (
                    <div key={table.id} className="flex items-center p-4 border-2 border-amber-200 bg-amber-50 rounded-xl opacity-60">
                      <input
                        type="checkbox"
                        disabled
                        className="w-5 h-5 text-amber-400 rounded cursor-not-allowed"
                      />
                      <span className="ml-3 font-semibold text-gray-900">Table {table.table_number}</span>
                      <span className="ml-3 text-gray-900">Capacity: {table.capacity}</span>
                      <span className="ml-3 px-3 py-1 bg-amber-900 text-white text-xs rounded-full font-bold">Occupied</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="flex gap-3 mt-8">
              <button
                onClick={() => {
                  setShowMasterTableModal(false)
                  setSelectedTablesForMaster([])
                }}
                className="flex-1 px-6 py-3 border-2 border-amber-300 text-gray-900 rounded-xl font-semibold hover:bg-amber-50 transition-all duration-200"
              >
                Cancel
              </button>
              <button
                onClick={handleCreateMasterTable}
                className="flex-1 px-6 py-3 bg-amber-900 text-white rounded-xl font-semibold hover:bg-amber-900 transition-all duration-200 shadow-lg hover:shadow-xl transform hover:scale-105"
              >
                Create Master Table
              </button>
            </div>
          </div>
        </div>
      )}

        {/* Step: Active Orders - Separate View */}
        {currentStep === 'active-orders' && (
          <div className="min-h-screen bg-gradient-to-br from-amber-50 to-amber-100 pb-0 -mt-16">
            {/* Header */}
            <div className="bg-[#5D3A1A] shadow-lg sticky top-0 z-40">
              <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
                <div className="flex justify-between items-center">
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => { playClickSound(); setCurrentStep('tables') }}
                      className="flex items-center gap-2 bg-white/20 text-white px-3 py-2 rounded-lg font-semibold hover:bg-white/30 transition-all"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      Back
                    </button>
                    <div>
                      <h1 className="text-xl sm:text-2xl font-bold text-white">Dhole Patil</h1>
                      <p className="text-[#F5F5DC] text-sm">Active Orders</p>
                    </div>
                  </div>
                  <button
                    onClick={() => { playClickSound(); fetchData() }}
                    className="flex items-center gap-2 bg-white/20 text-white px-3 py-2 rounded-lg font-semibold hover:bg-white/30 transition-all"
                  >
                    <RotateCcw className="w-4 h-4" />
                    Refresh
                  </button>
                </div>
              </div>
            </div>

            {/* Active Orders List */}
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
              {(() => {
                // Group orders by table - show only active orders (pending, preparing, ready) by this waiter
                const waiterOrders = orders.filter(o =>
                  o.waiter_id === user?.id &&
                  ['pending', 'preparing', 'ready'].includes(o.status)
                )

                const tableGroups = waiterOrders.reduce((acc, order) => {
                  const tableId = order.table_id || `parcel-${order.id}`
                  if (!acc[tableId]) {
                    acc[tableId] = {
                      table: order.tables,
                      orders: []
                    }
                  }
                  acc[tableId].orders.push(order)
                  return acc
                }, {} as any)

                const filteredGroups = Object.values(tableGroups)

                if (filteredGroups.length === 0) {
                  return (
                    <div className="text-center py-12 bg-white rounded-2xl shadow-lg">
                      <Clock className="w-16 h-16 text-amber-300 mx-auto mb-4" />
                      <p className="text-gray-900 font-semibold">No active orders found</p>
                      <button
                        onClick={() => { playClickSound(); setCurrentStep('tables') }}
                        className="mt-4 bg-[#5D3A1A] text-white px-6 py-2 rounded-lg font-semibold hover:bg-[#8B4513] transition-all"
                      >
                        Go to Tables
                      </button>
                    </div>
                  )
                }

                return (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {filteredGroups.map((group: any) => (
                      <div
                        key={group.table?.id || group.orders[0].id}
                        className="bg-white rounded-2xl shadow-lg p-4 border-2 border-amber-200 hover:border-amber-300 hover:shadow-2xl transition-all duration-300 transform hover:-translate-y-1"
                      >
                        <div className="flex justify-between items-start mb-3">
                          <div>
                            <h3 className="text-xl font-bold text-gray-900">
                              {group.table ? `Table ${group.table.table_number}` : 'Parcel Order'}
                            </h3>
                            <p className="text-sm text-gray-900">{group.table ? `${group.table.capacity} seats` : (group.orders[0].customer_name || 'Takeaway')}</p>
                          </div>
                          <span className="px-3 py-1 rounded-full text-xs font-bold bg-[#5D3A1A] text-white">
                            {group.orders.length} order{group.orders.length > 1 ? 's' : ''}
                          </span>
                        </div>

                        <div className="space-y-2">
                          {group.orders.map((order: Order) => (
                            <div key={order.id} className="p-3 bg-amber-50 rounded-lg border border-amber-200">
                              <div className="flex justify-between items-center mb-2">
                                <span className="text-xs font-bold text-gray-900">
                                  {formatOrderId(order.id)}
                                </span>
                                <span className={`px-2 py-1 rounded-full text-xs font-bold ${
                                  order.status === 'pending' ? 'bg-amber-200 text-gray-900' :
                                  order.status === 'preparing' ? 'bg-blue-200 text-gray-900' :
                                  order.status === 'ready' ? 'bg-green-200 text-gray-900' :
                                  'bg-gray-200 text-gray-900'
                                }`}>
                                  {order.status}
                                </span>
                              </div>
                              <p className="text-xs text-gray-900">
                                Items: {order.order_items?.length || 0}
                              </p>
                              <p className="text-xs text-gray-900">
                                Total: ₹{order.total_amount.toFixed(2)}
                              </p>
                              <div className="flex gap-2 mt-2">
                                <button
                                  onClick={() => { playClickSound(); handleViewBill(order) }}
                                  className="flex-1 bg-[#5D3A1A] text-white px-3 py-1.5 rounded-lg text-xs font-semibold hover:bg-[#8B4513] transition-all"
                                >
                                  View Bill
                                </button>
                                <button
                                  onClick={() => { playClickSound(); handleStartRepeatOrder(order) }}
                                  className="flex-1 bg-amber-900 text-white px-3 py-1.5 rounded-lg text-xs font-semibold hover:bg-amber-900 transition-all"
                                >
                                  Add Items
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )
              })()}
            </div>
          </div>
        )}

      {/* Bottom Navigation (WhatsApp-style) - Hide on active-orders page */}
      {currentStep !== 'active-orders' && (
        <div className="fixed bottom-0 left-0 right-0 bg-white border-t border-amber-200 px-4 py-2 z-50">
        <div className="flex justify-around items-center max-w-lg mx-auto">
          {currentStep !== 'tables' && (
            <button
              onClick={() => {
                playClickSound()
                handleBackToTables()
              }}
              className="flex flex-col items-center text-gray-900 hover:text-gray-900 transition-colors py-2 px-3"
            >
              <div className="w-10 h-10 bg-amber-100 rounded-full flex items-center justify-center mb-1">
                <ArrowLeft className="w-5 h-5" />
              </div>
              <span className="text-xs font-medium">Back</span>
            </button>
          )}
          <button
            onClick={() => { playClickSound(); fetchData() }}
            className="flex flex-col items-center text-gray-900 hover:text-gray-900 transition-colors py-2 px-3"
          >
            <div className="w-10 h-10 bg-amber-100 rounded-full flex items-center justify-center mb-1">
              <RotateCcw className="w-5 h-5" />
            </div>
            <span className="text-xs font-medium">Refresh</span>
          </button>
          <button
            onClick={() => { playClickSound(); handleViewActiveOrders() }}
            className="flex flex-col items-center text-gray-900 hover:text-gray-900 transition-colors py-2 px-3"
          >
            <div className="w-10 h-10 bg-amber-100 rounded-full flex items-center justify-center mb-1">
              <Clock className="w-5 h-5" />
            </div>
            <span className="text-xs font-medium">Active Orders</span>
          </button>
          {cart.length > 0 && currentStep === 'dishes' && (
            <button
              onClick={() => { playClickSound(); setCurrentStep('cart') }}
              className="flex flex-col items-center text-gray-900 hover:text-gray-900 transition-colors py-2 px-3 relative"
            >
              <div className="w-12 h-12 bg-[#5D3A1A] rounded-full flex items-center justify-center mb-1 shadow-lg">
                <ShoppingCart className="w-6 h-6 text-white" />
              </div>
              <span className="absolute -top-1 right-2 bg-red-500 text-white text-xs w-6 h-6 rounded-full flex items-center justify-center font-bold border-2 border-white shadow-md">
                {cart.length}
              </span>
              <span className="text-xs font-bold text-[#5D3A1A]">Cart</span>
            </button>
          )}
          <button
            onClick={() => { playClickSound(); setShowMasterTableModal(true) }}
            className="flex flex-col items-center text-gray-900 hover:text-gray-900 transition-colors py-2 px-3"
          >
            <div className="w-10 h-10 bg-amber-100 rounded-full flex items-center justify-center mb-1">
              <Crown className="w-5 h-5" />
            </div>
            <span className="text-xs font-medium">Create Master</span>
          </button>
          <button
            onClick={() => { playClickSound(); handleLogout() }}
            className="flex flex-col items-center text-gray-900 hover:text-gray-900 transition-colors py-2 px-3"
          >
            <div className="w-10 h-10 bg-amber-100 rounded-full flex items-center justify-center mb-1">
              <LogOut className="w-5 h-5" />
            </div>
            <span className="text-xs font-medium">Logout</span>
          </button>
        </div>
      </div>
      )}
    </div>
      )}
    </>
  )
}
