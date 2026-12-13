# Phase 1.7 — Purchasing Reports Refresh & Date Filter Fix

ชุดแก้ไขต่อจาก `grocery-store-management-phase1.7.zip` สำหรับปัญหาเลือกช่วงเวลาแล้วไม่เห็นความเปลี่ยนแปลง และปุ่มรีเฟรชไม่มีสถานะตอบสนองที่ชัดเจน

## สิ่งที่แก้ไข

1. เปลี่ยนการกรองวันที่ของ PO และ Goods Receipt ทุกชุดจากการเทียบเฉพาะวันที่ (`date()`) เป็นช่วงเวลาแบบย้อนหลังจริง (`datetime('now', '-N days')`) และตัดข้อมูลที่มีเวลาในอนาคตออก
2. ใช้เงื่อนไขช่วงเวลาเดียวกันกับ Summary, Supplier Performance, Supplier Cost Analysis, Lead Time และ Purchase Order Report
3. กำหนด `Cache-Control: no-store, no-cache, must-revalidate` ให้ API รายงาน และเรียก API จาก Browser ด้วย `cache: 'no-store'` เพื่อให้รีเฟรชอ่านข้อมูลล่าสุด
4. เพิ่มสถานะ `กำลังรีเฟรช...` และเวลาอัปเดตล่าสุดบนหน้ารายงาน
5. เพิ่ม request sequence guard ป้องกันคำตอบจากการเปลี่ยนตัวกรองครั้งก่อนมาเขียนทับผลของตัวกรองล่าสุด
6. ไม่มีการเปลี่ยน Schema และไม่ต้องเพิ่ม Migration ใหม่

## ทำไมเลือก 7 วันและ 90 วันแล้วอาจได้ยอดเท่ากัน

ถ้ารายการ PO และ Goods Receipt ที่อนุมัติทั้งหมดเกิดขึ้นภายในช่วง 7 วันล่าสุด ทั้งรายงาน 7 วันและ 90 วันควรแสดงยอดเท่ากัน นั่นไม่ใช่ความผิดพลาดของตัวกรอง ให้ดูข้อความใต้แถบตัวกรองว่าระบุ `รายงานช่วง 7 วันล่าสุด` หรือ `รายงานช่วง 90 วันล่าสุด` และตรวจสอบเวลาอัปเดตล่าสุดประกอบ

การทดสอบตัวกรองให้เห็นยอดต่างกันจำเป็นต้องมีข้อมูล PO/GR ที่อยู่นอกช่วง 7 วัน แต่ยังอยู่ในช่วง 90 วัน ไม่ควรสร้างหรือแก้ข้อมูลธุรกรรมจริงเพียงเพื่อให้ตัวเลขต่างกัน

## วิธีติดตั้ง

1. สำรอง Source Code ปัจจุบัน
2. หยุด Local Server ด้วย `Ctrl+C`
3. แตก ZIP นี้
4. คัดลอกโฟลเดอร์ `src/` ไปทับ `src/` ในโครงการเดิม
5. ไม่ต้องเพิ่มหรือ Apply Migration เพราะไม่มีการเปลี่ยน Schema
6. ไม่ต้องแก้ไข `wrangler.jsonc`, `package.json`, `package-lock.json` หรือไฟล์ตั้งค่าอื่น

รันคำสั่ง:

```bash
npm run typecheck
npm run build
npx wrangler dev
```

## วิธีทดสอบ

1. Login ด้วย Owner แล้วเปิดเมนู `รายงานจัดซื้อ / Supplier`
2. เลือก 7 วัน สังเกตข้อความช่วงเวลาและเวลาอัปเดต
3. เลือก 90 วัน ตรวจว่าข้อความช่วงเวลาเปลี่ยนเป็น 90 วัน
4. กด `รีเฟรช` ต้องเห็นข้อความ `กำลังรีเฟรช...` และเปลี่ยนเวลาอัปเดตเมื่อโหลดสำเร็จ
5. กรอง Supplier และกดรีเฟรชเพื่อตรวจว่าตัวกรองยังคงอยู่
6. หากยอด 7 และ 90 วันเท่ากัน ให้ตรวจวันเวลาของ PO/GR ว่ามีรายการเก่ากว่า 7 วันหรือไม่

คำสั่งอ่านอย่างเดียวสำหรับตรวจจำนวนใบรับที่อยู่นอกช่วง 7 วัน:

```bash
npx wrangler d1 execute grocery-store-management --local --command="SELECT COUNT(*) AS approved_receipts_older_than_7_days, MIN(datetime(COALESCE(approved_at, received_at))) AS oldest_approved_receipt FROM goods_receipts WHERE status='approved' AND datetime(COALESCE(approved_at, received_at)) < datetime('now', '-7 days');"
```

ใช้ `--local` เท่านั้นในการทดสอบชุดนี้ ไม่มีการ Deploy และไม่มีการแก้ไข Remote D1
