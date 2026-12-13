-- Phase 2.0: Financial Management & Accounting Foundation.
-- Amounts are stored as integer satang. This phase journals opening balances
-- and internal transfers. Operating cash movements continue to be read from
-- their source transactions and are mapped to financial accounts by method.

CREATE TABLE IF NOT EXISTS chart_of_accounts (
  id TEXT PRIMARY KEY,
  account_code TEXT NOT NULL UNIQUE,
  account_name TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('asset','liability','equity','revenue','contra_revenue','expense')),
  normal_balance TEXT NOT NULL CHECK (normal_balance IN ('debit','credit')),
  parent_id TEXT REFERENCES chart_of_accounts(id),
  is_system INTEGER NOT NULL DEFAULT 1 CHECK (is_system IN (0,1)),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  allow_posting INTEGER NOT NULL DEFAULT 1 CHECK (allow_posting IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

INSERT OR IGNORE INTO chart_of_accounts
  (id, account_code, account_name, account_type, normal_balance, parent_id, is_system, allow_posting)
VALUES
  ('coa-1000', '1000', 'สินทรัพย์', 'asset', 'debit', NULL, 1, 0),
  ('coa-1101', '1101', 'เงินสดหน้าร้าน', 'asset', 'debit', 'coa-1000', 1, 1),
  ('coa-1102', '1102', 'เงินฝากธนาคาร', 'asset', 'debit', 'coa-1000', 1, 1),
  ('coa-1103', '1103', 'เงินใน Wallet / QR', 'asset', 'debit', 'coa-1000', 1, 1),
  ('coa-1200', '1200', 'สินค้าคงเหลือ', 'asset', 'debit', 'coa-1000', 1, 1),
  ('coa-2000', '2000', 'หนี้สิน', 'liability', 'credit', NULL, 1, 0),
  ('coa-2101', '2101', 'เจ้าหนี้การค้า', 'liability', 'credit', 'coa-2000', 1, 1),
  ('coa-2201', '2201', 'ภาษีมูลค่าเพิ่มค้างจ่าย (เตรียมรองรับ)', 'liability', 'credit', 'coa-2000', 1, 1),
  ('coa-3000', '3000', 'ส่วนของเจ้าของ', 'equity', 'credit', NULL, 1, 0),
  ('coa-3101', '3101', 'ทุนเจ้าของ', 'equity', 'credit', 'coa-3000', 1, 1),
  ('coa-3102', '3102', 'ทุนยกมาต้นงวด', 'equity', 'credit', 'coa-3000', 1, 1),
  ('coa-4000', '4000', 'รายได้', 'revenue', 'credit', NULL, 1, 0),
  ('coa-4101', '4101', 'รายได้จากการขาย', 'revenue', 'credit', 'coa-4000', 1, 1),
  ('coa-4191', '4191', 'รับคืนสินค้า / ส่วนลดขาย', 'contra_revenue', 'debit', 'coa-4000', 1, 1),
  ('coa-5000', '5000', 'ต้นทุนขาย', 'expense', 'debit', NULL, 1, 0),
  ('coa-5101', '5101', 'ต้นทุนสินค้าที่ขาย', 'expense', 'debit', 'coa-5000', 1, 1),
  ('coa-6000', '6000', 'ค่าใช้จ่ายดำเนินงาน', 'expense', 'debit', NULL, 1, 0),
  ('coa-6101', '6101', 'ค่าใช้จ่ายดำเนินงานทั่วไป', 'expense', 'debit', 'coa-6000', 1, 1),
  ('coa-6201', '6201', 'ค่าธรรมเนียมธนาคาร', 'expense', 'debit', 'coa-6000', 1, 1);

CREATE TABLE IF NOT EXISTS financial_accounts (
  id TEXT PRIMARY KEY,
  account_name TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('cash','bank','e_wallet')),
  chart_account_id TEXT NOT NULL REFERENCES chart_of_accounts(id),
  opening_balance_date TEXT NOT NULL,
  bank_name TEXT,
  account_number_masked TEXT,
  note TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_financial_accounts_active_type
  ON financial_accounts(is_active, account_type, created_at);

CREATE TABLE IF NOT EXISTS financial_account_payment_methods (
  payment_method TEXT PRIMARY KEY CHECK (payment_method IN ('cash','bank_transfer','qr_manual')),
  financial_account_id TEXT NOT NULL REFERENCES financial_accounts(id),
  mapped_by TEXT NOT NULL REFERENCES users(id),
  mapped_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_financial_account_methods_account
  ON financial_account_payment_methods(financial_account_id);

CREATE TABLE IF NOT EXISTS journal_entries (
  id TEXT PRIMARY KEY,
  entry_number TEXT NOT NULL UNIQUE,
  entry_date TEXT NOT NULL,
  memo TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('opening_balance','account_transfer','manual_adjustment','reversal')),
  source_id TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','posted')),
  reverses_entry_id TEXT REFERENCES journal_entries(id),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  posted_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_source_unique
  ON journal_entries(source_type, source_id) WHERE source_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_journal_entries_date_status
  ON journal_entries(entry_date, status, created_at);

CREATE TABLE IF NOT EXISTS journal_lines (
  id TEXT PRIMARY KEY,
  journal_entry_id TEXT NOT NULL REFERENCES journal_entries(id),
  line_number INTEGER NOT NULL,
  chart_account_id TEXT NOT NULL REFERENCES chart_of_accounts(id),
  financial_account_id TEXT REFERENCES financial_accounts(id),
  description TEXT,
  debit_satang INTEGER NOT NULL DEFAULT 0 CHECK (debit_satang >= 0),
  credit_satang INTEGER NOT NULL DEFAULT 0 CHECK (credit_satang >= 0),
  CHECK ((debit_satang > 0 AND credit_satang = 0) OR (credit_satang > 0 AND debit_satang = 0)),
  UNIQUE(journal_entry_id, line_number)
);

CREATE INDEX IF NOT EXISTS idx_journal_lines_account_entry
  ON journal_lines(financial_account_id, journal_entry_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_chart_entry
  ON journal_lines(chart_account_id, journal_entry_id);

CREATE TRIGGER IF NOT EXISTS trg_journal_entry_validate_before_post
BEFORE UPDATE OF status ON journal_entries
WHEN OLD.status = 'draft' AND NEW.status = 'posted'
BEGIN
  SELECT CASE WHEN (SELECT COUNT(*) FROM journal_lines WHERE journal_entry_id = NEW.id) < 2
    THEN RAISE(ABORT, 'JOURNAL_ENTRY_REQUIRES_TWO_LINES') END;
  SELECT CASE WHEN COALESCE((SELECT SUM(debit_satang) FROM journal_lines WHERE journal_entry_id = NEW.id),0) <= 0
      OR COALESCE((SELECT SUM(debit_satang) FROM journal_lines WHERE journal_entry_id = NEW.id),0)
       <> COALESCE((SELECT SUM(credit_satang) FROM journal_lines WHERE journal_entry_id = NEW.id),0)
    THEN RAISE(ABORT, 'JOURNAL_ENTRY_NOT_BALANCED') END;
END;

CREATE TRIGGER IF NOT EXISTS trg_journal_line_no_insert_posted
BEFORE INSERT ON journal_lines
WHEN EXISTS (SELECT 1 FROM journal_entries WHERE id = NEW.journal_entry_id AND status = 'posted')
BEGIN
  SELECT RAISE(ABORT, 'POSTED_JOURNAL_IS_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS trg_journal_line_no_update_posted
BEFORE UPDATE ON journal_lines
WHEN EXISTS (SELECT 1 FROM journal_entries WHERE id = OLD.journal_entry_id AND status = 'posted')
BEGIN
  SELECT RAISE(ABORT, 'POSTED_JOURNAL_IS_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS trg_journal_line_no_delete_posted
BEFORE DELETE ON journal_lines
WHEN EXISTS (SELECT 1 FROM journal_entries WHERE id = OLD.journal_entry_id AND status = 'posted')
BEGIN
  SELECT RAISE(ABORT, 'POSTED_JOURNAL_IS_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS trg_journal_entry_no_rewrite_posted
BEFORE UPDATE ON journal_entries
WHEN OLD.status = 'posted'
BEGIN
  SELECT RAISE(ABORT, 'POSTED_JOURNAL_IS_IMMUTABLE');
END;

CREATE TABLE IF NOT EXISTS account_reconciliations (
  id TEXT PRIMARY KEY,
  financial_account_id TEXT NOT NULL REFERENCES financial_accounts(id),
  statement_date TEXT NOT NULL,
  statement_balance_satang INTEGER NOT NULL CHECK (statement_balance_satang >= 0),
  book_balance_satang INTEGER NOT NULL,
  difference_satang INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('matched','needs_review')),
  note TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_account_reconciliations_account_date
  ON account_reconciliations(financial_account_id, statement_date DESC);
