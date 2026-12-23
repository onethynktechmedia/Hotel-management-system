import supabase from '@/lib/db'

export function calculateInclusiveGst(totalAmount: number, gstRate: number) {
  const total = Number.isFinite(totalAmount) && totalAmount > 0 ? totalAmount : 0
  const rate = Number.isFinite(gstRate) && gstRate >= 0 ? gstRate : 0
  const gstAmount = rate ? Math.round((total * rate / (100 + rate) + Number.EPSILON) * 100) / 100 : 0
  const taxableAmount = Math.round((total - gstAmount + Number.EPSILON) * 100) / 100
  const halfTax = Math.round((gstAmount / 2 + Number.EPSILON) * 100) / 100

  return {
    gst_rate: rate,
    taxable_amount: taxableAmount,
    cgst_amount: halfTax,
    sgst_amount: Math.round((gstAmount - halfTax + Number.EPSILON) * 100) / 100,
    igst_amount: 0
  }
}

export async function getConfiguredInclusiveGst(totalAmount: number) {
  const { data: settings, error } = await supabase
    .from('settings')
    .select('gst_rate')
    .order('updated_at', { ascending: false })
    .limit(1)

  if (error) throw error

  const rate = Number(settings?.[0]?.gst_rate ?? 5)
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
    throw new Error('Configured GST rate must be between 0 and 100 percent')
  }

  return calculateInclusiveGst(totalAmount, rate)
}

export async function ensureOrderPaymentRecord(orderId: string, amount: number, paymentType?: string | null) {
  const idempotencyKey = `order-paid-${orderId}`
  const { data: existingPayment, error: lookupError } = await supabase
    .from('payments')
    .select('id')
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle()

  if (lookupError) throw new Error('Apply add-accounting-fields.sql before recording order payments.')
  if (existingPayment) return

  const { data: existingPayments, error: paymentsError } = await supabase
    .from('payments')
    .select('amount, status')
    .eq('order_id', orderId)
  if (paymentsError) throw paymentsError

  const received = (existingPayments || [])
    .filter((payment: { status: string }) => payment.status === 'completed')
    .reduce((sum: number, payment: { amount: number }) => sum + (Number(payment.amount) || 0), 0)
  const due = Math.round((amount - received + Number.EPSILON) * 100) / 100
  if (due <= 0) return

  const method = String(paymentType || 'cash').toLowerCase()
  const paymentMethod = ['cash', 'card', 'upi'].includes(method) ? method : 'cash'
  const { error: insertError } = await supabase
    .from('payments')
    .insert({
      order_id: orderId,
      amount: due,
      payment_method: paymentMethod,
      status: 'completed',
      idempotency_key: idempotencyKey
    })

  if (insertError) throw new Error(`Order updated, but payment record failed: ${insertError.message}`)
}
