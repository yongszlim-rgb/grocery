-- Phase 1.4-F: POS transaction snapshots, idempotency, and safe FEFO stock decrement.
-- VAT rate is stored per sale in basis points (700 = 7.00%).
ALTER TABLE sales ADD COLUMN cash_received_satang INTEGER NOT NULL DEFAULT 0 CHECK (cash_received_satang >= 0);
ALTER TABLE sales ADD COLUMN change_satang INTEGER NOT NULL DEFAULT 0 CHECK (change_satang >= 0);
ALTER TABLE sales ADD COLUMN vat_rate_basis_points INTEGER NOT NULL DEFAULT 700 CHECK (vat_rate_basis_points >= 0 AND vat_rate_basis_points <= 10000);
ALTER TABLE sales ADD COLUMN client_request_id TEXT;

ALTER TABLE sale_items ADD COLUMN unit_cost_microsatang INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_microsatang >= 0);
ALTER TABLE sale_items ADD COLUMN vat_price_mode_snapshot TEXT NOT NULL DEFAULT 'inclusive'
  CHECK (vat_price_mode_snapshot IN ('inclusive', 'exclusive', 'exempt'));
ALTER TABLE sale_items ADD COLUMN product_code_snapshot TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_cashier_request
  ON sales(cashier_id, client_request_id) WHERE client_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sales_status_created ON sales(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sale_items_product ON sale_items(product_id, sale_id);
CREATE INDEX IF NOT EXISTS idx_payments_sale_created ON payments(sale_id, created_at);

-- A sale-out movement must always target a matching, unexpired lot with enough stock.
-- The trigger performs the decrement inside the same D1 batch transaction as the sale,
-- sale items, payment, movement and audit rows. Any failed movement aborts the whole batch.
CREATE TRIGGER IF NOT EXISTS trg_pos_sale_out_guard
BEFORE INSERT ON stock_movements
WHEN NEW.movement_type = 'sale_out'
BEGIN
  SELECT CASE WHEN NEW.lot_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM inventory_lots l
    WHERE l.id = NEW.lot_id
      AND l.product_id = NEW.product_id
      AND l.remaining_qty >= NEW.quantity
      AND (l.expiry_date IS NULL OR date(l.expiry_date) >= date('now', '+7 hours'))
  ) THEN RAISE(ABORT, 'POS_STOCK_UNAVAILABLE') END;

  UPDATE inventory_lots
  SET remaining_qty = remaining_qty - NEW.quantity
  WHERE id = NEW.lot_id AND product_id = NEW.product_id;
END;
