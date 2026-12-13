-- Phase 1.8: indexes supporting sales, returns, payment, and inventory dashboard analytics.
CREATE INDEX IF NOT EXISTS idx_sales_status_created_dashboard
  ON sales(status, created_at);

CREATE INDEX IF NOT EXISTS idx_sales_returns_status_approved_dashboard
  ON sales_returns(status, approved_at);

CREATE INDEX IF NOT EXISTS idx_sales_return_items_return_sale_item_dashboard
  ON sales_return_items(return_id, sale_item_id);

CREATE INDEX IF NOT EXISTS idx_payments_sale_method_dashboard
  ON payments(sale_id, payment_method);

CREATE INDEX IF NOT EXISTS idx_inventory_lots_expiry_remaining_dashboard
  ON inventory_lots(expiry_date, remaining_qty, product_id);
