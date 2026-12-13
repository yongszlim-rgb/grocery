-- Product & category catalog indexes and the default piece unit.
CREATE INDEX IF NOT EXISTS idx_categories_active_name ON categories(is_active, name);
CREATE INDEX IF NOT EXISTS idx_products_name ON products(name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_products_code_name ON products(product_code, name);
CREATE INDEX IF NOT EXISTS idx_product_barcodes_product ON product_barcodes(product_id);
INSERT OR IGNORE INTO units (id, name, abbreviation) VALUES ('unit-piece', 'ชิ้น', 'ชิ้น');
