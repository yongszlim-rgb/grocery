# Phase 1.7 — Purchasing Reports & Supplier Cost Analysis

ต่อยอดจาก Source Code Phase 1.6 โดยเพิ่มรายงานแบบอ่านข้อมูลอย่างเดียว และไม่เปลี่ยนแปลงรายการ PO, Goods Receipt, Inventory Lot, Stock Movement หรือ WAC เดิม

## ความสามารถที่เพิ่ม

1. รายงานยอดจัดซื้อจาก PO ในช่วง 7 / 30 / 90 / 365 วัน
   - จำนวน PO ที่ส่งสั่งซื้อแล้ว (ไม่นับ Draft และ Cancelled)
   - มูลค่า PO หลังหักจำนวนที่ยกเลิก
   - จำนวน PO ที่ยังเปิดดำเนินการ
2. รายงานการรับสินค้าจริง
   - นับเฉพาะ Goods Receipt สถานะ `approved`
   - มูลค่ารับจริงคำนวณจาก `received_qty × unit_cost_satang`
   - แสดงจำนวนที่รับและจำนวนใบรับที่อนุมัติ
3. ประสิทธิภาพ Supplier
   - จำนวน PO และมูลค่าตาม PO
   - จำนวนใบรับที่อนุมัติ จำนวนรับจริง และมูลค่ารับจริง
   - ระยะเวลารับเฉลี่ยคำนวณจากวันที่สร้าง PO ถึงวันที่อนุมัติรับครั้งแรกของ PO ที่มีการรับสินค้า
4. เปรียบเทียบต้นทุนซื้อแยกตามสินค้าและ Supplier
   - ต้นทุนเฉลี่ยถ่วงน้ำหนัก = มูลค่ารับรวม ÷ จำนวนรับรวม
   - ต้นทุนต่ำสุด / สูงสุด / ล่าสุด ต่อหน่วย
   - ใช้รายการ Goods Receipt ที่อนุมัติแล้ว รวมทั้ง Quick Stock In ที่ระบุ Supplier
5. รายละเอียด PO สูงสุด 100 รายการ พร้อมจำนวนสั่ง จำนวนยกเลิก จำนวนรับ และค้างรับ
6. ส่งออก CSV ภาษาไทย (UTF-8 BOM) สำหรับ Supplier, การเปรียบเทียบต้นทุน และ PO
7. เพิ่มเมนู `รายงานจัดซื้อ / Supplier` สำหรับ Owner เท่านั้น และ API บังคับ `requireOwner` ฝั่ง Server

## คำจำกัดความของรายงาน

- **มูลค่า PO:** รวม `(ordered_qty - cancelled_qty) × unit_cost_satang` ของ PO ที่ไม่ใช่ Draft/Cancelled ตามวันที่สร้าง PO
- **มูลค่ารับจริง:** รวม `received_qty × unit_cost_satang` จาก Goods Receipt ที่ Owner อนุมัติแล้ว ตาม `approved_at` (fallback เป็น `received_at` สำหรับข้อมูลเดิม)
- **ต้นทุนเฉลี่ย Supplier/สินค้า:** เป็นค่าเฉลี่ยถ่วงน้ำหนักตามจำนวนรับ ไม่ใช่ค่าเฉลี่ยธรรมดาของราคาแต่ละใบรับ
- **ระยะเวลารับเฉลี่ย:** คำนวณเฉพาะ PO ที่มี Goods Receipt อนุมัติแล้ว โดยใช้วันอนุมัติรับครั้งแรก ลบวันที่สร้าง PO
- การกรอง Supplier ใช้กับทั้ง PO และ Goods Receipt; รายการเปรียบเทียบราคามาจากใบรับที่อนุมัติแล้ว

## ไฟล์ที่อยู่ในชุดนี้

- `src/server/index.ts` — เพิ่ม `GET /api/purchasing/reports` (Owner only)
- `src/client/main.tsx` — เพิ่มหน้ารายงานจัดซื้อและเมนู Owner-only
- `src/client/styles.css` — รูปแบบ Responsive ของรายงาน
- `migrations/0011_purchasing_reports_indexes.sql` — ดัชนีเพิ่มประสิทธิภาพการอ่านรายงาน

## วิธีติดตั้งบน Windows (Local เท่านั้น)

1. สำรอง Source Code และ Local D1 ก่อน
2. หยุด Local Server ด้วย `Ctrl+C`
3. แตก ZIP แล้วคัดลอก `src/` ไปทับ `src/` ในโครงการเดิม
4. คัดลอก `migrations/0011_purchasing_reports_indexes.sql` ไปไว้ใน `migrations/` เดิม
5. อย่าทับ `wrangler.jsonc`, `package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts` หรือ `worker-configuration.d.ts`
6. ตรวจสถานะ Migration และ Apply เฉพาะ Local:

```bash
npx wrangler d1 migrations list grocery-store-management --local
npx wrangler d1 migrations apply grocery-store-management --local
```

7. ตรวจ TypeScript และ Build:

```bash
npm run typecheck
npm run build
```

8. เปิดระบบ:

```bash
npx wrangler dev
```

## ลำดับทดสอบแนะนำ

1. Login ด้วย Owner และเข้าเมนู `รายงานจัดซื้อ / Supplier`
2. เลือกช่วงเวลา 30 วัน แล้วตรวจสอบมูลค่า PO และมูลค่ารับจริง
3. เลือก Supplier ทีละราย ตรวจสอบว่ายอดในตารางเปลี่ยนตาม Supplier
4. ตรวจสอบ Supplier ที่มีใบรับหลายครั้งว่า Weighted Average คำนวณจากมูลค่ารวม ÷ จำนวนรวม
5. ตรวจสอบต้นทุนต่ำสุด สูงสุด และล่าสุดต่อสินค้า
6. ตรวจสอบ PO ที่รับบางส่วนและรับครบว่าจำนวนค้างรับถูกต้อง
7. Export CSV ทั้งสามส่วน แล้วเปิดด้วย Excel ตรวจสอบภาษาไทยและยอดเงิน
8. Login ด้วย Staff แล้วตรวจสอบว่าไม่เห็นเมนู และเรียก API โดยตรงต้องถูกปฏิเสธ (403)

## ขอบเขตที่ยังไม่รวม

- ยังไม่ทำภาษีซื้อ / VAT ใบกำกับภาษีจาก Supplier
- ยังไม่รวมค่าขนส่ง ส่วนลดท้ายบิลเจ้าหนี้ หรือค่าใช้จ่าย landed cost ในต้นทุนต่อหน่วย
- ยังไม่มีการจัดอันดับ Supplier อัตโนมัติจากคุณภาพสินค้า/การส่งมอบ เพราะยังไม่มีข้อมูล QC/คะแนนในระบบ
- เป็นรายงานอ่านอย่างเดียว ไม่มีการแก้ไขธุรกรรมเดิม

## ความปลอดภัยและการ Deploy

- API รายงานใช้ `requireAuth` และ `requireOwner`
- ไม่รับค่ามูลค่า/ต้นทุนจาก Client มาคำนวณ รายงานอ่านจาก D1 โดยตรง
- Apply Migration ด้วย `--local` เท่านั้นในขั้นทดสอบ
- ไม่มีการ Deploy และไม่มีการแก้ไข Remote D1
