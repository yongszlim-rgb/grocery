-- Phase 1.5: sales history, inspected returns and refund workflow.
-- A return is submitted by Staff/Owner and only becomes refunded/restocked after Owner approval.
ALTER TABLE sales_returns ADD COLUMN status TEXT NOT NULL DEFAULT 'approved'
  CHECK (status IN ('submitted','approved','rejected'));
ALTER TABLE sales_returns ADD COLUMN approved_by TEXT REFERENCES users(id);
ALTER TABLE sales_returns ADD COLUMN approved_at TEXT;
ALTER TABLE sales_returns ADD COLUMN rejected_by TEXT REFERENCES users(id);
ALTER TABLE sales_returns ADD COLUMN rejected_at TEXT;
ALTER TABLE sales_returns ADD COLUMN rejection_reason TEXT;
ALTER TABLE sales_returns ADD COLUMN refund_reference TEXT;
ALTER TABLE sales_returns ADD COLUMN client_request_id TEXT;

-- Retain the WAC precision used when the item was originally sold, including returned lots.
ALTER TABLE inventory_lots ADD COLUMN unit_cost_microsatang INTEGER NOT NULL DEFAULT 0
  CHECK (unit_cost_microsatang >= 0);
UPDATE inventory_lots SET unit_cost_microsatang = unit_cost_satang * 10000
WHERE unit_cost_microsatang = 0;
CREATE TRIGGER IF NOT EXISTS trg_inventory_lots_cost_precision
AFTER INSERT ON inventory_lots
WHEN NEW.unit_cost_microsatang = 0 AND NEW.unit_cost_satang > 0
BEGIN
  UPDATE inventory_lots SET unit_cost_microsatang = NEW.unit_cost_satang * 10000 WHERE id = NEW.id;
END;

ALTER TABLE product_cost_history ADD COLUMN received_value_microsatang INTEGER NOT NULL DEFAULT 0
  CHECK (received_value_microsatang >= 0);
UPDATE product_cost_history SET received_value_microsatang = received_value_satang * 10000
WHERE received_value_microsatang = 0;

CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_returns_processor_request
  ON sales_returns(processed_by, client_request_id) WHERE client_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sales_returns_sale_created
  ON sales_returns(sale_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_returns_status_created
  ON sales_returns(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_return_items_sale_item
  ON sales_return_items(sale_item_id, return_id);

-- Reserve return quantities at submission so two pending requests cannot refund the same sold units.
CREATE TRIGGER IF NOT EXISTS trg_sales_return_item_quantity_guard
BEFORE INSERT ON sales_return_items
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM sale_items si
    JOIN sales_returns sr ON sr.sale_id = si.sale_id
    WHERE si.id = NEW.sale_item_id AND sr.id = NEW.return_id
  ) THEN RAISE(ABORT, 'RETURN_SALE_ITEM_MISMATCH') END;

  SELECT CASE WHEN NEW.quantity + COALESCE((
    SELECT SUM(sri.quantity)
    FROM sales_return_items sri
    JOIN sales_returns sr ON sr.id = sri.return_id
    WHERE sri.sale_item_id = NEW.sale_item_id
      AND sr.status IN ('submitted','approved')
  ), 0) > COALESCE((SELECT quantity FROM sale_items WHERE id = NEW.sale_item_id), 0)
  THEN RAISE(ABORT, 'RETURN_QUANTITY_EXCEEDED') END;
END;
