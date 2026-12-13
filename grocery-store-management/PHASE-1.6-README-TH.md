# Phase 1.6 — Purchasing & Supplier Management

ชุดพัฒนาต่อยอดจาก Phase 1.5 เพิ่มการจัดการผู้จำหน่าย (Supplier), ใบสั่งซื้อ (Purchase Order / PO) และการเชื่อม PO กับ Goods Receipt เดิม โดยคง Workflow อนุมัติรับสินค้าโดย Owner ก่อนเพิ่มสต็อกจริง

## สิ่งที่เพิ่ม

### Supplier Management
- ดูรายชื่อผู้จำหน่ายที่เปิดใช้งาน
- Owner เพิ่ม แก้ไข และเปิด/ปิดใช้งาน Supplier
- เก็บรหัส Supplier, ชื่อ, เบอร์โทร, อีเมล, ที่อยู่, เลขประจำตัวผู้เสียภาษี และหมายเหตุ
- Staff ดู Supplier ที่เปิดใช้งานได้ แต่แก้ไขไม่ได้
- ป้องกันปิดใช้งาน Supplier ที่ยังมี PO หรือ Goods Receipt ที่กำลังดำเนินการ

### Purchase Order Management
- Owner สร้างและแก้ไข PO สถานะ Draft
- ระบุ Supplier, วันที่คาดว่าจะได้รับ, สินค้า, จำนวนสั่ง และต้นทุนต่อหน่วย
- คำนวณมูลค่า PO จากจำนวนสั่ง × ต้นทุนต่อหน่วย
- Owner ส่ง PO เป็น Ordered, ยกเลิก หรือปิด PO
- Owner และ Staff ดูรายการและรายละเอียด PO ได้
- แสดงจำนวนสั่ง, จำนวนรับที่ Owner อนุมัติแล้ว, จำนวนที่จองอยู่ในใบรับสินค้า Draft/Submitted และจำนวนที่ยังรับได้
- สถานะ PO: Draft, Ordered, Partially Received, Received, Closed และ Cancelled

### เชื่อม Purchase Order กับ Goods Receipt
- หน้า Stock In มีตัวเลือกอ้างอิง PO หรือเลือก Quick Stock In แบบเดิม
- เมื่อเลือก PO ระบบเติมสินค้า ต้นทุน และจำนวนคงเหลือที่รับได้ให้อัตโนมัติ
- รับสินค้าได้บางส่วนหรือรับครบตามจำนวนที่สั่ง
- ต้องระบุ Lot Number และวันหมดอายุของแต่ละบรรทัดตามเดิม
- ใบรับสินค้าจาก PO ต้องใช้ Supplier, สินค้า และต้นทุนต่อหน่วยให้ตรงกับ PO
- จำนวนในใบรับสินค้า Draft/Submitted จะถูกจองไว้ ป้องกันการสร้างใบรับซ้ำจนเกินจำนวนสั่ง
- มี Database Trigger ป้องกันการรับเกิน PO แม้มีคำขอหลายรายการพร้อมกัน
- PO จะเปลี่ยนเป็น Partially Received หรือ Received หลัง Owner อนุมัติ Goods Receipt เท่านั้น
- การอนุมัติยังใช้ขั้นตอนเดิม: สร้าง Inventory Lot, Stock Movement และปรับ Moving Weighted Average Cost

## สิทธิ์การใช้งาน

| การทำงาน | Owner | Staff |
|---|:---:|:---:|
| ดู Supplier | ✓ | ✓ (เฉพาะที่เปิดใช้งาน) |
| เพิ่ม/แก้ไข/ปิด Supplier | ✓ | – |
| สร้าง/แก้ไข PO Draft | ✓ | – |
| ส่ง PO เป็น Ordered | ✓ | – |
| ยกเลิก/ปิด PO | ✓ | – |
| ดู PO และรายละเอียด | ✓ | ✓ |
| สร้าง Goods Receipt อ้างอิง PO | ✓ | ✓ |
| ส่ง Goods Receipt | ✓ | ✓ |
| อนุมัติรับสินค้าเข้าสต็อก | ✓ | – |

## Migration

เพิ่มไฟล์ `migrations/0010_purchasing_workflow.sql`

- เพิ่ม Index ให้ Supplier, PO, PO Items และ Goods Receipt ที่อ้างอิง PO
- เพิ่ม Trigger ตรวจความสัมพันธ์ PO Item / Product / Supplier / ต้นทุนต่อหน่วย
- เพิ่ม Trigger ป้องกันจำนวนรับรวมในใบรับสินค้า Draft, Submitted และ Approved เกินจำนวนสั่งหักจำนวนยกเลิก
- ไม่มีการสร้างตาราง PO ซ้ำ เพราะ `purchase_orders` และ `purchase_order_items` มีอยู่ใน Initial Schema แล้ว

## วิธีติดตั้ง

1. สำรอง Source Code และ Local D1 ก่อน
2. หยุด Local Worker ด้วย `Ctrl+C`
3. แตก ZIP แล้วคัดลอกโฟลเดอร์ `src/` ไปทับ `src/` ในโครงการปัจจุบัน
4. คัดลอก `migrations/0010_purchasing_workflow.sql` ไปไว้ในโฟลเดอร์ `migrations/` เดิม
5. เก็บ `wrangler.jsonc`, `package.json`, `package-lock.json`, `worker-configuration.d.ts` และ Migration 0001–0009 เดิมไว้
6. ใช้ Local เท่านั้น:

```bash
npx wrangler d1 migrations apply grocery-store-management --local
npm run typecheck
npm run build
npx wrangler dev
```

อย่าใช้ `--remote` และอย่า Deploy ในขั้นตอนทดสอบนี้

## Test Checklist

### Supplier
- Owner เพิ่ม Supplier ใหม่พร้อมรหัสและข้อมูลติดต่อ
- แก้ไขข้อมูล Supplier
- ปิดใช้งาน Supplier ที่ไม่มี PO/GR เปิดอยู่
- ลองปิด Supplier ที่มี PO หรือ GR Draft/Submitted ต้องถูกปฏิเสธ
- Staff เห็น Supplier ที่ Active แต่ไม่มีปุ่มจัดการ

### Purchase Order
- Owner สร้าง PO Draft โดยเลือก Supplier และเพิ่มสินค้าอย่างน้อย 1 รายการ
- ตรวจสอบจำนวนสั่ง ต้นทุนต่อหน่วย และมูลค่ารวม
- แก้ไข PO Draft แล้วบันทึก
- ส่ง PO เป็น Ordered
- ตรวจสอบว่า Staff ไม่สามารถสร้าง/แก้ไข/ส่ง PO ผ่าน API ได้
- ยกเลิก PO ที่ยังไม่มีใบรับค้างอยู่

### PO → Goods Receipt → Inventory
- เลือก PO สถานะ Ordered ในหน้า Stock In
- ตรวจสอบว่าระบบเติมสินค้าและต้นทุนตาม PO
- รับสินค้าเพียงบางส่วน ระบุ Lot/วันหมดอายุ แล้วบันทึก Draft
- ตรวจสอบจำนวนที่จองใน PO และลองสร้างใบรับอีกใบให้เกินจำนวนสั่ง ต้องถูกปฏิเสธ
- Staff ส่งใบรับให้ Owner
- Owner อนุมัติ และตรวจว่าจำนวน Lot/Stock Movement/WAC เพิ่มตามจำนวนที่อนุมัติ
- ตรวจว่า PO เปลี่ยนเป็น Partially Received หากรับไม่ครบ
- รับส่วนที่เหลือผ่าน PO เดิม แล้วอนุมัติ ตรวจว่า PO เปลี่ยนเป็น Received
- ตรวจว่า PO ที่ Received ไม่สามารถรับเกินหรือเพิ่มใบรับใหม่ได้
- ทดสอบปิด PO ที่รับไม่ครบ: ระบบปิดยอดคงเหลือที่ยังไม่ได้รับ และไม่อนุญาตรับเพิ่ม
- ทดสอบ Quick Stock In แบบไม่อ้างอิง PO ว่ายังทำงานเหมือนเดิม

## ข้อจำกัดและหมายเหตุ

- มูลค่า PO ใน Phase นี้คำนวณจากจำนวนสั่ง × ต้นทุนต่อหน่วย โดยยังไม่แยก VAT ซื้อ (`vat_satang` เป็น 0) การจัดการภาษีซื้อ/ใบกำกับจาก Supplier ยังไม่อยู่ในขอบเขตนี้
- ต้นทุนต่อหน่วยใน Goods Receipt ที่อ้างอิง PO ต้องตรงกับต้นทุนที่ตกลงใน PO หากต้องการเปลี่ยนต้นทุน ให้แก้ PO ขณะยังเป็น Draft ก่อนส่งสั่งซื้อ
- ระบบทำเครื่องหมาย PO เป็น Ordered ภายในระบบเท่านั้น ยังไม่มีการส่ง PO ทางอีเมลหรือเชื่อมระบบ Supplier ภายนอก
- การรับสินค้าเข้าสต็อกจริงยังต้อง Owner อนุมัติ และเมื่ออนุมัติจะปรับ Inventory Lot, Stock Movement และ WAC ผ่าน Workflow เดิม
- ไม่มีการ Deploy และไม่มีการแก้ไข Cloudflare D1 Remote

## Validation ที่ทำในชุดพัฒนา

- ตรวจ Syntax ของ TypeScript/TSX ด้วย TypeScript transpile: ผ่าน
- Migration 0001–0010 ผ่าน SQLite in-memory execution
- ทดสอบ PO list/search และ PO detail SQL: ผ่าน
- ทดสอบ Trigger ป้องกันรับเกินจำนวน PO: ผ่าน
- ทดสอบปลดการจองเมื่อใบรับถูกปฏิเสธ: ผ่าน
- ทดสอบสถานะ PO เปลี่ยน Partially Received / Received หลังอนุมัติ: ผ่าน
- ทดสอบป้องกันต้นทุนรับเข้าไม่ตรง PO: ผ่าน
- Full `npm run typecheck` และ `npm run build` ยังต้องยืนยันในเครื่อง Windows ของผู้ใช้ เนื่องจากติดตั้ง Dependencies ในสภาพแวดล้อมจัดทำชุดพัฒนาไม่สำเร็จ
