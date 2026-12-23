-- Accounting snapshots and supporting payment/receipt metadata.
-- Run in the Supabase SQL Editor before using the expanded accounting dashboard.

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(5, 2),
  ADD COLUMN IF NOT EXISTS taxable_amount NUMERIC(12, 2),
  ADD COLUMN IF NOT EXISTS cgst_amount NUMERIC(12, 2),
  ADD COLUMN IF NOT EXISTS sgst_amount NUMERIC(12, 2),
  ADD COLUMN IF NOT EXISTS igst_amount NUMERIC(12, 2),
  ADD COLUMN IF NOT EXISTS payment_type TEXT;

ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS reference TEXT,
  ADD COLUMN IF NOT EXISTS attachment_data TEXT,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'completed';

ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS provider TEXT,
  ADD COLUMN IF NOT EXISTS reference_id TEXT,
  ADD COLUMN IF NOT EXISTS transaction_id TEXT,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT UNIQUE;

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_status_check;
ALTER TABLE payments
  ADD CONSTRAINT payments_status_check
  CHECK (status IN ('pending', 'completed', 'failed', 'refunded'));

CREATE INDEX IF NOT EXISTS idx_transactions_date_type ON transactions(date, type);
CREATE INDEX IF NOT EXISTS idx_payments_order_status ON payments(order_id, status);
