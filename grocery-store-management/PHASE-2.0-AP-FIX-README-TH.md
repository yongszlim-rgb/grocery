# Phase 2.0 — Accounts Payable Query Fix

## อาการ
หน้า `การเงินและบัญชี > รายงาน / ผังบัญชี > เจ้าหนี้การค้าแยกตาม Supplier` แสดงว่าไม่มีเจ้าหนี้ ทั้งที่ PO/GR มีข้อมูลรับสินค้าอนุมัติแล้ว

## สาเหตุที่แก้
ปรับ Query ใน `GET /api/accounting/overview` ส่วน `supplierPayables` จากการรวมยอด Supplier แล้วกรองด้วย `HAVING` ที่อ้าง SELECT aliases เป็นการคำนวณยอดระดับ PO ก่อน (`received_by_po`, `allocated_by_po`, `po_balances`) แล้วรวมเป็น Supplier (`supplier_totals`) และกรองด้วย `WHERE` ชั้นนอก เพื่อให้ผลรวมชัดเจนและไม่พึ่งพาการ resolve alias ใน HAVING

## ไฟล์ที่ต้องแทนที่
คัดลอกไฟล์ `src/server/index.ts` จาก ZIP นี้ไปทับไฟล์เดิมในโครงการ:

`src/server/index.ts`

ไม่มี Migration ใหม่ และไม่ต้องแก้ `src/client` หรือฐานข้อมูล

## ขั้นตอน
1. สำรองไฟล์ `src/server/index.ts` เดิม
2. หยุด `npx wrangler dev` ด้วย `Ctrl+C`
3. แทนที่ `src/server/index.ts` ด้วยไฟล์จาก ZIP
4. รัน `npm run typecheck`
5. รัน `npm run build`
6. เปิดระบบด้วย `npx wrangler dev`
7. Login ด้วย Owner > การเงินและบัญชี > รายงาน / ผังบัญชี แล้ว Refresh

## ผลที่คาดหวังจากข้อมูลทดสอบปัจจุบัน
Supplier `SUP001`:
- รับสินค้าจริง: ฿80.00
- ชำระที่จัดสรรให้ PO: ฿0.00
- เจ้าหนี้คงเหลือ: ฿80.00
- เงินจ่ายล่วงหน้าจากรายการที่จัดสรร PO เกินยอดรับ: ฿0.00

## การทดสอบ SQL ที่ทำ
ทดสอบ Query ใหม่บน SQLite ด้วยกรณี:
- รับสินค้า 4 + 6 ชิ้น ต้นทุน 800 สตางค์/ชิ้น: เจ้าหนี้ 8,000 สตางค์
- จัดสรรชำระ 500 สตางค์: เจ้าหนี้คงเหลือ 7,500 สตางค์
- มี PO อีกใบที่ยังไม่มีรับสินค้าแต่จัดสรรจ่าย 2,000 สตางค์: แสดงเงินจ่ายล่วงหน้า 2,000 สตางค์

ผล SQLite tests: PASS

หมายเหตุ: ยังต้องยืนยัน Full Typecheck/Production Build ในเครื่อง Windows ของผู้ใช้ การเปลี่ยนแปลงนี้แก้เฉพาะ Query สำหรับอ่านรายงาน ไม่เปลี่ยน PO, Goods Receipt, Lot, Stock Movement, WAC หรือ Supplier Payment และไม่ต้อง Apply Migration
