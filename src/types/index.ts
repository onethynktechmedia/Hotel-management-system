export interface User {
  id: string
  email: string
  role: 'admin' | 'waiter' | 'kitchen'
  name: string
  created_at: string
}

export interface Table {
  id: string
  table_number: number
  capacity: number
  is_occupied: boolean
  is_master: boolean
  master_table_id?: string
  is_prebooked?: boolean
  prebooked_by?: string
  prebooked_time?: string
  created_at: string
}

export interface Dish {
  id: string
  name: string
  marathi_name?: string
  description: string | null
  marathi_description?: string | null
  price: number
  category: string
  image_url: string | null
  is_available: boolean
  food_type?: 'veg' | 'nonveg' | 'custom' | 'parcel'
  is_service?: boolean
  rating?: number
  offer?: string | null
  offer_discount?: number | null
  created_at: string
}

export interface Order {
  id: string
  table_id: string
  waiter_id: string
  status: 'pending' | 'confirmed' | 'preparing' | 'ready' | 'served' | 'completed' | 'paid'
  total_amount: number
  customer_name?: string
  customer_mobile?: string
  order_description?: string
  order_type?: 'Normal' | 'Repeat' | 'Extra' | 'Parcel' | 'Takeaway'
  payment_type?: 'cash' | 'upi' | 'card'
  gst_rate?: number | null
  taxable_amount?: number | null
  cgst_amount?: number | null
  sgst_amount?: number | null
  igst_amount?: number | null
  is_prebooked?: boolean
  prebooked_time?: string
  is_printed?: boolean
  created_at: string
  updated_at: string
  tables?: Table
  users?: User
  order_items?: OrderItem[]
}

export interface OrderItem {
  id: string
  order_id: string
  dish_id: string
  quantity: number
  price: number
  special_instructions: string | null
  status: 'pending' | 'preparing' | 'ready' | 'served'
  item_type?: 'Normal' | 'Extra'
  dish_type?: string
  dish?: Dish
  dishes?: Dish
}

export interface Notification {
  id: string
  user_id: string
  order_id: string
  type: 'new_order' | 'order_confirmed' | 'order_ready' | 'order_completed' | 'order_served' | 'payment_received'
  message: string
  is_read: boolean
  created_at: string
}

export interface Payment {
  id: string
  order_id: string
  amount: number
  payment_method: 'cash' | 'card' | 'upi'
  status: 'pending' | 'completed' | 'failed' | 'refunded'
  provider?: string | null
  reference_id?: string | null
  transaction_id?: string | null
  created_at: string
}

export interface CartItem {
  dish_id: string
  name: string
  price: number
  quantity: number
  image_url: string | null
  dish_type?: string
}

export interface Offer {
  id: string
  title: string
  description: string | null
  discount_percent: number
  min_order_value: number | null
  max_discount: number | null
  start_date: string
  end_date: string
  is_active: boolean
  is_promotional: boolean
  applicable_dishes: string[] | null
  created_at: string
}
