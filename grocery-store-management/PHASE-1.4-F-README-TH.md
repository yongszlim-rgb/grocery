# Phase 1.4-F — POS Sales Management

ชุดพัฒนาต่อจาก Phase 1.4-E สำหรับระบบขายหน้าร้าน (Point of Sale) ของ Grocery Manager

## ความสามารถที่เพิ่ม

- เมนู **ขายสินค้า POS** ใช้งานได้สำหรับ Owner และ Staff
- ค้นหาสินค้าด้วยชื่อ, SKU และ Barcode
- รองรับเครื่องสแกน Barcode แบบ Keyboard Wedge: สแกนแล้วกด Enter
- แสดงสต็อกพร้อมขาย โดยไม่นับ Lot ที่หมดอายุแล้ว
- เพิ่มสินค้าในตะกร้า แก้ไขจำนวน และลบรายการ
- ส่วนลดท้ายบิลแบบจำนวนเงินบาท
- คำนวณ VAT ตาม VAT mode ของสินค้า (`inclusive`, `exclusive`, `exempt`)
- รองรับชำระเงินหนึ่งวิธีต่อบิล: เงินสด, โอนเงิน หรือ QR/พร้อมเพย์แบบตรวจสอบด้วยตนเอง
- เงินสดคำนวณเงินทอน
- สร้างเลขที่ใบเสร็จและบันทึกประวัติการขาย
- ตัดสต็อกจาก Lot ตาม FEFO โดยไม่ขาย Lot ที่หมดอายุ
- เก็บต้นทุน WAC ความละเอียดเต็มไว้ในรายการขาย เพื่อใช้ต่อยอดรายงานต้นทุนขาย
- ป้องกัน request ซ้ำด้วย client request ID
- พิมพ์ใบเสร็จรูปแบบกระดาษ 80 mm; หากเครื่องพิมพ์เป็น 58 mm ให้ปรับ `@page` และ `.receipt-print-area` ใน CSS
- เพิ่มเมนู **ประวัติการขาย** เพื่อค้นย้อนหลังและพิมพ์ใบเสร็จซ้ำ

## VAT และใบเสร็จ

- ค่าเริ่มต้นของระบบคือ 7% (700 basis points) สำหรับสินค้าที่ตั้ง VAT mode เป็นรวมภาษีหรือยังไม่รวมภาษี
- `inclusive`: ราคาขายรวม VAT แล้ว ระบบแยกส่วน VAT ออกจากราคาสุทธิ
- `exclusive`: ระบบบวก VAT เพิ่มจากราคาขาย
- `exempt`: ไม่คำนวณ VAT
- ระบบอ่านค่า `system_settings.setting_key = 'vat_rate_basis_points'` ได้ หากไม่มีค่าจะใช้ 700
- ใบเสร็จใน Phase นี้ **ไม่ใช่ใบกำกับภาษี** และยังไม่ได้เปิดใช้ระบบออกใบกำกับภาษีเต็มรูปแบบ
- QR/พร้อมเพย์เป็นการบันทึกการชำระเงินแบบ Manual เท่านั้น ยังไม่มีการเชื่อมต่อ Payment Gateway หรือยืนยันการโอนอัตโนมัติ
- รองรับวิธีชำระเงินหนึ่งวิธีต่อบิล ยังไม่รองรับ Split Payment

## การตัดสต็อกและความปลอดภัย

- Client ส่งเฉพาะ Product ID, จำนวน, Barcode, ส่วนลด และวิธีชำระเงิน
- Server เป็นผู้ตรวจราคาขาย, VAT mode, WAC, สต็อกที่ขายได้ และเลือก Lot ตาม FEFO จากฐานข้อมูลจริง
- Migration 0008 เพิ่ม Trigger ก่อนบันทึก `sale_out` เพื่อตรวจว่า Lot เป็นของสินค้านั้น ยังไม่หมดอายุ และมีจำนวนเพียงพอ จากนั้นจึงลด `remaining_qty`
- การสร้าง Sale, Sale Items, Payment, Stock Movements และ Audit Log ทำใน `D1Database.batch()` เดียวกัน หาก statement ใดล้มเหลว D1 จะยกเลิกทั้ง Batch
- ใช้ request ID ร่วมกับ unique index เพื่อป้องกันการบันทึกใบเสร็จซ้ำเมื่อส่งคำขอเดิมซ้ำ
- ไม่อนุญาตให้ขายเกินสต็อกที่พร้อมขาย
- การขายไม่เปลี่ยน Moving WAC; ใช้ WAC ปัจจุบันเป็นต้นทุน snapshot ของรายการขาย

## ไฟล์ที่อยู่ในชุดนี้

- `src/client/main.tsx`
- `src/client/styles.css`
- `src/server/index.ts`
- `migrations/0008_pos_sales.sql`

ไม่มีการเพิ่ม Library หรือ Dependency ใหม่

## วิธีติดตั้งบน Windows (Local เท่านั้น)

1. สำรองโฟลเดอร์โครงการเดิมและฐานข้อมูล Local ก่อน
2. หยุด `npx wrangler dev` ด้วย `Ctrl+C`
3. แตก ZIP นี้
4. คัดลอกโฟลเดอร์ `src/` จาก ZIP ไปทับ `src/` ในโครงการเดิม
5. คัดลอก `migrations/0008_pos_sales.sql` ไปไว้ในโฟลเดอร์ `migrations/` เดิม
6. อย่าทับ `wrangler.jsonc`, `worker-configuration.d.ts`, `.wrangler/`, `node_modules/` หรือ Migration 0001–0007
7. Apply Migration เฉพาะ Local:

```bash
npx wrangler d1 migrations apply grocery-store-management --local
```

8. ตรวจ TypeScript:

```bash
npm run typecheck
```

9. Build:

```bash
npm run build
```

10. เปิด Local Worker:

```bash
npx wrangler dev
```

**ห้ามใช้ `--remote` สำหรับการทดสอบ Phase นี้** และยังไม่มีการ Deploy

## แผนทดสอบ

### A. ค้นหาสินค้า

1. Login ด้วย Owner หรือ Staff
2. เปิดเมนู **ขายสินค้า POS**
3. ค้นหาด้วยชื่อสินค้าและ SKU
4. สแกน Barcode แล้วกด Enter
5. ตรวจว่าระบบเพิ่มสินค้าที่ตรงกันลงตะกร้า
6. ทดสอบสินค้าสต็อกเป็น 0 ต้องไม่สามารถเพิ่มเพื่อขายได้

### B. ตรวจจำนวนและยอดเงิน

1. เพิ่มสินค้าหลายรายการ
2. เพิ่ม/ลดจำนวนและลบรายการ
3. ใส่ส่วนลดท้ายบิล
4. ทดสอบเงินสดที่รับน้อยกว่ายอดสุทธิ ต้องยืนยันขายไม่ได้
5. ใส่เงินสดมากกว่ายอดสุทธิ ตรวจเงินทอน
6. ทดสอบโอนเงินและ QR/พร้อมเพย์แบบ Manual

### C. VAT

ทดสอบสินค้าแต่ละ VAT mode:

- Inclusive: ราคาขายรวม VAT แล้ว ไม่บวก VAT ซ้ำ
- Exclusive: บวก VAT เพิ่มจากราคาขาย
- Exempt: VAT เป็น 0

ตัวอย่างราคา inclusive 107.00 บาท และ VAT 7% ส่วน VAT ที่รวมอยู่ในราคาเท่ากับ 7.00 บาท (ก่อนมีส่วนลด)

### D. FEFO และการตัดสต็อก

1. เลือกสินค้าที่มีมากกว่า 1 Lot
2. ตรวจ Lot ที่ใกล้หมดอายุถูกนำไปตัดก่อน
3. ตรวจ Lot หมดอายุไม่ถูกนำไปขาย
4. ขายหลายชิ้นจนต้องใช้มากกว่า 1 Lot ตรวจ Stock Movement แยก Lot
5. ลองขายเกินจำนวนคงเหลือ ต้องได้รับข้อความเตือนและไม่มีการเปลี่ยนแปลงสต็อก
6. ตรวจ `inventory_lots.remaining_qty` หลังการขาย

### E. ใบเสร็จและประวัติ

1. ปิดการขายสำเร็จ
2. ตรวจเลขที่ใบเสร็จ ยอดสินค้า ส่วนลด VAT ยอดสุทธิ วิธีชำระ เงินรับและเงินทอน
3. พิมพ์ใบเสร็จ
4. เปิดเมนู **ประวัติการขาย** แล้วเปิดใบเสร็จเดิมและพิมพ์ซ้ำ
5. ตรวจ `sales`, `sale_items`, `payments`, `stock_movements` และ `audit_logs`

## ข้อจำกัดใน Phase นี้

- ยังไม่มีการยกเลิกบิล (Void), คืนสินค้า, เปิด/ปิดกะเงินสด หรือ Split Payment
- ยังไม่มีการเชื่อมต่อ Payment Gateway, PromptPay API หรือเครื่องรับบัตร
- ยังไม่มีใบกำกับภาษีเต็มรูปแบบ
- ระบบเป็น Online-only; ไม่รองรับการขาย Offline แล้ว Sync ภายหลัง
- การยืนยันการชำระผ่าน QR/โอนเงินต้องตรวจสอบโดยพนักงานก่อนเลือกบันทึกการขาย

## การเปลี่ยนแปลงฐานข้อมูล

Migration ใหม่เพียงไฟล์เดียว: `0008_pos_sales.sql`

เพิ่ม:
- `sales.cash_received_satang`
- `sales.change_satang`
- `sales.vat_rate_basis_points`
- `sales.client_request_id`
- `sale_items.unit_cost_microsatang`
- `sale_items.vat_price_mode_snapshot`
- `sale_items.product_code_snapshot`
- Index สำหรับการค้นประวัติ/ป้องกันคำขอซ้ำ
- Trigger `trg_pos_sale_out_guard` สำหรับตรวจ Lot และตัดจำนวนคงเหลือเมื่อบันทึก `sale_out`

ไม่มีการเปลี่ยนแปลง Cloudflare D1 Remote จากชุด Source นี้
