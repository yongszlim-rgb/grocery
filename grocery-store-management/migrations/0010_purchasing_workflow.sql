-- Phase 1.6: Purchasing & Supplier Management.
-- PO tables already exist in the initial schema. This migration adds query indexes
-- and an atomic guard that prevents Goods Receipts from exceeding PO line quantities.

CREATE INDEX IF NOT EXISTS idx_purchase_orders_supplier_status_created
  ON purchase_orders(supplier_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_status_created
  ON purchase_orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_purchase_order_items_order_product
  ON purchase_order_items(purchase_order_id, product_id);
CREATE INDEX IF NOT EXISTS idx_goods_receipts_purchase_order_status
  ON goods_receipts(purchase_order_id, status, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_goods_receipt_items_po_item
  ON goods_receipt_items(purchase_order_item_id, goods_receipt_id);
CREATE INDEX IF NOT EXISTS idx_suppliers_active_name
  ON suppliers(is_active, name COLLATE NOCASE);

-- A PO-referenced receipt line must match its PO, product, supplier and agreed cost.
-- All draft/submitted/approved receipt quantities reserve the PO line to avoid over-receiving.
CREATE TRIGGER IF NOT EXISTS trg_goods_receipt_po_quantity_guard
BEFORE INSERT ON goods_receipt_items
WHEN NEW.purchase_order_item_id IS NOT NULL
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1
    FROM purchase_order_items poi
    JOIN goods_receipts gr ON gr.id = NEW.goods_receipt_id
    JOIN purchase_orders po ON po.id = gr.purchase_order_id
    WHERE poi.id = NEW.purchase_order_item_id
      AND poi.purchase_order_id = gr.purchase_order_id
      AND poi.product_id = NEW.product_id
      AND po.supplier_id = gr.supplier_id
      AND po.status IN ('ordered','partially_received')
      AND poi.unit_cost_satang = NEW.unit_cost_satang
  ) THEN RAISE(ABORT, 'PURCHASE_ORDER_LINE_MISMATCH') END;

  SELECT CASE WHEN NEW.received_qty + COALESCE((
    SELECT SUM(gri.received_qty)
    FROM goods_receipt_items gri
    JOIN goods_receipts gr ON gr.id = gri.goods_receipt_id
    WHERE gri.purchase_order_item_id = NEW.purchase_order_item_id
      AND gr.status IN ('draft','submitted','approved')
  ), 0) > COALESCE((
    SELECT ordered_qty - cancelled_qty
    FROM purchase_order_items
    WHERE id = NEW.purchase_order_item_id
  ), 0)
  THEN RAISE(ABORT, 'PURCHASE_ORDER_QUANTITY_EXCEEDED') END;
END;

-- Keep the same protection if a receipt draft line is edited directly at database level.
CREATE TRIGGER IF NOT EXISTS trg_goods_receipt_po_quantity_update_guard
BEFORE UPDATE OF purchase_order_item_id, product_id, received_qty, unit_cost_satang, goods_receipt_id
ON goods_receipt_items
WHEN NEW.purchase_order_item_id IS NOT NULL
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1
    FROM purchase_order_items poi
    JOIN goods_receipts gr ON gr.id = NEW.goods_receipt_id
    JOIN purchase_orders po ON po.id = gr.purchase_order_id
    WHERE poi.id = NEW.purchase_order_item_id
      AND poi.purchase_order_id = gr.purchase_order_id
      AND poi.product_id = NEW.product_id
      AND po.supplier_id = gr.supplier_id
      AND po.status IN ('ordered','partially_received')
      AND poi.unit_cost_satang = NEW.unit_cost_satang
  ) THEN RAISE(ABORT, 'PURCHASE_ORDER_LINE_MISMATCH') END;

  SELECT CASE WHEN NEW.received_qty + COALESCE((
    SELECT SUM(gri.received_qty)
    FROM goods_receipt_items gri
    JOIN goods_receipts gr ON gr.id = gri.goods_receipt_id
    WHERE gri.purchase_order_item_id = NEW.purchase_order_item_id
      AND gr.status IN ('draft','submitted','approved')
      AND gri.id <> NEW.id
  ), 0) > COALESCE((
    SELECT ordered_qty - cancelled_qty
    FROM purchase_order_items
    WHERE id = NEW.purchase_order_item_id
  ), 0)
  THEN RAISE(ABORT, 'PURCHASE_ORDER_QUANTITY_EXCEEDED') END;
END;
