# Phase 1.4-A — Inventory Foundation (ภาษาไทย)

## สิ่งที่เพิ่ม
- Migration `0005_inventory_foundation.sql` เพิ่มสถานะใบรับสินค้าและข้อมูลผู้สร้าง/ผู้อนุมัติ/ผู้ปฏิเสธ เพื่อรองรับ Workflow Staff → Owner ใน Phase 1.4-B
- API `GET /api/inventory` สำหรับดูยอดคงเหลือจากผลรวม `inventory_lots.remaining_qty` และคำนวณต้นทุนเฉลี่ยถ่วงน้ำหนักจากมูลค่าคงเหลือของ Lot
- API `GET /api/inventory/movements` สำหรับอ่าน Stock Ledger ล่าสุด
- หน้าเมนูคลังสินค้า แสดงยอดคงเหลือ จำนวน Lot ต้นทุนเฉลี่ย วันหมดอายุใกล้สุด และประวัติ Stock Movement
- Owner และ Staff ดูข้อมูลคลังสินค้าได้ แต่ยังไม่มีสิทธิ์แก้ไขยอดคงเหลือจากหน้าจอนี้

## วิธีติดตั้ง
1. สำรองโครงการเดิมและหยุด `npx wrangler dev` ด้วย Ctrl+C
2. คัดลอก `src/` จาก ZIP ไปทับ `src/` ในโครงการเดิม
3. คัดลอก `migrations/0005_inventory_foundation.sql` ไปไว้ในโฟลเดอร์ `migrations/` เดิม
4. เปิด Terminal ที่โฟลเดอร์โครงการ แล้วรัน `npx wrangler d1 migrations apply grocery-store-management --local`
5. รัน `npm run typecheck` และ `npm run build`
6. รัน `npx wrangler dev` แล้วเปิดเมนูคลังสินค้า

## ข้อควรระวัง
- Migration นี้เป็น Local เท่านั้นในขั้นตอนทดสอบ ห้ามใช้ `--remote` ในตอนนี้
- Migration เพิ่มคอลัมน์ให้ `goods_receipts` และสร้าง Index ไม่ลบหรือแก้ยอดสินค้าเดิม
- Phase นี้เป็นหน้าดูยอดคงเหลือและ Stock Ledger เท่านั้น ยังไม่มีฟังก์ชันรับสินค้าเข้าหรืออนุมัติใบรับสินค้า (จะทำใน Phase 1.4-B)
- สต็อกจะเกิดจาก Lot ที่มีอยู่ใน `inventory_lots` เท่านั้น
