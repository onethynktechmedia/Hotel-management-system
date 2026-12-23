export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import supabase from '@/lib/db'
import { ensureOrderPaymentRecord, getConfiguredInclusiveGst } from '@/lib/accounting-tax'

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const status = searchParams.get('status')
    const id = searchParams.get('id')

    // If id is provided, fetch single order with items
    if (id) {
      const { data: order, error } = await supabase
        .from('orders')
        .select(`
          *,
          tables:table_id (*),
          users:waiter_id (*)
        `)
        .eq('id', id)
        .single()

      if (error) throw error

      // Fetch order items
      const { data: items } = await supabase
        .from('order_items')
        .select('*')
        .eq('order_id', order.id)

      order.order_items = items || []

      // Fetch dish details
      const dishIds = [...new Set(order.order_items.map((item: any) => item.dish_id))]
      if (dishIds.length > 0) {
        const { data: dishes } = await supabase
          .from('dishes')
          .select('*')
          .in('id', dishIds)

        const dishesMap: Record<string, any> = {}
        dishes?.forEach((dish: any) => {
          dishesMap[dish.id] = {
            ...dish,
            price: parseFloat(dish.price)
          }
        })

        order.order_items.forEach((item: any) => {
          item.dishes = dishesMap[item.dish_id] || null
          item.dish = dishesMap[item.dish_id] || null
          item.price = parseFloat(item.price)
        })
      }

      order.total_amount = parseFloat(order.total_amount)
      return NextResponse.json(order)
    }

    // Otherwise fetch all orders
    let query = supabase
      .from('orders')
      .select(`
        *,
        tables:table_id (*),
        users:waiter_id (*)
      `)
      .order('created_at', { ascending: false })

    if (status) {
      const statuses = status.split(',')
      query = query.in('status', statuses)
    }

    const { data: orders, error } = await query

    if (error) throw error

    const orderIds = (orders || []).map((order: any) => order.id)
    const { data: items, error: itemsError } = orderIds.length
      ? await supabase.from('order_items').select('*').in('order_id', orderIds)
      : { data: [], error: null }

    if (itemsError) throw itemsError

    const dishIds = [...new Set((items || []).map((item: any) => item.dish_id).filter(Boolean))]
    const { data: dishes, error: dishesError } = dishIds.length
      ? await supabase.from('dishes').select('*').in('id', dishIds)
      : { data: [], error: null }

    if (dishesError) throw dishesError

    const dishesMap: Record<string, any> = {}
    dishes?.forEach((dish: any) => {
      dishesMap[dish.id] = { ...dish, price: parseFloat(dish.price) }
    })

    const itemsByOrder: Record<string, any[]> = {}
    items?.forEach((item: any) => {
      item.dishes = dishesMap[item.dish_id] || null
      item.dish = dishesMap[item.dish_id] || null
      item.price = parseFloat(item.price)
      ;(itemsByOrder[item.order_id] ||= []).push(item)
    })

    ;(orders || []).forEach((order: any) => {
      order.order_items = itemsByOrder[order.id] || []
      order.total_amount = parseFloat(order.total_amount)
    })

    return NextResponse.json(orders || [])
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Failed to fetch orders' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { table_id, waiter_id, status, total_amount, customer_name, customer_mobile, order_description, order_type } = body

    console.log('Creating order with:', { table_id, waiter_id, status, total_amount, customer_name, customer_mobile, order_description })

    // Build insert data - only include core columns that definitely exist
    const insertData: any = {
      table_id,
      waiter_id,
      status,
      total_amount
    }

    // Add optional fields if provided
    if (customer_name) insertData.customer_name = customer_name
    if (customer_mobile) insertData.customer_mobile = customer_mobile
    if (order_description) insertData.order_description = order_description
    if (order_type) insertData.order_type = order_type

    const { data: order, error } = await supabase
      .from('orders')
      .insert(insertData)
      .select()
      .single()

    if (error) {
      console.error('Supabase error:', error)
      throw error
    }

    order.total_amount = parseFloat(order.total_amount)
    return NextResponse.json(order)
  } catch (error: any) {
    console.error('Error creating order:', error)
    return NextResponse.json({
      error: 'Failed to create order',
      details: error?.message || String(error),
      supabaseError: error?.code || null
    }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')

    if (!id) {
      return NextResponse.json({ error: 'Order ID is required' }, { status: 400 })
    }

    // Delete notifications first
    await supabase.from('notifications').delete().eq('order_id', id)

    // Delete order items
    await supabase.from('order_items').delete().eq('order_id', id)

    // Delete the order
    await supabase.from('orders').delete().eq('id', id)

    return NextResponse.json({ success: true })
  } catch (error: any) {
    console.error('Error in DELETE request:', error)
    return NextResponse.json({ error: error.message || 'Failed to delete order' }, { status: 500 })
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json()
    const { id, status, total_amount, is_printed, payment_type } = body

    if (!id) return NextResponse.json({ error: 'Order ID is required' }, { status: 400 })

    console.log('PATCH /api/orders - Updating order:', id, 'with data:', body)

    const { data: previousOrder, error: previousOrderError } = await supabase
      .from('orders')
      .select('id, status, total_amount, payment_type, gst_rate')
      .eq('id', id)
      .maybeSingle()
    if (previousOrderError) throw previousOrderError
    if (!previousOrder) return NextResponse.json({ error: 'Order not found' }, { status: 404 })

    const updateData: any = {}
    if (status !== undefined) updateData.status = status
    if (total_amount !== undefined) updateData.total_amount = total_amount
    if (is_printed !== undefined) updateData.is_printed = is_printed
    if (payment_type !== undefined) updateData.payment_type = payment_type

    const isClosingPaidOrder = status === 'paid' && previousOrder.status !== 'paid'
    const billTotal = Number(total_amount ?? previousOrder.total_amount) || 0
    const billAmountChanged = total_amount !== undefined &&
      Number(total_amount) !== Number(previousOrder.total_amount)
    if (status === 'paid' && (isClosingPaidOrder || billAmountChanged)) {
      Object.assign(updateData, await getConfiguredInclusiveGst(billTotal))
    }

    const { data: order, error } = await supabase
      .from('orders')
      .update(updateData)
      .eq('id', id)
      .select()
      .single()

    if (error) {
      console.error('Supabase error updating order:', error)
      throw error
    }

    if (status === 'paid') {
      await ensureOrderPaymentRecord(id, Number(order.total_amount) || 0, payment_type || previousOrder.payment_type)
    }

    console.log('Order updated successfully:', order.id, 'new status:', order.status)

    order.total_amount = parseFloat(order.total_amount)
    return NextResponse.json(order)
  } catch (error: any) {
    console.error('Error updating order:', error)
    return NextResponse.json({ error: 'Failed to update order', details: error.message }, { status: 500 })
  }
}
