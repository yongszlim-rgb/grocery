# ระบบจัดการร้านขายของชำ (Foundation)

โครงการเริ่มต้นสำหรับ Grocery Store Management System ตาม Blueprint ที่ยืนยันแล้ว

## Technology

- React + TypeScript + Vite
- Hono API บน Cloudflare Workers
- Cloudflare D1
- Workers Static Assets
- Workers Free (D1 Time Travel ย้อนหลัง 7 วัน)

## สิ่งที่เตรียมไว้ใน Phase 1

- โครงสร้างโปรเจกต์ Frontend / Backend
- Modern Dashboard responsive
- Worker API: `/api/health` และ `/api/setup/status`
- D1 database binding เชื่อมกับฐานข้อมูล `grocery-store-management`
- Initial D1 migration สำหรับตารางหลัก
- Scripts สำหรับ local development, migration และ deploy

## ความปลอดภัยและข้อมูล

- จำนวนเงินเก็บเป็น integer satang (THB x 100) เพื่อหลีกเลี่ยงปัญหา floating point
- จำนวนสินค้าเป็นจำนวนเต็ม (ขายเป็นชิ้น)
- เวลาเก็บเป็น ISO-8601 UTC
- ห้ามเปิดใช้งานระบบขายจริงจนกว่าจะพัฒนา Authentication, Owner Setup, Authorization และ Business Transactions ครบ
- ห้ามใส่รหัสผ่านหรือ API token ลงใน source code

## เริ่มใช้งานในเครื่อง

ต้องติดตั้ง Node.js LTS และ npm ก่อน

```bash
npm install
npm run dev
```

Vite จะเปิดหน้า UI ที่ `http://localhost:5173` (โหมด UI preview)

หากต้องการทดสอบ Worker และ D1 ในเครื่อง:

```bash
npm run dev:worker
```

คำสั่งนี้จะ build frontend และเปิด Wrangler local server

## ตรวจสอบ Type และ Build

```bash
npm run cf-typegen
npm run typecheck
npm run build
```

## D1 Migrations

ตรวจสอบ migration:

```bash
npm run db:list
```

ใช้ฐานข้อมูล local:

```bash
npm run db:local
```

ใช้ฐานข้อมูล Cloudflare จริง (remote):

```bash
npm run db:remote
```

> คำสั่ง `db:remote` เปลี่ยนแปลง schema ของฐานข้อมูล Cloudflare จริง ควรตรวจสอบ migration ก่อนรันทุกครั้ง

## Deploy

```bash
npx wrangler login
npm run deploy
```

## Cloudflare Free plan

D1 Time Travel บน Workers Free ย้อนหลังได้ 7 วัน (Workers Paid ได้ 30 วัน) และมีโควตาการอ่าน/เขียนต่อวัน จึงควรติดตาม usage ก่อนเปิดใช้งานจริง

## สถานะ

Phase 1 Foundation — starter scaffold เท่านั้น ยังไม่ใช่ระบบพร้อมขายจริง

## Phase 1.2 — Authentication & Owner Setup

Phase 1.2 adds the first-owner setup flow, username/password login, server-side sessions, logout, role guards and authentication audit events.

### Install and run locally

```bash
npm install
npx wrangler d1 migrations apply grocery-store-management --local
npm run build
npx wrangler dev
```

Open the local URL printed by Wrangler. If the local database already has migration `0001`, Wrangler applies only the new `0002_auth_security.sql` migration. The first visit displays the Owner Setup form. Create the first Owner using:

- Display name: 2–80 characters
- Username: 4–32 characters, using `a-z`, `0-9`, `.`, `_`, or `-`
- Password: 12–128 characters

After setup, the browser receives an HttpOnly session cookie and the dashboard is shown. On later visits, use the Login screen. Logout revokes the current session.

### Security implemented

- Passwords are stored as PBKDF2-HMAC-SHA-256 hashes with a unique random salt and 210,000 iterations; plaintext passwords are never stored.
- Session tokens are generated from cryptographically secure random bytes. Only SHA-256 token hashes are stored in D1.
- Session cookie uses `HttpOnly`, `SameSite=Lax`, `Path=/`, a seven-day expiry, and `Secure` when served over HTTPS.
- Setup is one-time: the database insert itself checks that no Owner row exists, preventing a second first-owner setup in concurrent requests.
- POST authentication endpoints require a same-origin `Origin` header.
- Failed login attempts are throttled after eight failures per username/IP key in a 15-minute window.
- Login, logout and initial Owner setup are written to `audit_logs`.
- `requireAuth` and `requireOwner` middleware are exported for subsequent protected API routes.

### API endpoints

- `GET /api/health`
- `GET /api/setup/status`
- `POST /api/auth/setup`
- `POST /api/auth/login`
- `GET /api/auth/me`
- `POST /api/auth/logout`

All changes in this phase are intended for Local D1 testing first. Do not use `--remote` or deploy until the local flow has been verified and explicitly approved.
