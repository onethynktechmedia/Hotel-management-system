-- Waiter GPS attendance support
ALTER TABLE settings ADD COLUMN IF NOT EXISTS tax_rates JSONB DEFAULT '{"cgst": 5, "sgst": 5}';
ALTER TABLE settings ADD COLUMN IF NOT EXISTS printer_settings JSONB DEFAULT '{"printer_type": "thermal_58mm", "auto_print": true, "paper_size": "58mm"}';
ALTER TABLE settings ADD COLUMN IF NOT EXISTS notification_settings JSONB DEFAULT '{"new_orders": true, "low_inventory": true, "staff_changes": false}';
ALTER TABLE settings ADD COLUMN IF NOT EXISTS theme_settings JSONB DEFAULT '{"primary_color": "#6B3E26", "secondary_color": "#9A572D"}';
ALTER TABLE settings ADD COLUMN IF NOT EXISTS restaurant_latitude DOUBLE PRECISION;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS restaurant_longitude DOUBLE PRECISION;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS attendance_check_in_radius_m INTEGER DEFAULT 500;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS attendance_check_out_radius_m INTEGER DEFAULT 1000;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS attendance_out_verification_seconds INTEGER DEFAULT 300;

ALTER TABLE attendance ADD COLUMN IF NOT EXISTS waiter_id UUID;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS check_in_at TIMESTAMPTZ;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS check_out_at TIMESTAMPTZ;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS gps_status TEXT DEFAULT 'unknown';
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS last_location_at TIMESTAMPTZ;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS last_latitude DOUBLE PRECISION;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS last_longitude DOUBLE PRECISION;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS outside_since TIMESTAMPTZ;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS source TEXT DEFAULT 'manual';
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS distance_m DOUBLE PRECISION;

CREATE TABLE IF NOT EXISTS attendance_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_id UUID,
  action TEXT NOT NULL,
  old_values JSONB,
  new_values JSONB,
  changed_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS attendance_waiter_day_unique
ON attendance(waiter_id, date)
WHERE waiter_id IS NOT NULL;
