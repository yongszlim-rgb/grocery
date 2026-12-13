-- Phase 1.4-D precision correction: retain WAC at 1/10,000 satang.
-- Legacy satang columns remain for compatibility and display.
ALTER TABLE product_costs ADD COLUMN average_cost_microsatang INTEGER;
ALTER TABLE product_cost_history ADD COLUMN average_cost_before_microsatang INTEGER;
ALTER TABLE product_cost_history ADD COLUMN average_cost_after_microsatang INTEGER;

-- Rebuild the current exact average from the current lots once, so existing
-- installations recover precision lost by the legacy integer-satang average.
UPDATE product_costs
SET average_cost_microsatang = COALESCE(
  (
    SELECT CAST(ROUND(SUM(l.remaining_qty * l.unit_cost_satang) * 10000.0 /
                      NULLIF(SUM(l.remaining_qty), 0)) AS INTEGER)
    FROM inventory_lots l
    WHERE l.product_id = product_costs.product_id AND l.remaining_qty > 0
  ),
  average_cost_satang * 10000
);

-- Existing history rows predate fractional-satang precision; preserve their
-- recorded values while all new entries use the exact columns.
UPDATE product_cost_history
SET average_cost_before_microsatang = average_cost_before_satang * 10000
WHERE average_cost_before_satang IS NOT NULL;

UPDATE product_cost_history
SET average_cost_after_microsatang = average_cost_after_satang * 10000;
