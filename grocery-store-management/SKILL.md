---
name: grocery-store-management
description: Project-specific guidance for developing, debugging, testing, and maintaining the Grocery Manager grocery-store stock, POS, purchasing, expense, cash-flow, and accounting application. Use whenever working on this codebase, its Cloudflare D1 schema, APIs, UI, migrations, or business rules.
---

# Grocery Store Management — Project Skill

## 1. วัตถุประสงค์ของ Skill

เอกสารนี้เป็นกติกากลางสำหรับ AI Developer และผู้พัฒนาที่ทำงานต่อกับโครงการ **Grocery Manager / Grocery Store Management** เพื่อให้การแก้ไข Source Code สอดคล้องกับระบบที่มีอยู่ รักษาข้อมูลธุรกรรมเดิม และไม่ทำให้กฎสต็อก การขาย ต้นทุน และการเงินเปลี่ยนไปโดยไม่ตั้งใจ

**หลักสำคัญ:** ก่อนแก้โค้ดหรือฐานข้อมูล ให้ตรวจ Source Code และ Migration รุ่นล่าสุดที่ผู้ใช้กำลังใช้งานจริงเสมอ อย่าอนุมานว่ารุ่น ZIP เก่าหรือไฟล์จากบทสนทนาก่อนหน้ายังคงเป็นรุ่นล่าสุด

## 2. ภาพรวมโครงการและสถาปัตยกรรม

### เทคโนโลยีหลัก

- Frontend: React + TypeScript
- Build tooling: Vite
- Backend API: Hono บน Cloudflare Workers
- Database: Cloudflare D1 (SQLite)
- Static frontend assets ให้บริการผ่าน Worker
- ไม่ใช้ Cloudflare R2 ในขอบเขตระบบปัจจุบัน
- Binding ฐานข้อมูลใน Worker ใช้ `DB`
- ชื่อฐานข้อมูล D1: `grocery-store-management`

โครงสร้าง Source หลัก:

```text
src/
  client/
    main.tsx
    styles.css
  server/
    index.ts
migrations/
  0001_*.sql
  ...
  0014_financial_accounting_foundation.sql
```

ไฟล์ตั้งค่าโครงการที่ต้องรักษาไว้ ได้แก่ `package.json`, `package-lock.json`, `wrangler.jsonc`, `tsconfig.json`, `vite.config.ts`, `index.html` และไฟล์ Worker configuration ที่โครงการใช้อยู่

### รูปแบบแอปพลิเคชัน

- เป็น React Single Page Application (SPA)
- หน้าหลักเปลี่ยนด้วย React state ชื่อ `section` ไม่ใช่ URL route แยกทุกเมนู
- API อยู่ใต้ `/api/...`
- Backend ตรวจ Session และสิทธิ์ก่อนเรียกข้อมูลหรือแก้ไขฐานข้อมูล
- หน้า Owner/Staff อาจใช้ Component เดียวกัน แต่ข้อมูลและความสามารถต้องจำกัดที่ Server ด้วย

อย่าสร้าง URL เช่น `/accounting` หรือ `/finance` โดยสมมติว่าเป็น route จริง หากยังไม่ได้ตรวจ Router/Source รุ่นปัจจุบัน

## 3. ภาษาธุรกิจและกฎที่ต้องรักษา

### 3.1 ผู้ใช้และสิทธิ์

ระบบมีบทบาทหลัก 2 แบบ:

- `owner`: เจ้าของร้าน มีสิทธิ์จัดการ Master Data, พนักงาน และข้อมูลการเงิน
- `staff`: พนักงาน ใช้งานงานประจำวัน เช่น ค้นหาสินค้า ขายสินค้า ดูข้อมูลสต็อก และสร้างคำขอคืนสินค้า ตามสิทธิ์ของแต่ละเมนู

กฎด้านความปลอดภัย:

1. ทุก API ที่ต้องใช้ Session ต้องผ่าน `requireAuth`
2. API ที่เป็น Owner-only ต้องผ่าน `requireOwner` ที่ Server
3. การซ่อนเมนูใน React ไม่ถือเป็นการป้องกันสิทธิ์ที่เพียงพอ
4. ห้ามส่งข้อมูลต้นทุน กำไร ยอดเงินบัญชี หรือข้อมูลการเงินให้ Staff
5. ห้ามส่ง `password_hash`, session token hash หรือข้อมูลลับกลับ Frontend
6. การทดสอบ Staff Permission ที่ผ่านต้องได้ `403 Forbidden`; `401` หมายถึง Session ไม่ถูกต้องและยังสรุปผลสิทธิ์ไม่ได้
7. ตรวจสอบ Same-origin/CSRF protections และการตรวจข้อมูลฝั่ง Server ตาม pattern ที่ Source ปัจจุบันใช้อยู่
8. การเพิ่ม/แก้ไข/ยกเลิกรายการสำคัญต้องมี Audit Log ตาม pattern ของระบบ

### 3.2 สินค้า หน่วย และ Barcode

- หน่วยขายหลักคือชิ้น (`pieces`)
- ค้นหาสินค้าได้จากชื่อ, SKU และ Barcode
- Barcode หลายรายการต่อสินค้าได้
- Staff ค้นหา/ใช้สินค้าใน POS ได้ แต่แก้ Master Data ไม่ได้
- การเพิ่ม/แก้ไข/ปิดใช้งานสินค้าและหมวดหมู่เป็นสิทธิ์ Owner
- ห้ามเปลี่ยน SKU หรือ Barcode ในธุรกรรมเก่าโดยพลการ

### 3.3 Inventory, Lot, FEFO และ WAC

- สต็อกคงเหลือคำนวณจาก Inventory Lot และ Stock Movement ไม่ควรแก้ยอดด้วยการ UPDATE ตัวเลขคงเหลือโดยตรง
- สินค้าที่มีวันหมดอายุต้องติดตามแยกตาม Lot
- การขายต้องจัดสรร Lot แบบ FEFO (First Expired, First Out)
- ห้ามขายเกินจำนวนคงเหลือ
- POS ต้องตัดสต็อกจริงเมื่อยืนยันการขายสำเร็จ
- ต้นทุนเฉลี่ยใช้ Moving Weighted Average (WAC)
- ต้นทุน WAC ต้องเก็บความละเอียดตาม schema ที่มีอยู่ ห้ามปัดเศษกลางทางโดยไม่จำเป็น
- มีทั้งหน่วยต้นทุน `unit_cost_satang` และฟิลด์ความละเอียดสูง เช่น `unit_cost_microsatang` ในบางส่วนของระบบ ให้ตรวจ schema และ helper ก่อนคำนวณ
- Lot หมดอายุแล้วต้องไม่ถูกจัดสรรเพื่อขาย
- สินค้าคืนต้องผ่านการตรวจสภาพก่อน: `resellable` จึงคืนเข้าสต็อกขายได้; สินค้าชำรุดบันทึก Damage Movement และไม่คืนสู่สต็อกขายได้
- การ Reconciliation หรือการแก้ความสัมพันธ์เอกสารต้องไม่สร้าง Lot หรือ Stock Movement ซ้ำ

### 3.4 POS, Sales History, Returns และ Refund

- POS ค้นหาด้วยชื่อ/SKU/Barcode
- ต้องตรวจสต็อกที่ Server อีกครั้งขณะยืนยันขาย
- ปฏิเสธรายการที่ขายเกินสต็อก
- คำนวณส่วนลดและ VAT ตาม VAT mode ของสินค้า
- บันทึกวิธีชำระและเลขอ้างอิงตาม schema
- ใบเสร็จอ้างอิงเลขที่ขายและประวัติรายการจริง
- การคืนสินค้าต้องอ้างอิงใบเสร็จและจำนวนที่คืนได้จริง
- ป้องกันการคืนเกินจำนวนที่ขาย โดยนับคำขอที่อยู่ในสถานะรออนุมัติด้วยตามกฎปัจจุบัน
- Owner อนุมัติหรือปฏิเสธคำขอคืน
- Refund ที่อนุมัติแล้วเท่านั้นจึงนำไปนับในรายงานเงินคืน
- สินค้าสภาพดีสร้าง Return Lot/Stock Movement ตาม Workflow; สินค้าชำรุดไม่เพิ่มสต็อกขายได้
- การปฏิเสธคำขอคืนต้องไม่สร้าง Refund หรือเพิ่มสต็อก และต้องปล่อยจำนวนที่ถูกจองคืนตาม Workflow

### 3.5 Purchasing, Supplier และ Goods Receipt

- Supplier Master Data จัดการโดย Owner
- Purchase Order (PO) จัดทำ/แก้ไข/ส่ง/ยกเลิก/ปิดโดย Owner ตาม Workflow
- Goods Receipt (GR) อาจสร้างโดย Staff หรือ Owner ตามสิทธิ์
- Goods Receipt ที่รออนุมัติยังไม่เพิ่มสต็อกจริง
- Owner เป็นผู้อนุมัติหรือปฏิเสธ GR
- รองรับการรับบางส่วนหลายรอบ
- จำนวนรับสะสมต้องไม่เกินจำนวน PO ที่อนุญาต (หักจำนวนยกเลิกตามกฎระบบ)
- ต้นทุนรับเข้าต้องสอดคล้องกับ PO ตาม Workflow ที่ใช้งาน
- GR ที่อนุมัติและเชื่อม PO ต้องมี `goods_receipts.purchase_order_id` และบรรทัดสินค้าเชื่อม `goods_receipt_items.purchase_order_item_id`
- หาก GR เกิดผ่าน Quick Stock In จะไม่มี PO reference; อย่าพยายามเอา Quick Stock In ไปผูก PO โดยอัตโนมัติโดยไม่ตรวจสอบ Supplier, Product, Qty, Unit Cost, Lot และการอนุมัติก่อน
- PO status ที่มีใน Workflow ได้แก่สถานะ Draft/Ordered/Partially Received/Received/Cancelled/Closed ตาม schema และ route จริง
- อย่าเพิ่มสต็อกซ้ำเมื่อซ่อมความสัมพันธ์ PO/GR: เปลี่ยนเฉพาะ FK/สถานะที่จำเป็น และตรวจว่าไม่มีการสร้าง Lot/Movement/WAC ซ้ำ

### 3.6 Expenses และ Cash Flow

- ค่าใช้จ่ายถูกบันทึกเมื่อมีการจ่ายเงินจริง
- Expense ที่มีสถานะ `recorded` เท่านั้นจึงนับใน Cash Flow/P&L
- Expense ที่ `voided` ต้องไม่ถูกนับ แต่ต้องเก็บประวัติและเหตุผลการยกเลิกไว้
- Supplier Payment ที่ `recorded` เท่านั้นจึงนับเป็นเงินจ่าย
- Supplier Payment ที่ถูกยกเลิกต้องไม่ถูกนับ
- การชำระ Supplier ที่ไม่จัดสรร PO ไม่ควรถูกหักจากเจ้าหนี้ PO ใดอัตโนมัติ ให้แสดงเป็นเงินจ่ายล่วงหน้าตามกติกาปัจจุบัน
- การชำระ Supplier ไม่ควรถูกหักกำไรสุทธิซ้ำ เพราะต้นทุนสินค้าเข้ากระบวนการ COGS แล้ว
- Cash Flow เป็นกระแสเงินสดจากธุรกรรมที่บันทึกในระบบ ไม่ใช่ยอดเงินสดจริงในลิ้นชัก/ธนาคาร หากไม่มีการตั้งยอดยกมาและ mapping ให้ถูกต้อง
- ยอดเงินต้องคำนวณจากธุรกรรมที่ผูกกับช่องทางชำระและวันที่ตามกติกา opening balance

## 4. Phase และสถานะโครงการ

ใช้รายการนี้เป็นประวัติความสามารถที่พัฒนาแล้ว แต่ให้ตรวจ Source/Migrations รุ่นจริงก่อนแก้ไขทุกครั้ง

| Phase | ขอบเขต | สถานะจากการทดสอบร่วมกับผู้ใช้ |
|---|---|---|
| 1.2 | Authentication และ Owner/Staff | ผ่าน |
| 1.2.1 | Staff Management | ผ่าน |
| 1.3 | Product & Category Management | ผ่าน |
| 1.4-A ถึง 1.4-E | Inventory, Stock In, Lot/FEFO, WAC, Inventory Reports | ผ่าน |
| 1.4-F | POS และ Sales | ผ่าน |
| 1.5 | Sales History, Returns & Refunds | ผ่าน |
| 1.6 | Purchasing & Supplier Management | ผ่าน รวม PO/GR Reconciliation |
| 1.7 | Purchasing Reports & Supplier Cost Analysis | ผ่าน รวม Filter, Refresh, CSV และ Staff Permission |
| 1.8 | Dashboard & Business Analytics | ผ่านการทดสอบ Owner/Staff |
| 1.9 | Expense & Cash Flow Management | ผ่านการทดสอบหลัก |
| 2.0 | Financial Management & Accounting Foundation | ผ่านการทดสอบหลัก รวม Staff API authorization |
| 2.1 | Automated Accounting & General Ledger | Implemented in Phase 2.1 working source; รอผู้ใช้ติดตั้งและทดสอบ Local |

### 4.1 Baseline สำคัญของ Phase 2.0

Baseline ที่ผ่านการทดสอบต้องประกอบด้วย:

- Phase 2.0 Source และ Migration `0014_financial_accounting_foundation.sql`
- `src/server/index.ts` รุ่นที่รวม **Accounts Payable Fix V2**
- Accounts Payable Fix V2 ไม่มี Migration ใหม่ เป็นการแก้ Query ใน `GET /api/accounting/overview` เท่านั้น

Accounts Payable Fix V2 แก้ Query โดยคำนวณ:
1. `received_by_po`: มูลค่า GR ที่อนุมัติแยกตาม PO
2. `allocated_by_po`: ยอด Supplier Payment ที่จัดสรรต่อ PO
3. `po_balances`: คำนวณยอดเจ้าหนี้/เงินจ่ายล่วงหน้าราย PO
4. `supplier_totals`: รวมยอดตาม Supplier
5. กรองผลรวมด้วย `WHERE` ชั้นนอก แทน `HAVING` ที่อ้าง SELECT aliases

ข้อมูลทดสอบที่เคยยืนยัน:
- PO `PO-20261116-6CAFC1`
- รับสินค้า 4 + 6 ชิ้น รวมต้นทุน 8,000 satang = ฿80
- หลังติดตั้ง AP Fix V2 หน้า Accounts Payable แสดงรับสินค้า ฿80, จัดสรรชำระ ฿0, เจ้าหนี้ ฿80 และเงินจ่ายล่วงหน้า ฿0

ห้ามย้อนกลับไปใช้ Query รุ่นก่อน AP Fix V2 โดยไม่ตั้งใจ

## 5. Phase 2.0 — Financial & Accounting Rules

### 5.1 Chart of Accounts

Migration `0014_financial_accounting_foundation.sql` สร้างผังบัญชีระบบ 19 บัญชี ตัวอย่างบัญชีหลัก:

- 1101 เงินสดหน้าร้าน
- 1102 เงินฝากธนาคาร
- 1103 เงินใน Wallet / QR
- 1200 สินค้าคงเหลือ
- 2101 เจ้าหนี้การค้า
- 3101 ทุนเจ้าของ
- 3102 ทุนยกมาต้นงวด
- 4101 รายได้จากการขาย
- 4191 รับคืนสินค้า / ส่วนลดขาย
- 5101 ต้นทุนสินค้าที่ขาย
- 6101 ค่าใช้จ่ายดำเนินงานทั่วไป
- 6201 ค่าธรรมเนียมธนาคาร

ผังบัญชีระบบเป็นแบบอ่านอย่างเดียวใน Phase 2.0

### 5.2 ตารางบัญชีหลัก

Migration 0014 เพิ่มตาราง:
- `chart_of_accounts`
- `financial_accounts`
- `financial_account_payment_methods`
- `journal_entries`
- `journal_lines`
- `account_reconciliations`

จำนวนเงินในตารางบัญชีเก็บเป็น integer satang

### 5.3 Financial Accounts และ Opening Balance

- ประเภทบัญชี: `cash`, `bank`, `e_wallet`
- ช่องทางชำระที่ผูกได้: `cash`, `bank_transfer`, `qr_manual`
- หนึ่งช่องทางการชำระผูกกับบัญชีเดียวในเวลาเดียวกัน
- `opening_balance_date` คือวันแรกที่ระบบรวมธุรกรรมจากช่องทางที่ผูกไว้
- Opening balance ต้องเป็นยอดจริง ณ ต้นวันของวันที่ระบุ
- การเปิดยอดเดบิตบัญชีสินทรัพย์ต้องมีเครดิตคู่บัญชีทุนยกมาต้นงวด

ตัวอย่าง:
- เดบิตเงินสด ฿10,000
- เครดิตทุนยกมาต้นงวด ฿10,000

ก่อนเพิ่มบัญชี ต้องตรวจสอบ mapping ของ payment method เพื่อไม่ให้ธุรกรรมเดียวไปเพิ่มยอดมากกว่าหนึ่งบัญชี

### 5.4 Double-entry Journal

ใน Phase 2.0 สมุดรายวันบัญชีคู่ถูกสร้างอัตโนมัติเฉพาะ:
- Opening Balance
- Account Transfer

การโอนเงินภายใน:
- Debit บัญชีปลายทาง
- Credit บัญชีต้นทาง
- ไม่ใช่รายได้และไม่ใช่ค่าใช้จ่าย

Trigger ใน D1 ตรวจว่า Journal Entry มีอย่างน้อย 2 lines และยอด Debit รวมเท่ากับ Credit รวมก่อนเปลี่ยนเป็น `posted`

Journal ที่ Post แล้วเป็น Immutable:
- ห้าม UPDATE/DELETE Journal Entry
- ห้าม INSERT/UPDATE/DELETE Journal Lines ของรายการที่ Post แล้ว
- หากต้องแก้รายการที่ Post แล้ว ให้ใช้แนวทาง reversal ตามโครงสร้างที่อนุญาต ห้ามแก้ย้อนหลังโดยตรง

**ข้อจำกัด:** Phase 2.0 ยังไม่ได้สร้าง Journal Entry บัญชีคู่ให้ทุก POS Sale, Refund, Expense และ Supplier Payment โดยอัตโนมัติ รายการเหล่านี้ยังเก็บในตารางธุรกรรมต้นทางและนำมาคำนวณรายงาน/ยอดบัญชี

### 5.5 Account Reconciliation

- บันทึกยอด Statement/ยอดนับเงินสดของบัญชี ณ วันที่ระบุ
- `matched` เมื่อผลต่างเป็นศูนย์
- `needs_review` เมื่อมีผลต่าง
- เก็บประวัติหลายครั้งในวันเดียวกันได้
- การกระทบยอดเป็นการเทียบยอดรวม ไม่ใช่การจับคู่ Statement ทีละ transaction
- ไม่ปรับยอดบัญชีหรือสร้าง Journal Adjustment อัตโนมัติ
- ห้ามตีความ `needs_review` ว่าระบบแก้ยอดให้แล้ว

### 5.6 P&L

API `GET /api/accounting/overview?fromDate=YYYY-MM-DD&toDate=YYYY-MM-DD` ส่งข้อมูลรวม เช่น `summary`, `supplierPayables`, `accounts`, `journalEntries`, `reconciliations`, `chartOfAccounts`

การคำนวณเบื้องต้น:
- Gross Revenue Ex VAT = ยอดขายก่อนหักคืน ไม่รวม VAT
- Refund Ex VAT = Refund ที่อนุมัติแล้ว ไม่รวม VAT
- Net Revenue = Gross Revenue Ex VAT − Refund Ex VAT
- COGS = ต้นทุนขายตาม WAC หักต้นทุนสินค้าคืนสภาพดีที่นำกลับเข้าสต็อก
- Gross Profit = Net Revenue − COGS
- Operating Expense = Expense สถานะ `recorded`
- Estimated Net Profit = Gross Profit − Operating Expense

Supplier Payment ไม่หักซ้ำใน P&L เพราะ COGS ถูกนับในต้นทุนขายแล้ว

P&L เป็นรายงานเพื่อการบริหาร ไม่ใช่งบการเงินที่รับรองตามมาตรฐานบัญชี และยังไม่รวมค่าเสื่อมราคา ภาษีเงินได้ หรือรายการปรับปรุงทางบัญชีอื่น

### 5.7 Accounts Payable

- คำนวณจากต้นทุนสินค้าที่รับจริงใน GR สถานะ `approved` และผูก PO
- หักเฉพาะ Supplier Payment ที่สถานะ `recorded` และจัดสรรให้ PO นั้น
- เงินจ่ายที่ไม่ได้จัดสรร PO ไม่ลดเจ้าหนี้ PO ใดโดยอัตโนมัติ
- ยอดเจ้าหนี้ราย PO = `MAX(received amount - allocated payment, 0)`
- เงินจ่ายล่วงหน้าราย PO = `MAX(allocated payment - received amount, 0)`
- รวมยอดเป็น Supplier หลังคำนวณต่อ PO
- เมื่อพบ PO/GR ไม่สัมพันธ์ ให้ตรวจ FK ก่อนแก้ไข: `goods_receipts.purchase_order_id` และ `goods_receipt_items.purchase_order_item_id`
- อย่าแก้ยอดด้วยการเพิ่ม GR, Lot หรือ Stock Movement ซ้ำ


### 5.8 Phase 2.1 — Automated Accounting & General Ledger
**สถานะ Phase 2.1:** Implemented and tested in Local successfully (13/12/2026)

ผลการทดสอบ:
- Opening Position และ Automated Journal ผ่าน
- POS Sale และ Goods Receipt Journal ผ่าน
- Expense และ Expense Reversal ผ่าน
- Supplier Payment และ Supplier Payment Reversal ผ่าน
- Refund Automated Journal และการคืน Stock / Lot ผ่าน
- General Ledger ทั้ง 8 บัญชีผ่าน
- Trial Balance: Debit = Credit, Difference = 0.00
- Staff Authorization สำหรับ General Ledger API ผ่าน

หมายเหตุ: Production Build และการตรวจ Typecheck รอบสุดท้ายต้องยืนยันจาก Source Code หลังติดตั้งชุดล่าสุด

---

Migration `0015_automated_accounting_general_ledger.sql` เป็นจุดเริ่มระบบ Journal อัตโนมัติ:
- เพิ่ม `journal_entries.origin_type`, `origin_id`, `related_entity_id`
- Unique partial index บังคับธุรกรรมต้นทางหนึ่งรายการต่อ Journal origin เดียว
- เพิ่มบัญชี `coa-1301` เงินจ่ายล่วงหน้า Supplier
- เพิ่ม `expense_categories.chart_account_id` และผูกหมวดค่าธรรมเนียมธนาคารกับ `coa-6201`; หมวดค่าใช้จ่ายทั่วไปกับ `coa-6101`
- เพิ่ม `accounting_automation_settings` โดยตั้ง `cutover_date` เป็นวันที่ไทย ณ เวลาที่ Apply Migration และ `enabled=1`
- เพิ่ม `accounting_opening_po_positions` เพื่อจำยอดเจ้าหนี้และเงินจ่ายล่วงหน้าราย PO ก่อน Cutover
- สร้าง Journal `opening_balance_import` แบบครั้งเดียว เพื่อยกยอดสินค้าคงเหลือ, AP, Supplier Advances, VAT payable สุทธิ และกระแสเงินสดสะสมก่อน Cutover เข้าสู่ General Ledger
- ยอดยกมา/การโอนเงิน Phase 2.0 ที่บันทึกเป็น Journal แล้วไม่ถูกนำเข้าซ้ำ

#### Auto Journal หลัง Cutover
เฉพาะธุรกรรมที่มีวันที่บัญชี (`entryDate`) ตั้งแต่ `cutover_date` เป็นต้นไป และเมื่อ `enabled=1` จึงสร้าง Journal อัตโนมัติ โดยบันทึก Journal, Journal Lines และสถานะธุรกรรมใน D1 batch เดียวกัน

| ธุรกรรมต้นทาง | เดบิต | เครดิต |
|---|---|---|
| POS Sale | บัญชีเงินรับตาม payment mapping; COGS 5101 | รายได้ขาย 4101; VAT payable 2201; Inventory 1200 |
| Approved Goods Receipt | Inventory 1200 | Accounts Payable 2101 |
| ใช้ Supplier Advance เมื่อรับสินค้า | Accounts Payable 2101 | Supplier Advance 1301 |
| Approved Return | Contra Revenue 4191; VAT payable 2201 | บัญชีเงินคืนตาม refund method |
| สินค้าคืนสภาพดี | Inventory 1200 | COGS 5101 |
| Return ของ Sale ก่อน Cutover | Opening Equity 3102 แทน Contra Revenue / COGS reversal | บัญชีเงินคืน / Opening Equity ตามรายการ |
| Expense | บัญชีค่าใช้จ่ายตามหมวด 6101/6201 | บัญชีเงินจ่ายตาม payment mapping |
| Supplier Payment ส่วนที่ตัด AP | Accounts Payable 2101 | บัญชีเงินจ่าย |
| Supplier Payment ส่วนที่เป็นเงินล่วงหน้า | Supplier Advance 1301 | บัญชีเงินจ่าย |
| Void Expense / Supplier Payment | Reverse Debit/Credit ของ Journal ต้นฉบับ | กลับรายการทุกบรรทัด |

รายละเอียดสำคัญ:
- Auto Journal lines ใช้ `financial_account_id = NULL` โดยตั้งใจ เพราะ Phase 2.0 account balance ยังอ่าน source transactions อยู่ การผูก financial account ซ้ำจะทำให้ยอด cash/bank operational balance เพิ่มสองครั้ง
- Auto Journal ใช้ `origin_type` + `origin_id` เป็น idempotency key; unique index ป้องกัน Journal ซ้ำ
- Journal อัตโนมัติ Post ใน batch เดียวกับธุรกรรมต้นทางและใช้ trigger ตรวจอย่างน้อย 2 lines และ Debit=Credit
- Journal ที่ Post แล้ว Immutable ตาม trigger ของ Phase 2.0
- การยกเลิก Expense/Supplier Payment หลัง Cutover ต้องมี Original Journal และสร้าง Reversal Journal; หากเป็น Legacy transaction ที่ไม่มี Journal ให้บล็อก void และให้ผู้ทำบัญชีปรับปรุง
- ห้าม void Supplier Payment ที่มี Supplier Advance ถูกนำไปหักกับ Goods Receipt ภายหลังแล้ว จนกว่าจะทำรายการปรับปรุงอย่างถูกต้อง
- การคืนสินค้าบางส่วนคำนวณ VAT แบบ cumulative rounding ต่อ `sale_item_id` เพื่อให้ผลรวมหลายครั้งเท่ากับการปัดเศษสะสม ไม่ปัดเศษแยกจนคลาดเคลื่อน

#### Supplier Advance และ AP Cutover
- `accounting_opening_po_positions` เก็บ received, allocated paid, opening payable และ opening advance ต่อ PO ณ Cutover
- เมื่อ GR หลัง Cutover ได้รับอนุมัติ ระบบนำ opening advance และ advance ใหม่ที่ยังไม่ถูกใช้มาตัด AP; ไม่สร้างการรับสินค้า/Movement ซ้ำ
- เงินจ่าย Supplier ที่ไม่ได้จัดสรร PO เป็น Unallocated Advance (1301)
- Quick Stock In ที่ไม่มี PO สร้าง AP (2101) ตาม Supplier และรวมเป็น AP ใน Opening Position
- ห้ามใช้ supplier payment ที่ `voided` มาคำนวณ AP หรือ Advance

#### Cutover date และ Backdating
- `shouldAutoPost()` เป็นผู้ตัดสินว่า Auto Journal จะถูกสร้างหรือไม่; หากไม่มี `accounting_automation_settings` (ยังไม่ Apply Migration 0015) ต้อง fail closed และห้ามบันทึกธุรกรรมการเงินแบบไม่มี Journal
- Expense และ Supplier Payment ที่ลงวันที่ก่อน Cutover ถูกปฏิเสธ เพราะไม่มี Journal auto post สำหรับวันที่ดังกล่าว
- บัญชีการเงินใหม่ต้องตั้ง `opening_balance_date` ไม่ก่อน Cutover
- Transfer ใหม่ต้องไม่ลงวันที่ก่อน Cutover
- ห้ามแก้ `cutover_date` ด้วยการ UPDATE เอง เพราะ Opening Position เป็นยอดยกมาที่คำนวณครั้งเดียว ต้องวางแผน Re-cutover ผ่านกระบวนการบัญชีที่ตรวจสอบได้

#### General Ledger API
```text
GET /api/accounting/general-ledger?accountCode=1101&fromDate=YYYY-MM-DD&toDate=YYYY-MM-DD  Owner only
```
แสดงยอดยกมาก่อนงวด Debit/Credit ในงวด รายการ Journal ที่ Post แล้ว และ Running/Closing Balance

ข้อจำกัด: รายการเดิมก่อน Cutover ถูกสรุปเป็น Opening Position ไม่ได้ Backfill เป็น Journal รายธุรกรรมย้อนหลัง; GL แสดงรายการอัตโนมัติแบบแยกเอกสารตั้งแต่ Cutover เป็นต้นไป

## 6. API ที่สำคัญ

ตรวจ `src/server/index.ts` รุ่นปัจจุบันก่อนเพิ่มหรือเปลี่ยน Route ทุกครั้ง

### Authentication / Users

```text
POST  /api/auth/setup
POST  /api/auth/login
GET   /api/auth/me
POST  /api/auth/logout

GET   /api/users              Owner only
POST  /api/users              Owner only
PATCH /api/users/:id           Owner only
```

### Products / Inventory

```text
GET   /api/categories
POST  /api/categories         Owner only
PATCH /api/categories/:id     Owner only

GET   /api/products
GET   /api/products/:id
POST  /api/products           Owner only
PATCH /api/products/:id       Owner only

GET   /api/inventory
GET   /api/inventory/lots
GET   /api/inventory/fefo/:productId
GET   /api/inventory/movements
GET   /api/inventory/costs
GET   /api/inventory/reports
GET   /api/inventory/costs/:productId/history
```

### POS / Sales / Returns

```text
GET   /api/pos/products
POST  /api/sales
GET   /api/sales
GET   /api/sales/:id
GET   /api/sales/:id/returnable-items
GET   /api/sales-returns
GET   /api/sales-returns/:id
POST  /api/sales/:id/returns
POST  /api/sales-returns/:id/approve     Owner only
POST  /api/sales-returns/:id/reject      Owner only
```

### Purchasing / Supplier

```text
GET   /api/purchase-orders
GET   /api/purchase-orders/:id
POST  /api/purchase-orders               Owner only
PATCH /api/purchase-orders/:id           Owner only
POST  /api/purchase-orders/:id/order     Owner only
POST  /api/purchase-orders/:id/cancel    Owner only
POST  /api/purchase-orders/:id/close     Owner only

GET   /api/goods-receipts
POST  /api/goods-receipts
POST  /api/goods-receipts/:id/submit
POST  /api/goods-receipts/:id/approve   Owner only
POST  /api/goods-receipts/:id/reject    Owner only

GET   /api/purchasing/reports            Owner only
```

### Expenses / Cash Flow

```text
GET   /api/finance/overview              Owner only
POST  /api/expenses                      Owner only
POST  /api/expenses/:id/void             Owner only
POST  /api/supplier-payments             Owner only
POST  /api/supplier-payments/:id/void    Owner only
```

### Accounting Phase 2.0

```text
GET   /api/accounting/overview            Owner only
GET   /api/accounting/general-ledger       Owner only (Phase 2.1)
POST  /api/accounting/accounts            Owner only
POST  /api/accounting/transfers           Owner only
POST  /api/accounting/reconciliations     Owner only
```

`GET /api/accounting/overview` เป็น API รวมข้อมูล:
- `chartOfAccounts`
- `accounts`
- `journalEntries`
- `reconciliations`
- `supplierPayables`
- `summary`

วันที่รายงานใช้ `fromDate` และ `toDate` รองรับช่วงไม่เกิน 367 วันตาม Validator ใน Source ปัจจุบัน และปฏิเสธวันที่สิ้นสุดในอนาคต

## 7. กติกาด้านข้อมูลและการเขียน SQL

1. ใช้ Prepared Statements (`DB.prepare(...).bind(...)`) ไม่ต่อ String จาก input ของผู้ใช้เพื่อสร้าง SQL
2. ใช้ `DB.batch([...])` สำหรับชุดธุรกรรมที่ต้องสำเร็จ/ล้มเหลวร่วมกัน ตาม pattern ที่มีอยู่
3. จำนวนเงินเก็บเป็น Integer Satang (`1 บาท = 100 สตางค์`)
4. ห้ามใช้ Floating-point arithmetic เป็นแหล่งความจริงสำหรับเงิน
5. ตรวจเรื่องต้นทุน WAC ที่มี precision สูงเป็นพิเศษ
6. ใช้ ISO date `YYYY-MM-DD` ในฐานข้อมูล/Query ตาม pattern ปัจจุบัน
7. ระวังการแปลงเวลา UTC กับเขตเวลาไทย (UTC+7); Source ใช้ `+7 hours` ใน Query บางรายการ
8. ทุก Query รวมยอดต้องป้องกันการคูณยอดจาก JOIN แบบ one-to-many
9. หากมี JOIN ระหว่าง PO, GR และ GR Items ให้ aggregate ระดับ PO/GR ใน CTE ก่อนรวมระดับ Supplier เมื่อจำเป็น
10. อย่าพึ่ง `HAVING` ที่อ้าง alias ของ aggregate หากอาจเกิดความกำกวมใน SQLite; ใช้ CTE แล้วกรองใน Query ชั้นนอก
11. ใช้ `COALESCE` กับ aggregate ที่อาจไม่มีแถว
12. ใช้สถานะจริงจาก schema เช่น `approved`, `recorded`, `voided`, `posted` ไม่สร้างชื่อสถานะใหม่โดยไม่ตรวจ Source
13. ห้ามลบหรือแก้ธุรกรรมที่มีผลต่อสต็อก/เงินโดยตรงเพื่อแก้รายงาน ให้แก้ Query หรือเพิ่มกระบวนการ reversal/reconciliation ที่ตรวจสอบได้

## 8. Migration และการจัดการเวอร์ชัน

Migration ล่าสุดใน Baseline Phase 2.0 คือ `0014_financial_accounting_foundation.sql` ส่วน Phase 2.1 working source เพิ่ม Migration `0015_automated_accounting_general_ledger.sql` (ต้องตรวจว่าผู้ใช้ Apply แล้วหรือยัง ก่อนสั่ง Apply ซ้ำ)

```text
0014_financial_accounting_foundation.sql
0015_automated_accounting_general_ledger.sql  # Phase 2.1
```

กฎ Migration:
- Migration ใหม่ต้องใช้เลขถัดไปตามลำดับ เช่น `0015_...sql`
- ห้ามแก้ไข Migration เก่าที่ถูก Apply แล้ว
- ห้ามลบ Migration 0001–0014
- ใช้ `CREATE TABLE/INDEX IF NOT EXISTS` เมื่อเหมาะสม
- ตรวจ Foreign Key, CHECK constraints, indexes และ Trigger
- ทดสอบ Migration ใน SQLite/Local D1 ก่อน
- ตรวจ `wrangler d1 migrations list grocery-store-management --local`
- อย่าใช้ `--remote` เว้นแต่ผู้ใช้อนุมัติอย่างชัดเจน
- หากเป็นการแก้ Query/API/Frontend อย่างเดียวและไม่ต้องเปลี่ยน schema ให้ไม่สร้าง Migration โดยไม่จำเป็น

Accounts Payable Fix V2 เป็น Source patch ไม่ใช่ Migration

## 9. ขั้นตอนมาตรฐานก่อนแก้ Source

ทำตามลำดับนี้ทุกครั้ง:

1. **ยืนยัน Baseline:** หา ZIP/Source ล่าสุดที่ผู้ใช้ติดตั้งจริง รวม hotfix ที่เคยใช้
2. **ตรวจไฟล์:** เปิด `src/server/index.ts`, `src/client/main.tsx`, `src/client/styles.css` และ Migration ที่เกี่ยวข้อง
3. **ตรวจ Schema:** อ่าน Migration หรือ Query ปัจจุบันก่อนอ้างชื่อ table/column
4. **หาจุดใช้งาน:** ค้นหา API Route, Component, Type และ helper ที่เกี่ยวข้อง
5. **วิเคราะห์ผลกระทบ:** ระบุว่าแก้เฉพาะ UI, API, schema หรือธุรกรรม
6. **แก้แบบแคบที่สุด:** หลีกเลี่ยง rewrite ส่วนที่ผ่านการทดสอบแล้ว
7. **ทดสอบ:** Typecheck, Build, SQL tests และ workflow ที่เกี่ยวข้อง
8. **สร้าง Patch ZIP:** ใส่เฉพาะไฟล์ที่ต้องแทนที่ พร้อม README ที่ระบุ path ชัดเจน
9. **ตรวจ ZIP:** เปิด ZIP ตรวจรายชื่อไฟล์และ `testzip()` ก่อนส่ง
10. **แจ้งข้อจำกัด:** ถ้าไม่ได้รัน Build จริง ต้องบอกว่าให้ผู้ใช้ยืนยันบน Windows

อย่าส่ง ZIP ที่ทำให้ผู้ใช้ต้องเดาว่าควรนำไฟล์ไปวางไว้ที่ใด ให้ระบุไฟล์ต้นทางและปลายทางแบบชัดเจน

## 10. คำสั่งสำหรับผู้ใช้ Windows

รันในโฟลเดอร์ที่มี `package.json`

### สำรอง Local D1

```bash
npx wrangler d1 export grocery-store-management --local --output=backup-before-change.sql
```

### ตรวจ Migration

```bash
npx wrangler d1 migrations list grocery-store-management --local
```

### Apply Migration เฉพาะ Local

```bash
npx wrangler d1 migrations apply grocery-store-management --local
```

### ตรวจ TypeScript

```bash
npm run typecheck
```

### Production Build

```bash
npm run build
```

### เปิด Local Worker

```bash
npx wrangler dev
```

ตรวจผลว่า Wrangler แสดง `Resource location: local` เมื่อใช้คำสั่ง D1 ในการพัฒนา

**ห้ามแนะนำ `--remote`, Deploy หรือ Apply Remote Migration โดยไม่มีการอนุมัติอย่างชัดเจนจากผู้ใช้**

## 11. ชุดทดสอบ Regression ที่ต้องรักษา

เมื่อแก้ส่วนใด ให้รันชุดทดสอบที่สัมพันธ์กัน และระวังไม่ให้ความสามารถเดิมเสีย

### Authentication / Authorization
- Owner login/logout/session
- Staff login/logout/session
- Staff เรียก Owner-only API แล้วได้ 403
- unauthenticated request ได้ 401
- ไม่ส่งข้อมูลลับกลับ client

### Product / Inventory
- ค้นหาด้วย SKU และ Barcode
- สร้าง/แก้ไขหมวดหมู่และสินค้าโดย Owner
- Staff ใช้สินค้าได้แต่แก้ Master Data ไม่ได้
- FEFO เลือก Lot หมดอายุก่อน
- ห้ามขายเกินสต็อก
- Stock Movement และ Lot balance ตรงกัน
- WAC หลังรับสินค้าและหลังขายตรงกับสูตร

### POS / Returns
- VAT inclusive/exclusive/exempt
- เงินสด เงินโอน และเงินทอน
- ยืนยันขายแล้วตัดสต็อก
- คืนสินค้าสภาพดีเพิ่ม Return Lot ตาม Workflow
- คืนสินค้าชำรุดไม่เพิ่มสต็อกขายได้
- Owner ปฏิเสธแล้วไม่เกิด Refund/Stock In
- ป้องกันคืนเกินจำนวนขาย

### Purchasing
- Supplier และ PO
- Partial Receipt และ Full Receipt
- GR ต้องผ่าน Owner approval ก่อนเพิ่มสต็อก
- PO received quantity ต้องตรงกับ approved GR ที่เชื่อม PO
- ห้ามรับเกินจำนวน PO
- AP แสดงยอดรับจริง หักยอดชำระที่จัดสรรแล้ว
- ทดสอบ Supplier ที่มีหลาย PO และ PO ที่ยังไม่มี GR

### Phase 1.7 Reports / Dashboard
- 7/30/90/365 วันตามหน้าที่รองรับ
- Supplier Filter
- Refresh timestamp
- CSV เปิด Excel ได้และภาษาไทยไม่เสีย
- Staff ไม่เข้าถึงต้นทุน/กำไรผ่าน API

### Phase 1.9 Cash Flow
- Expense `recorded` นับเป็นเงินจ่าย
- Expense `voided` ไม่นับ แต่ประวัติยังอยู่
- Supplier Payment `recorded` นับเป็นเงินจ่าย
- Supplier Payment `voided` ไม่นับ
- Refund นับเฉพาะที่อนุมัติ
- Supplier Payment ไม่ถูกหักกำไรสุทธิซ้ำ

### Phase 2.0 Accounting
- Opening Balance Debit/Credit สมดุล
- Journal ที่ Post แล้วแก้ไข/ลบไม่ได้
- Account Transfer Debit ปลายทาง = Credit ต้นทาง
- โอนเกินยอดเงินต้นทางต้องถูกปฏิเสธ
- Reconciliation difference = 0 ได้ `matched`
- Reconciliation difference != 0 ได้ `needs_review`
- P&L เทียบกับ Dashboard ในช่วงวันที่เดียวกัน
- Accounts Payable ตรวจจาก PO/GR/Payment Allocation
- Staff เรียก `/api/accounting/overview`, `/api/accounting/general-ledger`, `/api/accounting/accounts`, `/api/accounting/transfers`, `/api/accounting/reconciliations` ไม่ได้
- หลัง Cutover: Sale, approved Return, approved GR, Expense และ Supplier Payment ต้องสร้าง Auto Journal ที่สมดุลและมี origin id ไม่ซ้ำ
- Expense/Supplier Payment void ต้องสร้าง Reversal Journal; บล็อก void Legacy transaction ที่ไม่มี Journal
- Goods Receipt หลัง Cutover ต้อง consume Supplier Advance เดิม/ใหม่ได้โดยไม่สร้าง Lot หรือ Movement ซ้ำ
- บัญชีใหม่และ Account Transfer ต้องไม่ backdate ก่อน Cutover

## 12. ข้อจำกัดที่ห้ามกล่าวอ้างเกินจริง

ระบบปัจจุบันยังไม่ใช่ ERP หรือระบบบัญชีเต็มรูปแบบ:

- Phase 2.1 สร้าง Auto Journal เฉพาะธุรกรรมตั้งแต่ Cutover date; ธุรกรรมก่อน Cutover สรุปเป็น Opening Position ไม่ได้ Backfill รายธุรกรรม
- P&L เป็นประมาณการเพื่อบริหาร ไม่ใช่งบการเงินรับรองตามมาตรฐาน
- ยังไม่รองรับภาษีซื้อ/ภาษีเงินได้/การยื่นภาษีครบถ้วน
- Reconciliation ยังเทียบยอดรวม ไม่ได้จับคู่ Statement ทีละบรรทัด
- ยังไม่มี Bank API integration
- POS ปัจจุบันยังไม่รองรับขายเชื่อ ลูกหนี้การค้าจึงยังเป็นศูนย์
- การชำระ Supplier ที่ไม่ได้จัดสรร PO ไม่ลดเจ้าหนี้ PO โดยอัตโนมัติ
- Cash Flow ไม่เท่ากับยอดเงินจริงในบัญชีธนาคาร เว้นแต่ตั้ง Opening Balance และ mapping ถูกต้อง
- การแสดง `gross profit` หรือ `net profit` ไม่ใช่หลักฐานว่าร้านมีกำไรจริงทางบัญชี หากยังมีค่าใช้จ่าย/รายการปรับปรุงที่ไม่ได้บันทึก

ถ้าผู้ใช้ต้องการทำบัญชีตามมาตรฐานหรือยื่นภาษี ต้องกำหนดข้อกำหนดและให้ผู้ทำบัญชี/ผู้เชี่ยวชาญภาษีตรวจสอบ ไม่ควรอ้างว่าระบบนี้พร้อมยื่นภาษีแล้ว

## 13. แนวทางการสื่อสารกับผู้ใช้

- ตอบเป็นภาษาไทยเป็นหลัก ใช้คำศัพท์อังกฤษของระบบควบคู่เมื่อจำเป็น
- สื่อสารแบบเป็นขั้นตอน เหมาะกับผู้ใช้ที่ทำงานผ่าน VS Code/Windows
- ไม่เรียกผู้ใช้ด้วยชื่อ เว้นแต่ผู้ใช้ร้องขอ
- เมื่อผู้ใช้ส่งภาพ ให้ตรวจข้อความ/ตัวเลข/สถานะจากภาพก่อนสรุป
- แยกให้ชัดระหว่าง “ตรวจจาก Source”, “ทดสอบ SQL”, “ผู้ใช้ทดสอบบน Windows” และ “Deploy จริง”
- อย่าอ้างว่า Typecheck/Build ผ่าน หากไม่ได้รันจริงหรือไม่มีผลจากผู้ใช้
- หากข้อมูลไม่สอดคล้อง ให้ตรวจ Read-only Query ก่อน ห้ามให้ UPDATE/DELETE ทันที
- ก่อนแก้ข้อมูลการเงิน/สต็อก ให้สำรอง Local D1 และทำแผน Reconciliation
- ห้ามทำงานเบื้องหลังหรือบอกว่าจะส่งผลในภายหลัง ต้องทำเท่าที่ทำได้ในรอบปัจจุบัน
- ส่งคำสั่งแบบ Copy/Paste พร้อมบอกให้รันในโฟลเดอร์ไหน และอธิบายว่าเป็น Local หรือ Remote
- หลังทำงานเสร็จ ให้เสนอขั้นตอนถัดไปเพียงหนึ่งเรื่องที่เกี่ยวข้อง

## 14. กฎทองของโครงการ

1. **รักษาข้อมูลจริงก่อนความสะดวก:** ห้ามแก้ยอดสต็อก เงิน หรือ WAC โดยตรงเพื่อทำให้หน้ารายงานดูถูกต้อง
2. **ตรวจ Source ล่าสุดเสมอ:** อย่า patch จาก ZIP รุ่นเก่าหรือ base ที่ไม่มี hotfix
3. **Server เป็นผู้ตัดสินสิทธิ์:** UI ซ่อนเมนูอย่างเดียวไม่เพียงพอ
4. **ธุรกรรมต้องตรวจสอบย้อนกลับได้:** ใช้ Audit Log, status, Lot และ Movement ที่มีอยู่
5. **เงินใช้หน่วยสตางค์:** หลีกเลี่ยง floating-point rounding
6. **Journal ที่ Post แล้วต้อง Immutable**
7. **PO/GR/AP ต้อง reconcile กัน:** รับสินค้าจริงไม่เท่ากับการชำระ Supplier และห้ามนับยอดซ้ำ
8. **อย่าหัก Supplier Payment ซ้ำใน P&L:** COGS เป็นฐานต้นทุนสินค้า
9. **ทดสอบ Local ก่อน:** ไม่เปลี่ยน Remote D1 หรือ Deploy โดยพลการ
10. **รายงานข้อจำกัดอย่างตรงไปตรงมา:** ระบุให้ชัดว่ารันจริงแล้ว ทดสอบจำลองแล้ว หรือยังรอยืนยันจากผู้ใช้
