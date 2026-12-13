-- Phase 1.7: indexes for supplier purchase analytics and approved receipt cost reports.
CREATE INDEX IF NOT EXISTS idx_purchase_orders_created_status_supplier
  ON purchase_orders(created_at, status, supplier_id);

CREATE INDEX IF NOT EXISTS idx_goods_receipts_status_approved_supplier
  ON goods_receipts(status, approved_at, supplier_id);

CREATE INDEX IF NOT EXISTS idx_goods_receipts_po_approved_date
  ON goods_receipts(purchase_order_id, status, approved_at);

CREATE INDEX IF NOT EXISTS idx_goods_receipt_items_product_receipt_cost
  ON goods_receipt_items(product_id, goods_receipt_id, unit_cost_satang);

CREATE INDEX IF NOT EXISTS idx_purchase_order_items_po_product_cost
  ON purchase_order_items(purchase_order_id, product_id, unit_cost_satang);
