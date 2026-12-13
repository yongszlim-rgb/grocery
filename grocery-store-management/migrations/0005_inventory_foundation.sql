-- Phase 1.4-A: inventory foundation and receipt approval workflow.
-- Existing stock/lot/receipt tables are reused; this migration adds approval metadata.
ALTER TABLE goods_receipts ADD COLUMN status TEXT NOT NULL DEFAULT 'draft'
  CHECK (status IN ('draft', 'submitted', 'approved', 'rejected', 'cancelled'));
ALTER TABLE goods_receipts ADD COLUMN created_by TEXT REFERENCES users(id);
ALTER TABLE goods_receipts ADD COLUMN approved_by TEXT REFERENCES users(id);
ALTER TABLE goods_receipts ADD COLUMN approved_at TEXT;
ALTER TABLE goods_receipts ADD COLUMN rejected_by TEXT REFERENCES users(id);
ALTER TABLE goods_receipts ADD COLUMN rejected_at TEXT;
ALTER TABLE goods_receipts ADD COLUMN rejection_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_goods_receipts_status_received
  ON goods_receipts(status, received_at);
CREATE INDEX IF NOT EXISTS idx_goods_receipt_items_product
  ON goods_receipt_items(product_id, goods_receipt_id);
CREATE INDEX IF NOT EXISTS idx_inventory_lots_product_expiry_remaining
  ON inventory_lots(product_id, expiry_date, remaining_qty);
CREATE INDEX IF NOT EXISTS idx_stock_movements_created
  ON stock_movements(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_movements_lot_created
  ON stock_movements(lot_id, created_at DESC);
