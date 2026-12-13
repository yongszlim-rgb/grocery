-- Phase 1.9: Expense and cash-flow management.
-- All amounts are integer satang. Entries are immutable after recording;
-- corrections are handled by voiding with a reason and creating a replacement.

CREATE TABLE IF NOT EXISTS expense_categories (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

INSERT OR IGNORE INTO expense_categories (id, code, name) VALUES
  ('expense-cat-rent', 'RENT', 'ค่าเช่าสถานที่'),
  ('expense-cat-utilities', 'UTILITIES', 'ค่าน้ำ / ค่าไฟ / สาธารณูปโภค'),
  ('expense-cat-salary', 'SALARY', 'เงินเดือน / ค่าแรง'),
  ('expense-cat-transport', 'TRANSPORT', 'ค่าขนส่ง / เดินทาง'),
  ('expense-cat-marketing', 'MARKETING', 'การตลาด / โฆษณา'),
  ('expense-cat-supplies', 'SUPPLIES', 'วัสดุสำนักงาน / ของใช้ร้าน'),
  ('expense-cat-maintenance', 'MAINTENANCE', 'ซ่อมบำรุง'),
  ('expense-cat-bank-fees', 'BANK_FEES', 'ค่าธรรมเนียมธนาคาร'),
  ('expense-cat-other', 'OTHER', 'ค่าใช้จ่ายอื่น ๆ');

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  expense_number TEXT NOT NULL UNIQUE,
  category_id TEXT NOT NULL REFERENCES expense_categories(id),
  expense_date TEXT NOT NULL,
  description TEXT NOT NULL,
  payee TEXT,
  amount_satang INTEGER NOT NULL CHECK (amount_satang > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash','bank_transfer','qr_manual')),
  reference_note TEXT,
  status TEXT NOT NULL DEFAULT 'recorded' CHECK (status IN ('recorded','voided')),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  voided_by TEXT REFERENCES users(id),
  voided_at TEXT,
  void_reason TEXT,
  client_request_id TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_expenses_client_request
  ON expenses(client_request_id) WHERE client_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_expenses_date_status
  ON expenses(expense_date, status);
CREATE INDEX IF NOT EXISTS idx_expenses_category_date
  ON expenses(category_id, expense_date, status);

-- Supplier payments already existed in the initial schema. Add lifecycle and
-- idempotency fields so recorded cash-out cannot be deleted silently.
ALTER TABLE supplier_payments ADD COLUMN status TEXT NOT NULL DEFAULT 'recorded'
  CHECK (status IN ('recorded','voided'));
ALTER TABLE supplier_payments ADD COLUMN voided_by TEXT REFERENCES users(id);
ALTER TABLE supplier_payments ADD COLUMN voided_at TEXT;
ALTER TABLE supplier_payments ADD COLUMN void_reason TEXT;
ALTER TABLE supplier_payments ADD COLUMN client_request_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_supplier_payments_client_request
  ON supplier_payments(client_request_id) WHERE client_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_supplier_payments_date_status
  ON supplier_payments(payment_date, status);
CREATE INDEX IF NOT EXISTS idx_supplier_payments_supplier_date
  ON supplier_payments(supplier_id, payment_date, status);
CREATE INDEX IF NOT EXISTS idx_supplier_payment_allocations_po
  ON supplier_payment_allocations(purchase_order_id, supplier_payment_id);
