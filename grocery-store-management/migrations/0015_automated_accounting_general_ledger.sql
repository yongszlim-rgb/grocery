-- Phase 2.1: Automated Accounting & General Ledger.
-- Source transactions from the cutover date onward create immutable journals.
-- Older balances are summarized into one opening-position journal; source rows remain unchanged.

ALTER TABLE journal_entries ADD COLUMN origin_type TEXT;
ALTER TABLE journal_entries ADD COLUMN origin_id TEXT;
ALTER TABLE journal_entries ADD COLUMN related_entity_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_entries_origin_unique
  ON journal_entries(origin_type, origin_id)
  WHERE origin_type IS NOT NULL AND origin_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_journal_entries_related_date
  ON journal_entries(related_entity_id, entry_date, status);

ALTER TABLE expense_categories ADD COLUMN chart_account_id TEXT REFERENCES chart_of_accounts(id);
UPDATE expense_categories
SET chart_account_id = CASE WHEN code = 'BANK_FEES' THEN 'coa-6201' ELSE 'coa-6101' END
WHERE chart_account_id IS NULL;

INSERT OR IGNORE INTO chart_of_accounts
  (id, account_code, account_name, account_type, normal_balance, parent_id, is_system, allow_posting)
VALUES
  ('coa-1301', '1301', 'เงินจ่ายล่วงหน้า Supplier', 'asset', 'debit', 'coa-1000', 1, 1);

CREATE TABLE IF NOT EXISTS accounting_automation_settings (
  id TEXT PRIMARY KEY CHECK (id = 'default'),
  cutover_date TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

INSERT OR IGNORE INTO accounting_automation_settings (id, cutover_date, enabled)
VALUES ('default', date('now', '+7 hours'), 1);

-- Capture pre-cutover operating cash activity that Phase 2.0 showed in account balances
-- but did not journal individually. Opening-balance and internal-transfer journals already
-- exist in Phase 2.0, so they are deliberately excluded here.
CREATE VIEW phase21_opening_cash_by_chart AS
WITH cutoff AS (
  SELECT cutover_date FROM accounting_automation_settings WHERE id='default'
), source_movements AS (
  SELECT COALESCE(fa.chart_account_id,
           CASE p.payment_method WHEN 'cash' THEN 'coa-1101' WHEN 'bank_transfer' THEN 'coa-1102' ELSE 'coa-1103' END) AS chart_account_id,
         p.amount_satang AS amount_satang
  FROM payments p
  JOIN sales s ON s.id=p.sale_id
  LEFT JOIN financial_account_payment_methods m ON m.payment_method=p.payment_method
  LEFT JOIN financial_accounts fa ON fa.id=m.financial_account_id
  CROSS JOIN cutoff c
  WHERE s.status<>'voided'
    AND date(p.created_at,'+7 hours')>=COALESCE(fa.opening_balance_date,'0001-01-01')
    AND date(p.created_at,'+7 hours')<=c.cutover_date

  UNION ALL
  SELECT COALESCE(fa.chart_account_id,
           CASE r.refund_method WHEN 'cash' THEN 'coa-1101' WHEN 'bank_transfer' THEN 'coa-1102' ELSE 'coa-1103' END),
         -r.refund_total_satang
  FROM sales_returns r
  LEFT JOIN financial_account_payment_methods m ON m.payment_method=r.refund_method
  LEFT JOIN financial_accounts fa ON fa.id=m.financial_account_id
  CROSS JOIN cutoff c
  WHERE r.status='approved' AND r.approved_at IS NOT NULL
    AND date(r.approved_at,'+7 hours')>=COALESCE(fa.opening_balance_date,'0001-01-01')
    AND date(r.approved_at,'+7 hours')<=c.cutover_date

  UNION ALL
  SELECT COALESCE(fa.chart_account_id,
           CASE e.payment_method WHEN 'cash' THEN 'coa-1101' WHEN 'bank_transfer' THEN 'coa-1102' ELSE 'coa-1103' END),
         -e.amount_satang
  FROM expenses e
  LEFT JOIN financial_account_payment_methods m ON m.payment_method=e.payment_method
  LEFT JOIN financial_accounts fa ON fa.id=m.financial_account_id
  CROSS JOIN cutoff c
  WHERE e.status='recorded'
    AND date(e.expense_date)>=COALESCE(fa.opening_balance_date,'0001-01-01')
    AND date(e.expense_date)<=c.cutover_date

  UNION ALL
  SELECT COALESCE(fa.chart_account_id,
           CASE sp.payment_method WHEN 'cash' THEN 'coa-1101' WHEN 'bank_transfer' THEN 'coa-1102' ELSE 'coa-1103' END),
         -sp.amount_satang
  FROM supplier_payments sp
  LEFT JOIN financial_account_payment_methods m ON m.payment_method=sp.payment_method
  LEFT JOIN financial_accounts fa ON fa.id=m.financial_account_id
  CROSS JOIN cutoff c
  WHERE sp.status='recorded'
    AND date(sp.payment_date)>=COALESCE(fa.opening_balance_date,'0001-01-01')
    AND date(sp.payment_date)<=c.cutover_date
)
SELECT chart_account_id, SUM(amount_satang) AS balance_satang
FROM source_movements
GROUP BY chart_account_id
HAVING SUM(amount_satang)<>0;

CREATE TABLE IF NOT EXISTS accounting_opening_po_positions (
  purchase_order_id TEXT PRIMARY KEY REFERENCES purchase_orders(id),
  cutover_date TEXT NOT NULL,
  received_satang INTEGER NOT NULL DEFAULT 0 CHECK (received_satang>=0),
  allocated_paid_satang INTEGER NOT NULL DEFAULT 0 CHECK (allocated_paid_satang>=0),
  opening_payable_satang INTEGER NOT NULL DEFAULT 0 CHECK (opening_payable_satang>=0),
  opening_advance_satang INTEGER NOT NULL DEFAULT 0 CHECK (opening_advance_satang>=0)
);

WITH received_by_po AS (
  SELECT po.id AS po_id, COALESCE(SUM(gri.received_qty*gri.unit_cost_satang),0) AS received_satang
  FROM purchase_orders po
  LEFT JOIN goods_receipts gr ON gr.purchase_order_id=po.id AND gr.status='approved'
  LEFT JOIN goods_receipt_items gri ON gri.goods_receipt_id=gr.id
  GROUP BY po.id
), allocated_by_po AS (
  SELECT spa.purchase_order_id AS po_id, COALESCE(SUM(spa.allocated_satang),0) AS paid_satang
  FROM supplier_payment_allocations spa
  JOIN supplier_payments sp ON sp.id=spa.supplier_payment_id
  WHERE sp.status='recorded'
  GROUP BY spa.purchase_order_id
)
INSERT OR IGNORE INTO accounting_opening_po_positions
  (purchase_order_id,cutover_date,received_satang,allocated_paid_satang,opening_payable_satang,opening_advance_satang)
SELECT po.id, s.cutover_date, COALESCE(r.received_satang,0), COALESCE(a.paid_satang,0),
       MAX(COALESCE(r.received_satang,0)-COALESCE(a.paid_satang,0),0),
       MAX(COALESCE(a.paid_satang,0)-COALESCE(r.received_satang,0),0)
FROM purchase_orders po
CROSS JOIN accounting_automation_settings s
LEFT JOIN received_by_po r ON r.po_id=po.id
LEFT JOIN allocated_by_po a ON a.po_id=po.id
WHERE s.id='default' AND (COALESCE(r.received_satang,0)>0 OR COALESCE(a.paid_satang,0)>0);

CREATE VIEW phase21_opening_position_calc AS
WITH inventory_value AS (
  SELECT CAST(ROUND(COALESCE(SUM(il.remaining_qty * COALESCE(
    pc.average_cost_microsatang, pc.average_cost_satang * 10000,
    il.unit_cost_microsatang, il.unit_cost_satang * 10000)),0) / 10000.0) AS INTEGER) AS amount
  FROM inventory_lots il
  LEFT JOIN product_costs pc ON pc.product_id=il.product_id
  WHERE il.remaining_qty>0
), received_by_po AS (
  SELECT po.id AS po_id,
         COALESCE(SUM(gri.received_qty*gri.unit_cost_satang),0) AS received_satang
  FROM purchase_orders po
  LEFT JOIN goods_receipts gr ON gr.purchase_order_id=po.id AND gr.status='approved'
  LEFT JOIN goods_receipt_items gri ON gri.goods_receipt_id=gr.id
  GROUP BY po.id
), allocated_by_po AS (
  SELECT spa.purchase_order_id AS po_id,
         COALESCE(SUM(spa.allocated_satang),0) AS paid_satang
  FROM supplier_payment_allocations spa
  JOIN supplier_payments sp ON sp.id=spa.supplier_payment_id
  WHERE sp.status='recorded'
  GROUP BY spa.purchase_order_id
), linked_payable AS (
  SELECT COALESCE(SUM(MAX(r.received_satang-COALESCE(a.paid_satang,0),0)),0) AS amount
  FROM received_by_po r LEFT JOIN allocated_by_po a ON a.po_id=r.po_id
), allocated_advance AS (
  SELECT COALESCE(SUM(MAX(COALESCE(a.paid_satang,0)-r.received_satang,0)),0) AS amount
  FROM received_by_po r LEFT JOIN allocated_by_po a ON a.po_id=r.po_id
), unlinked_receipts AS (
  SELECT COALESCE(SUM(gri.received_qty*gri.unit_cost_satang),0) AS amount
  FROM goods_receipts gr
  JOIN goods_receipt_items gri ON gri.goods_receipt_id=gr.id
  WHERE gr.status='approved' AND gr.purchase_order_id IS NULL
), unallocated_advance AS (
  SELECT COALESCE(SUM(sp.amount_satang),0) AS amount
  FROM supplier_payments sp
  WHERE sp.status='recorded'
    AND NOT EXISTS (SELECT 1 FROM supplier_payment_allocations spa WHERE spa.supplier_payment_id=sp.id)
), return_vat_increments AS (
  SELECT r.id AS return_id, date(r.approved_at,'+7 hours') AS approved_date,
         si.vat_satang AS vat_satang, si.quantity AS sold_quantity, ri.quantity AS returned_quantity,
         SUM(ri.quantity) OVER (
           PARTITION BY ri.sale_item_id
           ORDER BY r.approved_at, r.created_at, r.id, ri.rowid
           ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
         ) AS cumulative_returned_quantity
  FROM sales_returns r
  JOIN sales_return_items ri ON ri.return_id=r.id
  JOIN sale_items si ON si.id=ri.sale_item_id
  WHERE r.status='approved' AND r.approved_at IS NOT NULL
), vat_position AS (
  SELECT
    COALESCE((SELECT SUM(s.vat_satang) FROM sales s WHERE s.status<>'voided'),0)
    - COALESCE((SELECT SUM(
        CAST(ROUND(vat_satang*cumulative_returned_quantity*1.0/NULLIF(sold_quantity,0)) AS INTEGER)
        - CAST(ROUND(vat_satang*(cumulative_returned_quantity-returned_quantity)*1.0/NULLIF(sold_quantity,0)) AS INTEGER)
      ) FROM return_vat_increments),0) AS amount
)
SELECT
  (SELECT amount FROM inventory_value) AS inventory_satang,
  (SELECT amount FROM allocated_advance)+(SELECT amount FROM unallocated_advance) AS advance_satang,
  (SELECT amount FROM linked_payable)+(SELECT amount FROM unlinked_receipts) AS payable_satang,
  COALESCE((SELECT SUM(balance_satang) FROM phase21_opening_cash_by_chart),0) AS cash_net_satang,
  (SELECT amount FROM vat_position) AS vat_payable_satang;

-- One-time opening-position journal. Existing cash/bank opening balances and transfer
-- journals are already in Phase 2.0; only pre-cutover source cash movements are imported.
INSERT OR IGNORE INTO journal_entries
  (id, entry_number, entry_date, memo, source_type, source_id, origin_type, origin_id, status, created_by)
SELECT 'je-phase21-opening-position', 'JE-PHASE21-OPENING', s.cutover_date,
       'ยอดยกมาต้นงวด Phase 2.1: เงินสด สินค้าคงเหลือ เจ้าหนี้ ภาษี และเงินจ่ายล่วงหน้า',
       'manual_adjustment', 'phase21-opening-position', 'opening_balance_import', 'phase21-opening-position',
       'draft', (SELECT id FROM users WHERE role='owner' AND is_active=1 ORDER BY created_at LIMIT 1)
FROM accounting_automation_settings s CROSS JOIN phase21_opening_position_calc p
WHERE s.id='default'
  AND (p.inventory_satang + p.advance_satang + p.payable_satang + ABS(p.cash_net_satang) + ABS(p.vat_payable_satang)) > 0
  AND EXISTS (SELECT 1 FROM users WHERE role='owner' AND is_active=1);

INSERT OR IGNORE INTO journal_lines
  (id, journal_entry_id, line_number, chart_account_id, description, debit_satang, credit_satang)
SELECT 'jl-phase21-opening-inventory','je-phase21-opening-position',1,'coa-1200',
       'มูลค่าสินค้าคงเหลือ ณ วันเริ่มใช้บัญชีอัตโนมัติ', inventory_satang, 0
FROM phase21_opening_position_calc
WHERE inventory_satang>0 AND EXISTS (SELECT 1 FROM journal_entries WHERE id='je-phase21-opening-position' AND status='draft');

INSERT OR IGNORE INTO journal_lines
  (id, journal_entry_id, line_number, chart_account_id, description, debit_satang, credit_satang)
SELECT 'jl-phase21-opening-advance','je-phase21-opening-position',2,'coa-1301',
       'เงินจ่ายล่วงหน้า Supplier ณ วันเริ่มใช้บัญชีอัตโนมัติ', advance_satang, 0
FROM phase21_opening_position_calc
WHERE advance_satang>0 AND EXISTS (SELECT 1 FROM journal_entries WHERE id='je-phase21-opening-position' AND status='draft');

INSERT OR IGNORE INTO journal_lines
  (id, journal_entry_id, line_number, chart_account_id, description, debit_satang, credit_satang)
SELECT 'jl-phase21-opening-ap','je-phase21-opening-position',3,'coa-2101',
       'เจ้าหนี้ Supplier คงเหลือ ณ วันเริ่มใช้บัญชีอัตโนมัติ', 0, payable_satang
FROM phase21_opening_position_calc
WHERE payable_satang>0 AND EXISTS (SELECT 1 FROM journal_entries WHERE id='je-phase21-opening-position' AND status='draft');

INSERT OR IGNORE INTO journal_lines
  (id, journal_entry_id, line_number, chart_account_id, description, debit_satang, credit_satang)
SELECT 'jl-phase21-opening-vat','je-phase21-opening-position',4,'coa-2201',
       'ภาษีขายสุทธิสะสมก่อนวันเริ่มใช้บัญชีอัตโนมัติ',
       CASE WHEN vat_payable_satang<0 THEN -vat_payable_satang ELSE 0 END,
       CASE WHEN vat_payable_satang>0 THEN vat_payable_satang ELSE 0 END
FROM phase21_opening_position_calc
WHERE vat_payable_satang<>0 AND EXISTS (SELECT 1 FROM journal_entries WHERE id='je-phase21-opening-position' AND status='draft');

INSERT OR IGNORE INTO journal_lines
  (id, journal_entry_id, line_number, chart_account_id, description, debit_satang, credit_satang)
SELECT 'jl-phase21-opening-cash-'||REPLACE(chart_account_id,'coa-',''),'je-phase21-opening-position',
       10+ROW_NUMBER() OVER (ORDER BY chart_account_id),chart_account_id,
       'กระแสเงินสดจากธุรกรรมเดิมก่อนวันเริ่มใช้บัญชีอัตโนมัติ',
       CASE WHEN balance_satang>0 THEN balance_satang ELSE 0 END,
       CASE WHEN balance_satang<0 THEN -balance_satang ELSE 0 END
FROM phase21_opening_cash_by_chart
WHERE EXISTS (SELECT 1 FROM journal_entries WHERE id='je-phase21-opening-position' AND status='draft');

INSERT OR IGNORE INTO journal_lines
  (id, journal_entry_id, line_number, chart_account_id, description, debit_satang, credit_satang)
SELECT 'jl-phase21-opening-equity','je-phase21-opening-position',999,'coa-3102',
       'ทุนยกมาต้นงวดเพื่อปรับสมดุลยอดสินทรัพย์และหนี้สิน',
       CASE WHEN inventory_satang+advance_satang+cash_net_satang < payable_satang+vat_payable_satang
            THEN payable_satang+vat_payable_satang-inventory_satang-advance_satang-cash_net_satang ELSE 0 END,
       CASE WHEN inventory_satang+advance_satang+cash_net_satang > payable_satang+vat_payable_satang
            THEN inventory_satang+advance_satang+cash_net_satang-payable_satang-vat_payable_satang ELSE 0 END
FROM phase21_opening_position_calc
WHERE inventory_satang+advance_satang+cash_net_satang <> payable_satang+vat_payable_satang
  AND EXISTS (SELECT 1 FROM journal_entries WHERE id='je-phase21-opening-position' AND status='draft');

UPDATE journal_entries
SET status='posted', posted_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE id='je-phase21-opening-position' AND status='draft';

DROP VIEW phase21_opening_position_calc;
DROP VIEW phase21_opening_cash_by_chart;
