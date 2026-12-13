# Phase 1.3-A — Product & Category Backend API

ต่อยอดจาก Phase 1.2.1 โดยยังไม่ Deploy และไม่แก้ไข Remote D1

## สิทธิ์การใช้งาน
- Owner และ Staff ที่ Login แล้ว: อ่านรายการ/รายละเอียดสินค้าและหมวดหมู่ได้
- Owner เท่านั้น: เพิ่ม/แก้ไข/ปิดใช้งานสินค้าและหมวดหมู่
- ทุกการเปลี่ยนแปลงข้อมูลหลักบันทึกลง `audit_logs`
- API ไม่ส่ง `password_hash` หรือข้อมูลลับของผู้ใช้

## สิ่งที่เพิ่ม
- Migration `0004_product_catalog.sql`
  - Index สำหรับค้นหาหมวดหมู่ สินค้า และ Barcode
  - เพิ่มหน่วยนับเริ่มต้น `ชิ้น` หากยังไม่มี
- Category API: list, create, update/activate/deactivate
- Product API: list/search, detail, create, update/activate/deactivate
- ค้นหาสินค้าด้วยชื่อ, SKU และ Barcode
- รองรับ Barcode หลายรายการต่อสินค้า และป้องกันค่าซ้ำ
- ราคาขายจัดเก็บเป็นจำนวนเต็มสตางค์ เพื่อไม่ให้เกิดปัญหาเลขทศนิยม
- ป้องกันการปิดหมวดหมู่ที่ยังมีสินค้า Active

## API

| Method | Endpoint | สิทธิ์ | หน้าที่ |
|---|---|---|---|
| GET | `/api/categories` | Owner/Staff | รายการหมวดหมู่ |
| POST | `/api/categories` | Owner | สร้างหมวดหมู่ |
| PATCH | `/api/categories/:id` | Owner | แก้ชื่อ/เปิด/ปิดหมวดหมู่ |
| GET | `/api/products?search=คำค้น` | Owner/Staff | ค้นหาสินค้า |
| GET | `/api/products/:id` | Owner/Staff | รายละเอียดสินค้าและ Barcode |
| POST | `/api/products` | Owner | สร้างสินค้า |
| PATCH | `/api/products/:id` | Owner | แก้ไข/เปิด/ปิดสินค้า |

### ตัวอย่าง JSON สร้างสินค้า

```json
{
  "productCode": "SKU-0001",
  "name": "น้ำดื่ม 600 มล.",
  "description": "",
  "categoryId": null,
  "unitId": "unit-piece",
  "sellingPriceSatang": 700,
  "vatPriceMode": "inclusive",
  "minimumStock": 10,
  "expiryAlertDays": 30,
  "barcodes": ["8850000000001"]
}
```

`sellingPriceSatang: 700` หมายถึง 7.00 บาท; `vatPriceMode` ใช้ `inclusive`, `exclusive` หรือ `exempt`.

## วิธีติดตั้ง Local

1. สำรองโฟลเดอร์โปรเจกต์เดิมก่อน และหยุด `wrangler dev` ด้วย Ctrl+C
2. แตก ZIP แล้วคัดลอก `src/` และ `migrations/0004_product_catalog.sql` ไปยังโปรเจกต์เดิม
3. อย่านำ `wrangler.jsonc`, `.wrangler/` หรือไฟล์ตั้งค่าเฉพาะเครื่องไปเขียนทับ
4. จากโฟลเดอร์โปรเจกต์ รัน:

```bash
npx wrangler d1 migrations list grocery-store-management --local
npx wrangler d1 migrations apply grocery-store-management --local
npm run typecheck
npm run build
npx wrangler dev
```

ห้ามใช้ `--remote` และยังไม่ต้อง Deploy

## ทดสอบ API

หลัง Login แล้ว เปิด Browser DevTools > Console:

```js
// Owner: อ่านหมวดหมู่
fetch('/api/categories').then(r => r.json()).then(console.log)

// Owner: สร้างหมวดหมู่
fetch('/api/categories', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({name:'เครื่องดื่ม'})}).then(async r => ({status:r.status, body:await r.json()})).then(console.log)

// Owner/Staff: ค้นหาสินค้า
fetch('/api/products?search=น้ำ').then(r => r.json()).then(console.log)

// ทดสอบสิทธิ์: ขณะ Login เป็น Staff คำขอ POST/PATCH ควรได้ 403
```

ทดสอบสร้าง/แก้ไขจริงด้วย Owner ก่อน และตรวจว่า Staff อ่านได้แต่ POST/PATCH ได้ HTTP 403

## ขอบเขตของชุด A

ชุดนี้เป็น Backend API และ Migration เท่านั้น ยังไม่มีหน้าจอ Product/Category Management; จะทำใน Phase 1.3-B และ 1.3-C ต่อไป การรับสินค้า, Lot, ต้นทุนเฉลี่ย, POS และการตัดสต็อกยังไม่เปิดใน Phase นี้
