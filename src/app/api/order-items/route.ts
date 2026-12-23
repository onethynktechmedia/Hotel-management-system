export const dynamic = 'force-dynamic'

import { NextRequest, NextResponse } from 'next/server'
import supabase from '@/lib/db'

export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    
    // Handle both single item and array of items
    const items = Array.isArray(body) ? body : [body]
    
    console.log('Creating order items:', items)
    
    const insertRows = items.map((item: any) => {
      const { order_id, dish_id, quantity, price, status, dish_type, item_type, special_instructions } = item

      return {
        order_id,
        dish_id,
        quantity,
        price,
        status: status ?? 'pending',
        dish_type: dish_type || 'Normal',
        ...(item_type !== undefined ? { item_type } : {}),
        ...(special_instructions !== undefined ? { special_instructions } : {})
      }
    })

    const { data: createdItems, error } = await supabase
      .from('order_items')
      .insert(insertRows)
      .select()

    if (error) {
      console.error('Supabase error for order items:', error)
      throw error
    }
    createdItems?.forEach((item: any) => { item.price = parseFloat(item.price) })
    
    // Fetch dish details for all items
    const dishIds = [...new Set(items.map((item: any) => item.dish_id))]
    const dishesMap: Record<string, any> = {}
    
    if (dishIds.length > 0) {
      const { data: dishes } = await supabase
        .from('dishes')
        .select('*')
        .in('id', dishIds)
      
      dishes?.forEach((dish: any) => {
        dishesMap[dish.id] = {
          ...dish,
          price: parseFloat(dish.price)
        }
      })
    }
    
    // Attach dish data to items
    createdItems?.forEach((item: any) => {
      item.dishes = dishesMap[item.dish_id] || null
      item.dish = dishesMap[item.dish_id] || null
    })
    
    return NextResponse.json(Array.isArray(body) ? createdItems : createdItems?.[0])
  } catch (error: any) {
    console.error('Error creating order items:', error)
    return NextResponse.json({ 
      error: 'Failed to create order items', 
      details: error?.message || String(error),
      supabaseError: error?.code || null
    }, { status: 500 })
  }
}
