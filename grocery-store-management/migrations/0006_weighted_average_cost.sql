-- Phase 1.4-D: persistent moving weighted-average cost and audit history.
CREATE TABLE IF NOT EXISTS product_costs (
  product_id TEXT PRIMARY KEY REFERENCES products(id) ON DELETE RESTRICT,
  average_cost_satang INTEGER NOT NULL CHECK (average_cost_satang >= 0),
  last_updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS product_cost_history (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  quantity_before INTEGER NOT NULL CHECK (quantity_before >= 0),
  average_cost_before_satang INTEGER,
  received_quantity INTEGER NOT NULL CHECK (received_quantity > 0),
  received_value_satang INTEGER NOT NULL CHECK (received_value_satang >= 0),
  quantity_after INTEGER NOT NULL CHECK (quantity_after > 0),
  average_cost_after_satang INTEGER NOT NULL CHECK (average_cost_after_satang >= 0),
  actor_user_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_product_cost_history_product_created
  ON product_cost_history(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_product_cost_history_source
  ON product_cost_history(source_type, source_id);

-- Initialize existing products from current on-hand lots, preserving historical stock value.
INSERT OR IGNORE INTO product_costs (product_id, average_cost_satang, last_updated_at)
SELECT product_id,
       CAST(ROUND(SUM(remaining_qty * unit_cost_satang) * 1.0 / NULLIF(SUM(remaining_qty), 0)) AS INTEGER),
       strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM inventory_lots
WHERE remaining_qty > 0
GROUP BY product_id
HAVING SUM(remaining_qty) > 0;
