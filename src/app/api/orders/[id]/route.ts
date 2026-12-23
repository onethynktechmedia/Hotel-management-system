export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import supabase from '@/lib/db'
import { ensureOrderPaymentRecord, getConfiguredInclusiveGst } from '@/lib/accounting-tax'

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = await context.params
    const { id } = params
    console.log('Fetching order with ID:', id)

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
    console.log('Order fetched:', order.id)

    // Fetch order items
    const { data: items, error: itemsError } = await supabase
      .from('order_items')
      .select('*')
      .eq('order_id', order.id)

    if (itemsError) throw itemsError

    order.order_items = items || []

    // Fetch dish details
    const dishIds = [...new Set(order.order_items.map((item: any) => item.dish_id))]
    console.log('Dish IDs:', dishIds)
    if (dishIds.length > 0) {
      const { data: dishes } = await supabase
        .from('dishes')
        .select('*')
        .in('id', dishIds)

      console.log('Dishes fetched:', dishes?.length)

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
    console.log('Final order with items:', order.order_items?.length)
    return NextResponse.json(order)
  } catch (error: any) {
    console.error('Error fetching order:', error)
    return NextResponse.json(
      { error: 'Failed to fetch order', details: error.message },
      { status: 500 }
    )
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = await context.params
    const { id } = params
    const body = await request.json()
    const { status, total_amount, is_printed, payment_type, customer_name, customer_mobile, order_description } = body

    const { data: previousOrder, error: previousOrderError } = await supabase
      .from('orders')
      .select('id, status, total_amount, payment_type')
      .eq('id', id)
      .maybeSingle()
    if (previousOrderError) throw previousOrderError
    if (!previousOrder) return NextResponse.json({ error: 'Order not found' }, { status: 404 })

    console.log('Updating order with ID:', id, 'with data:', body)

    const updateData: any = {}
    if (status !== undefined) updateData.status = status
    if (total_amount !== undefined) updateData.total_amount = total_amount
    if (is_printed !== undefined) updateData.is_printed = is_printed
    if (payment_type !== undefined) updateData.payment_type = payment_type
    if (customer_name !== undefined) updateData.customer_name = customer_name
    if (customer_mobile !== undefined) updateData.customer_mobile = customer_mobile
    if (order_description !== undefined) updateData.order_description = order_description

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

    if (order.total_amount) {
      order.total_amount = parseFloat(order.total_amount)
    }

    return NextResponse.json(order)
  } catch (error: any) {
    console.error('Error updating order:', error)
    return NextResponse.json(
      { error: 'Failed to update order', details: error.message },
      { status: 500 }
    )
  }
}
