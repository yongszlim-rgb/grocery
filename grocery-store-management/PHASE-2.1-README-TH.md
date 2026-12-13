# Phase 2.1 — Automated Accounting & General Ledger

เอกสารนี้อธิบายการติดตั้ง Phase 2.1 สำหรับโครงการ Grocery Manager บน Windows / VS Code และวิธีทดสอบ Local D1

## 1. เป้าหมายของ Phase 2.1

Phase 2.0 มีผังบัญชี บัญชีเงินสด/ธนาคาร ยอดยกมา การโอนเงิน กระทบยอด P&L และ Accounts Payable แล้ว แต่รายการขาย/รับสินค้า/คืนสินค้า/ค่าใช้จ่าย/จ่าย Supplier ยังอ่านจากธุรกรรมต้นทางเพื่อทำรายงาน ไม่ได้สร้าง Journal Entry คู่ให้อัตโนมัติทั้งหมด

Phase 2.1 เพิ่มการสร้าง Journal Entry อัตโนมัติสำหรับธุรกรรมใหม่ตั้งแต่วันเริ่มใช้งานบัญชีอัตโนมัติ (Cutover Date) พร้อม General Ledger และการนำยอดสะสมก่อนวันเริ่มใช้งานมาสรุปเป็น Opening Position เพียงครั้งเดียว

## 2. ไฟล์ในชุดอัปเดต

- `src/server/index.ts` — Auto Journal, Reversal, Cutover validation, AP Fix V2 และ General Ledger API
- `src/client/main.tsx` — เพิ่มแท็บบัญชีแยกประเภทและแสดงต้นทางของ Journal
- `src/client/styles.css` — สไตล์หน้าบัญชีแยกประเภท
- `migrations/0015_automated_accounting_general_ledger.sql` — Schema/Index/Opening Position สำหรับ Phase 2.1
- `SKILL.md` — คู่มือกฎธุรกิจและแนวทางพัฒนารุ่นล่าสุด

> ชุดนี้รักษา Accounts Payable Fix V2 ที่ผู้ใช้ทดสอบแล้วไว้ ห้ามนำ `src/server/index.ts` จาก ZIP Phase 2.0 เก่ามาทับไฟล์นี้ภายหลัง

## 3. หลักการ Cutover สำคัญ

เมื่อ Apply Migration 0015 ระบบจะกำหนด `accounting_automation_settings.cutover_date` เป็นวันที่ไทย ณ เวลาที่ Apply Migration และเปิด `enabled=1`

- ธุรกรรมที่มีวันที่บัญชีตั้งแต่ Cutover เป็นต้นไป สร้าง Journal อัตโนมัติ
- หากยังไม่ได้ Apply Migration 0015 ระบบจะ fail closed สำหรับการบันทึกธุรกรรมทางการเงินที่ต้องมี Journal เพื่อไม่ให้เกิดธุรกรรมใหม่ที่ไม่มีสมุดรายวัน
- ธุรกรรมก่อน Cutover ไม่ถูกสร้าง Journal แยกย้อนหลัง แต่ถูกรวมเข้า Opening Position Journal หนึ่งรายการ
- Opening Position รวมมูลค่าสินค้าคงเหลือจาก WAC, เจ้าหนี้ PO/Quick Stock In, เงินจ่ายล่วงหน้า Supplier, VAT payable สุทธิ และกระแสเงินสดสะสมก่อน Cutover
- Opening Position ไม่สร้าง Lot/Stock Movement และไม่แก้ยอดธุรกรรมต้นทาง
- Opening Balance และ Account Transfer ที่บันทึกเป็น Journal ใน Phase 2.0 แล้วจะไม่ถูกนำเข้าซ้ำ
- ตาราง `accounting_opening_po_positions` เก็บเงินจ่ายล่วงหน้าเดิมแยกตาม PO เพื่อให้ GR หลัง Cutover นำไปตัดเจ้าหนี้ได้ถูกต้อง

**ห้ามแก้ `cutover_date` หรือรัน SQL ของ Migration 0015 ซ้ำด้วยมือ** เพราะ Opening Position เป็นยอดนำเข้าครั้งเดียว การเปลี่ยนวันเริ่มต้นต้องทำผ่านแผน Re-cutover ที่ตรวจสอบยอดและได้รับการอนุมัติจากผู้ใช้/ผู้ทำบัญชี

## 4. รูปแบบบัญชีอัตโนมัติ

| ธุรกรรม | เดบิต | เครดิต |
|---|---|---|
| POS Sale | เงินสด/ธนาคาร/QR ตาม Mapping; COGS | รายได้ขายไม่รวม VAT; VAT ขาย; สินค้าคงเหลือ |
| Approved Goods Receipt | สินค้าคงเหลือ | เจ้าหนี้การค้า |
| ตัด Supplier Advance เมื่อรับสินค้า | เจ้าหนี้การค้า | เงินจ่ายล่วงหน้า Supplier |
| Approved Return | รับคืนสินค้า/ส่วนลดขาย; VAT ขาย | บัญชีเงินคืนลูกค้าตามวิธีคืนเงิน |
| คืนสินค้าแบบ Resellable | สินค้าคงเหลือ | COGS |
| Return ของ Sale ก่อน Cutover | ใช้ทุนยกมาต้นงวดแทนการกลับรายการรายได้/COGS เดิม | บัญชีเงินคืน/ทุนยกมาต้นงวด |
| Expense | บัญชีค่าใช้จ่ายตามหมวด | เงินสด/ธนาคาร/QR ตาม Mapping |
| Supplier Payment ส่วนที่ชำระ AP | เจ้าหนี้การค้า | เงินสด/ธนาคาร |
| Supplier Payment ส่วนที่เป็นเงินล่วงหน้า | เงินจ่ายล่วงหน้า Supplier | เงินสด/ธนาคาร |
| Void Expense / Supplier Payment | Reversal Journal กลับเดบิต/เครดิตของต้นฉบับ | Reversal Journal กลับเดบิต/เครดิตของต้นฉบับ |

Journal ทุกชุดสร้างใน D1 batch เดียวกับการเปลี่ยนสถานะ/บันทึกธุรกรรมต้นทาง และ Post ผ่าน Trigger ที่ตรวจว่ามีอย่างน้อย 2 บรรทัดและ Debit เท่ากับ Credit

Auto Journal ใช้ `origin_type` + `origin_id` ป้องกันการสร้างซ้ำ และใส่ `financial_account_id = NULL` โดยตั้งใจ เพราะ Phase 2.0 ยังคำนวณยอดบัญชีเงินสด/ธนาคารจากธุรกรรมต้นทางอยู่ หากผูกบัญชีการเงินใน Auto Journal ซ้ำจะทำให้ยอด operational balance ถูกนับสองครั้ง

## 5. ข้อจำกัดและกฎหลัง Cutover

- Expense และ Supplier Payment ที่ลงวันที่ก่อน Cutover จะถูกปฏิเสธ เพราะระบบไม่สร้าง Auto Journal ย้อนหลังให้รายการเหล่านั้น
- บัญชีเงินสด/ธนาคารที่สร้างใหม่ต้องกำหนด `opening_balance_date` ไม่ก่อน Cutover
- Account Transfer ใหม่ต้องลงวันที่ไม่ก่อน Cutover
- ไม่อนุญาตวันที่อนาคต
- Expense/Supplier Payment รุ่นเก่าก่อน Cutover ไม่มี Journal ต้นฉบับ จึงไม่สามารถ Void ผ่าน Workflow ปกติได้ ให้ผู้ทำบัญชีบันทึกรายการปรับปรุงแทน
- Supplier Payment ที่มีเงินจ่ายล่วงหน้าและถูกนำไปตัด AP ด้วย GR ภายหลังแล้ว จะถูกป้องกันไม่ให้ Void อัตโนมัติ เพื่อไม่ให้ Advance/เจ้าหนี้ผิด
- เงินจ่าย Supplier ที่ไม่จัดสรร PO จะบันทึกเป็น Supplier Advance (1301) ไม่ใช่หัก AP PO ใดโดยอัตโนมัติ
- Quick Stock In ที่ไม่มี PO จะเครดิต Accounts Payable (2101) ตาม Supplier และรวมใน AP
- Journal ที่ Post แล้วแก้ไข/ลบไม่ได้ หากมีข้อผิดพลาดต้องใช้ Reversal หรือรายการปรับปรุงที่ตรวจสอบย้อนกลับได้

## 6. General Ledger

เพิ่มแท็บ **บัญชีแยกประเภท** ในหน้า **การเงินและบัญชี**

API:

```text
GET /api/accounting/general-ledger?accountCode=1101&fromDate=YYYY-MM-DD&toDate=YYYY-MM-DD
```

Owner only; ส่งผลลัพธ์:
- บัญชีที่เลือก
- ยอดยกมาก่อนงวด
- ยอดเดบิตและเครดิตในงวด
- รายการ Journal ที่ Post แล้ว พร้อมต้นทางและรายละเอียด
- ยอดคงเหลือสะสม (Running/Closing Balance)

GL แสดงรายละเอียด Auto Journal ตั้งแต่ Cutover เป็นต้นไป ส่วนธุรกรรมก่อน Cutover แสดงเป็น Opening Position Journal ไม่ได้ Backfill เป็น Journal แยกต่อใบเสร็จ/ใบรับสินค้า

## 7. วิธีติดตั้งบน Windows (Local เท่านั้น)

### 7.1 สำรองข้อมูล

หยุด Local Server ด้วย `Ctrl+C` แล้วเปิด Terminal ที่ Root โครงการ (โฟลเดอร์เดียวกับ `package.json`)

```bash
npx wrangler d1 export grocery-store-management --local --output=backup-before-phase2.1.sql
```

สำรอง Source Code หรือ Commit Git ก่อนคัดลอกไฟล์

### 7.2 คัดลอกไฟล์

แตก ZIP แล้วคัดลอก:

- `src/` ไปทับ `src/` เดิม
- `migrations/0015_automated_accounting_general_ledger.sql` ไปไว้ใน `migrations/` เดิม
- `SKILL.md` ไปไว้ที่ Root โครงการ ทับไฟล์ Skill รุ่นเดิม

เก็บ `migrations/0001` ถึง `0014` และไฟล์ตั้งค่าเดิม (`package.json`, `wrangler.jsonc`, `tsconfig.json`, `vite.config.ts`, `worker-configuration.d.ts`) ไว้ ห้ามแทนที่ด้วยไฟล์ตั้งค่าจาก ZIP รุ่นเก่า

### 7.3 ตรวจ Migration และ Apply เฉพาะ Local

```bash
npx wrangler d1 migrations list grocery-store-management --local
```

ตรวจว่ามี Migration 0015 เป็น Pending แล้วจึงรัน:

```bash
npx wrangler d1 migrations apply grocery-store-management --local
```

ตรวจอีกครั้ง:

```bash
npx wrangler d1 migrations list grocery-store-management --local
```

ต้องเห็น Migration 0015 Applied

### 7.4 ตรวจ Typecheck / Build / Run

```bash
npm run typecheck
npm run build
npx wrangler dev
```

ทุกคำสั่ง D1 ใช้ `--local` เท่านั้น ห้ามเพิ่ม `--remote` และห้าม Deploy โดยไม่มีการอนุมัติจากผู้ใช้

## 8. ตรวจ Cutover และ Opening Position

หลัง Apply Migration ตรวจวันที่ Cutover:

```bash
npx wrangler d1 execute grocery-store-management --local --command="SELECT cutover_date, enabled, created_at FROM accounting_automation_settings WHERE id='default';"
```

ตรวจ Journal เปิดยอด:

```bash
npx wrangler d1 execute grocery-store-management --local --command="SELECT je.entry_number,je.entry_date,je.status,SUM(jl.debit_satang) AS debit_satang,SUM(jl.credit_satang) AS credit_satang FROM journal_entries je JOIN journal_lines jl ON jl.journal_entry_id=je.id WHERE je.origin_type='opening_balance_import' GROUP BY je.id;"
```

ยอดเดบิตต้องเท่ากับเครดิต หากไม่มีสินค้าคงเหลือ/เจ้าหนี้/เงิน/ภาษีที่ต้องนำเข้า อาจไม่มี Opening Position Journal ซึ่งต้องตรวจยอดก่อนใช้งาน

ตรวจรายการเปิดยอดต่อ PO:

```bash
npx wrangler d1 execute grocery-store-management --local --command="SELECT po.po_number,op.received_satang,op.allocated_paid_satang,op.opening_payable_satang,op.opening_advance_satang FROM accounting_opening_po_positions op JOIN purchase_orders po ON po.id=op.purchase_order_id ORDER BY po.po_number;"
```

## 9. แผนทดสอบ Phase 2.1

ทำหลัง Typecheck/Build ผ่านและ Apply Migration Local เรียบร้อยแล้ว ใช้รายการทดสอบใหม่ที่เกิดหลัง Cutover อย่าแก้ธุรกรรมเก่าเพื่อบังคับให้มี Journal

1. **POS Sale:** ขายสินค้า 1 รายการด้วยเงินสด/โอน ตรวจว่ามี Journal `origin_type='sale'` เดบิตเงินรับ เครดิตรายได้/VAT และเดบิต COGS เครดิต Inventory
2. **Goods Receipt:** สร้างใบรับใหม่ ส่งและอนุมัติ ตรวจ Journal `goods_receipt` และยอด Inventory/AP; ถ้ามี Supplier Advance เดิม ให้ตรวจว่าถูกนำมาตัดตาม PO
3. **Sales Return:** คืนสินค้าและให้ Owner อนุมัติ ตรวจ Journal `sales_return`; ทดสอบทั้ง `resellable` และ `damaged` โดยรายการชำรุดต้องไม่กลับ Inventory/COGS
4. **Expense:** บันทึกค่าใช้จ่ายใหม่ ตรวจ Journal `expense`; จากนั้น Void พร้อมเหตุผล ตรวจ Reversal origin `expense_void`
5. **Supplier Payment:** บันทึกการชำระแบบจัดสรร PO และแบบเงินล่วงหน้า ตรวจ Dr AP/Advance และ Cr Cash/Bank; Void รายการที่ยังไม่มี Advance ถูกนำไปใช้ ตรวจ Reversal
6. **General Ledger:** เข้าแท็บบัญชีแยกประเภท เลือก 1101/1102/1200/2101/4101/5101/6101 แล้วกดค้นหา ตรวจ Opening, Debit, Credit และ Closing Balance
7. **P&L:** เปรียบเทียบรายได้/คืน/COGS/Expense กับ Dashboard ในช่วงวันที่เดียวกัน; ทดสอบคืนสินค้าบางส่วนหลายครั้งและ VAT ที่มีเศษสตางค์
8. **Idempotency:** ตรวจว่า Sale/GR/Expense/Payment เดียวมี Auto Journal เพียงหนึ่งรายการต่อ `origin_type + origin_id`
9. **Immutability:** ทดลองแก้ Journal ที่ Post แล้ว ต้องถูก Trigger ปฏิเสธ
10. **Cutover Guard:** ทดสอบสร้างบัญชีใหม่, Transfer, Expense หรือ Supplier Payment ก่อน Cutover ระบบต้องปฏิเสธรายการนั้น
11. **Staff Permission:** Login Staff แล้ว GET `/api/accounting/overview` และ `/api/accounting/general-ledger` ต้องไม่ได้ข้อมูลการเงิน (403)

ตัวอย่างตรวจ Journal Auto:

```bash
npx wrangler d1 execute grocery-store-management --local --command="SELECT origin_type,origin_id,entry_number,entry_date,status FROM journal_entries WHERE origin_type IS NOT NULL ORDER BY created_at DESC LIMIT 30;"
```

ตรวจสมดุล Debit/Credit:

```bash
npx wrangler d1 execute grocery-store-management --local --command="SELECT je.entry_number,SUM(jl.debit_satang) AS debit_satang,SUM(jl.credit_satang) AS credit_satang FROM journal_entries je JOIN journal_lines jl ON jl.journal_entry_id=je.id WHERE je.status='posted' GROUP BY je.id HAVING debit_satang<>credit_satang;"
```

คำสั่งสุดท้ายควรไม่คืนแถวใด ๆ

## 10. สิ่งที่ยังไม่ใช่ขอบเขต Phase 2.1

- ยังไม่มี Auto Journal สำหรับการซื้อทุกประเภท/ทุกขั้นตอนก่อน GR approval; บันทึกเมื่อ Goods Receipt ได้รับอนุมัติ
- ยังไม่ Backfill Journal ทีละรายการสำหรับธุรกรรมก่อน Cutover
- ยังไม่ใช่ระบบบัญชี/งบการเงินรับรองตามมาตรฐานบัญชีหรือระบบยื่นภาษี
- VAT payable และรายได้/ต้นทุนเป็นพื้นฐานตามกฎภาษีและวิธี WAC ปัจจุบัน ยังต้องให้ผู้ทำบัญชีตรวจสอบก่อนใช้ยื่นภาษี
- ยังไม่มี Bank API และการจับคู่ Bank Statement แบบรายบรรทัด

Phase 2.1 ควรถูกทดสอบใน Local D1 และตรวจสอบกับผู้ทำบัญชีก่อนใช้กับบัญชีจริงหรือ Deploy
