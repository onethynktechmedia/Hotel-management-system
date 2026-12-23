-- Customer preference persistence and configurable customer-category rules.
ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS preferences JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE settings
  ADD COLUMN IF NOT EXISTS customer_category_rules JSONB NOT NULL
  DEFAULT '{"regular_visits":5,"vip_visits":10,"vip_spending":5000}'::jsonb;

-- Do not remove historical customer records if pre-existing mobile duplicates
-- are present; make those records unique before applying this index.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM customers
    WHERE mobile IS NOT NULL
      AND regexp_replace(COALESCE(mobile, ''), '\D', '', 'g') <> ''
    GROUP BY CASE
      WHEN length(regexp_replace(COALESCE(mobile, ''), '\D', '', 'g')) = 12
        AND left(regexp_replace(COALESCE(mobile, ''), '\D', '', 'g'), 2) = '91'
      THEN right(regexp_replace(COALESCE(mobile, ''), '\D', '', 'g'), 10)
      ELSE regexp_replace(COALESCE(mobile, ''), '\D', '', 'g')
    END
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate normalized customer mobile numbers exist. Resolve them before applying customer intelligence.';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS customers_mobile_digits_unique_idx
  ON customers ((CASE
    WHEN length(regexp_replace(COALESCE(mobile, ''), '\D', '', 'g')) = 12
      AND left(regexp_replace(COALESCE(mobile, ''), '\D', '', 'g'), 2) = '91'
    THEN right(regexp_replace(COALESCE(mobile, ''), '\D', '', 'g'), 10)
    ELSE regexp_replace(COALESCE(mobile, ''), '\D', '', 'g')
  END))
  WHERE mobile IS NOT NULL AND regexp_replace(COALESCE(mobile, ''), '\D', '', 'g') <> '';
