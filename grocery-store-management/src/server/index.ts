import { Hono, type MiddlewareHandler } from "hono";

interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
}

type AuthUser = {
  id: string;
  username: string;
  display_name: string;
  role: "owner" | "staff";
  is_active: number;
};

type AuthVariables = { user: AuthUser };
const api = new Hono<{ Bindings: Env; Variables: AuthVariables }>();
const SESSION_COOKIE = "grocery_session";
const SESSION_DAYS = 7;
const PASSWORD_ITERATIONS = 210_000;
const LOGIN_WINDOW_MINUTES = 15;
const LOGIN_MAX_FAILURES = 8;

const jsonError = (message: string, status: 400 | 401 | 403 | 404 | 409 | 429 | 500 | 503) =>
  new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}
function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - (normalized.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: toArrayBuffer(salt), iterations: PASSWORD_ITERATIONS },
    key,
    256,
  );
  return `pbkdf2$${PASSWORD_ITERATIONS}$${toBase64Url(salt)}$${toBase64Url(new Uint8Array(bits))}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algorithm, iterationsText, saltText, expectedText] = stored.split("$");
  const iterations = Number(iterationsText);
  if (algorithm !== "pbkdf2" || !Number.isInteger(iterations) || iterations < 100_000 || iterations > 1_000_000 || !saltText || !expectedText) {
    return false;
  }
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: toArrayBuffer(fromBase64Url(saltText)), iterations },
    key,
    256,
  );
  const actual = new Uint8Array(bits);
  const expected = fromBase64Url(expectedText);
  if (actual.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < actual.length; index += 1) difference |= actual[index] ^ expected[index];
  return difference === 0;
}

function getCookie(request: Request, name: string): string | null {
  const cookieHeader = request.headers.get("Cookie") ?? "";
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim();
  }
  return null;
}

function setSessionCookie(token: string, request: Request): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 24 * 60 * 60}${secure}`;
}

function clearSessionCookie(request: Request): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`;
}

function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await request.json();
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function textField(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

async function writeAudit(
  db: D1Database,
  actorUserId: string | null,
  action: string,
  entityType: string,
  entityId: string | null,
): Promise<void> {
  await db.prepare(
    "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id) VALUES (?, ?, ?, ?, ?)",
  ).bind(crypto.randomUUID(), actorUserId, action, entityType, entityId).run();
}

async function createSession(db: D1Database, userId: string, request: Request): Promise<string> {
  const token = toBase64Url(randomBytes(32));
  const tokenHash = await sha256(token);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await db.prepare("DELETE FROM user_sessions WHERE expires_at <= ?").bind(new Date().toISOString()).run();
  await db.prepare(
    "INSERT INTO user_sessions (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)",
  ).bind(crypto.randomUUID(), userId, tokenHash, expiresAt).run();
  return token;
}

async function getSessionUser(db: D1Database, request: Request): Promise<AuthUser | null> {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token || token.length > 128) return null;
  const tokenHash = await sha256(token);
  const row = await db.prepare(
    `SELECT u.id, u.username, u.display_name, u.role, u.is_active
     FROM user_sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.is_active = 1 LIMIT 1`,
  ).bind(tokenHash, new Date().toISOString()).first<AuthUser>();
  return row ?? null;
}

const requireAuth: MiddlewareHandler<{ Bindings: Env; Variables: AuthVariables }> = async (c, next) => {
  const user = await getSessionUser(c.env.DB, c.req.raw);
  if (!user) return c.json({ error: "กรุณาเข้าสู่ระบบก่อนใช้งาน" }, 401, { "Cache-Control": "no-store" });
  c.set("user", user);
  await next();
};

const requireOwner: MiddlewareHandler<{ Bindings: Env; Variables: AuthVariables }> = async (c, next) => {
  const user = c.get("user");
  if (user.role !== "owner") return c.json({ error: "คุณไม่มีสิทธิ์ดำเนินการนี้" }, 403, { "Cache-Control": "no-store" });
  await next();
};

api.use("/api/*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  await next();
});

api.get("/api/health", async (c) => {
  try {
    const result = await c.env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();
    return c.json({ status: result?.ok === 1 ? "ok" : "degraded", service: "grocery-store-management-api", database: result?.ok === 1 ? "connected" : "unknown" });
  } catch {
    return c.json({ status: "degraded", service: "grocery-store-management-api", database: "unavailable" }, 503);
  }
});

api.get("/api/setup/status", async (c) => {
  try {
    const owner = await c.env.DB.prepare("SELECT id FROM users WHERE role = 'owner' LIMIT 1").first<{ id: string }>();
    const user = await getSessionUser(c.env.DB, c.req.raw);
    return c.json({ setupRequired: !owner, authenticated: Boolean(user), user: user ? { id: user.id, username: user.username, displayName: user.display_name, role: user.role } : null });
  } catch {
    return c.json({ error: "Database schema is not ready." }, 503);
  }
});

api.post("/api/auth/setup", async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลที่ส่งมาไม่ถูกต้อง", 400);
  const username = textField(body.username, 32).toLowerCase();
  const displayName = textField(body.displayName, 80);
  const password = typeof body.password === "string" ? body.password : "";

  if (!/^[a-z0-9._-]{4,32}$/.test(username)) return jsonError("Username ต้องมี 4–32 ตัว และใช้ a-z, 0-9, จุด, ขีดกลาง หรือขีดล่าง", 400);
  if (displayName.length < 2) return jsonError("กรุณาระบุชื่อผู้ดูแลอย่างน้อย 2 ตัวอักษร", 400);
  if (password.length < 12 || password.length > 128) return jsonError("Password ต้องมีความยาว 12–128 ตัวอักษร", 400);

  try {
    const existingOwner = await c.env.DB.prepare("SELECT id FROM users WHERE role = 'owner' LIMIT 1").first<{ id: string }>();
    if (existingOwner) return jsonError("ระบบมีบัญชี Owner แล้ว กรุณาเข้าสู่ระบบ", 409);
    const passwordHash = await hashPassword(password);
    const userId = crypto.randomUUID();
    const result = await c.env.DB.prepare(
      `INSERT INTO users (id, username, display_name, password_hash, role, is_active)
       SELECT ?, ?, ?, ?, 'owner', 1
       WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'owner')`,
    ).bind(userId, username, displayName, passwordHash).run();
    if ((result.meta.changes ?? 0) !== 1) return jsonError("มีการตั้งค่า Owner จากคำขออื่นแล้ว กรุณาเข้าสู่ระบบ", 409);
    await writeAudit(c.env.DB, userId, "auth.owner_setup", "user", userId);
    const token = await createSession(c.env.DB, userId, c.req.raw);
    return c.json({ success: true, user: { id: userId, username, displayName, role: "owner" } }, 201, { "Set-Cookie": setSessionCookie(token, c.req.raw) });
  } catch (error) {
    const message = error instanceof Error && error.message.includes("UNIQUE") ? "Username นี้ถูกใช้งานแล้ว" : "ไม่สามารถตั้งค่าบัญชี Owner ได้ กรุณาลองใหม่";
    return jsonError(message, 400);
  }
});

api.post("/api/auth/login", async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลที่ส่งมาไม่ถูกต้อง", 400);
  const username = textField(body.username, 32).toLowerCase();
  const password = typeof body.password === "string" ? body.password : "";
  if (!username || !password || password.length > 128) return jsonError("Username หรือ Password ไม่ถูกต้อง", 401);

  try {
    const ip = c.req.header("cf-connecting-ip") ?? "local";
    const identifierHash = await sha256(`${username}:${ip}`);
    await c.env.DB.prepare("DELETE FROM auth_login_attempts WHERE julianday(created_at) < julianday('now', '-1 day')").run();
    const attempts = await c.env.DB.prepare(
      "SELECT COUNT(*) AS total FROM auth_login_attempts WHERE identifier_hash = ? AND succeeded = 0 AND julianday(created_at) >= julianday('now', '-15 minutes')",
    ).bind(identifierHash).first<{ total: number }>();
    if ((attempts?.total ?? 0) >= LOGIN_MAX_FAILURES) return jsonError("พยายามเข้าสู่ระบบหลายครั้งเกินไป กรุณารอ 15 นาทีแล้วลองใหม่", 429);

    const user = await c.env.DB.prepare(
      "SELECT id, username, display_name, password_hash, role, is_active FROM users WHERE username = ? COLLATE NOCASE LIMIT 1",
    ).bind(username).first<AuthUser & { password_hash: string }>();
    const valid = Boolean(user && user.is_active === 1 && await verifyPassword(password, user.password_hash));
    await c.env.DB.prepare(
      "INSERT INTO auth_login_attempts (id, identifier_hash, succeeded) VALUES (?, ?, ?)",
    ).bind(crypto.randomUUID(), identifierHash, valid ? 1 : 0).run();
    if (!valid || !user) return jsonError("Username หรือ Password ไม่ถูกต้อง", 401);

    await c.env.DB.prepare("DELETE FROM auth_login_attempts WHERE identifier_hash = ? AND succeeded = 0").bind(identifierHash).run();
    const token = await createSession(c.env.DB, user.id, c.req.raw);
    await writeAudit(c.env.DB, user.id, "auth.login", "user", user.id);
    return c.json({ success: true, user: { id: user.id, username: user.username, displayName: user.display_name, role: user.role } }, 200, { "Set-Cookie": setSessionCookie(token, c.req.raw) });
  } catch {
    return jsonError("ระบบเข้าสู่ระบบขัดข้องชั่วคราว กรุณาลองใหม่", 503);
  }
});

api.get("/api/auth/me", requireAuth, (c) => {
  const user = c.get("user");
  return c.json({ authenticated: true, user: { id: user.id, username: user.username, displayName: user.display_name, role: user.role } });
});

api.post("/api/auth/logout", requireAuth, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง", 403);
  const user = c.get("user");
  const token = getCookie(c.req.raw, SESSION_COOKIE);
  if (token) await c.env.DB.prepare("DELETE FROM user_sessions WHERE token_hash = ?").bind(await sha256(token)).run();
  await writeAudit(c.env.DB, user.id, "auth.logout", "user", user.id);
  return c.json({ success: true }, 200, { "Set-Cookie": clearSessionCookie(c.req.raw) });
});

// Owner-only staff administration. Never return password_hash to the client.
api.get("/api/users", requireAuth, requireOwner, async (c) => {
  try {
    const result = await c.env.DB.prepare(
      `SELECT id, username, display_name AS displayName, role, is_active AS isActive,
              created_at AS createdAt, updated_at AS updatedAt
       FROM users ORDER BY CASE role WHEN 'owner' THEN 0 ELSE 1 END, username COLLATE NOCASE`,
    ).all();
    return c.json({ users: result.results ?? [] });
  } catch {
    return jsonError("ไม่สามารถโหลดรายชื่อผู้ใช้งานได้", 503);
  }
});

api.post("/api/users", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลที่ส่งมาไม่ถูกต้อง", 400);
  const username = textField(body.username, 32).toLowerCase();
  const displayName = textField(body.displayName, 80);
  const password = typeof body.password === "string" ? body.password : "";
  if (!/^[a-z0-9._-]{4,32}$/.test(username)) return jsonError("Username ต้องมี 4–32 ตัว และใช้ a-z, 0-9, จุด, ขีดกลาง หรือขีดล่าง", 400);
  if (displayName.length < 2) return jsonError("กรุณาระบุชื่อพนักงานอย่างน้อย 2 ตัวอักษร", 400);
  if (password.length < 12 || password.length > 128) return jsonError("Password ต้องมีความยาว 12–128 ตัวอักษร", 400);
  const userId = crypto.randomUUID();
  try {
    const passwordHash = await hashPassword(password);
    await c.env.DB.batch([
      c.env.DB.prepare(
        "INSERT INTO users (id, username, display_name, password_hash, role, is_active) VALUES (?, ?, ?, ?, 'staff', 1)",
      ).bind(userId, username, displayName, passwordHash),
      c.env.DB.prepare(
        "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, after_json) VALUES (?, ?, 'user.staff_created', 'user', ?, ?)",
      ).bind(crypto.randomUUID(), c.get("user").id, userId, JSON.stringify({ username, displayName, role: "staff", isActive: 1 })),
    ]);
    return c.json({ success: true, user: { id: userId, username, displayName, role: "staff", isActive: 1 } }, 201);
  } catch (error) {
    if (error instanceof Error && /UNIQUE/i.test(error.message)) return jsonError("Username นี้ถูกใช้งานแล้ว", 409);
    return jsonError("ไม่สามารถสร้างบัญชี Staff ได้", 503);
  }
});

api.patch("/api/users/:id", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const targetId = c.req.param("id");
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลที่ส่งมาไม่ถูกต้อง", 400);
  const displayName = body.displayName === undefined ? undefined : textField(body.displayName, 80);
  const isActive = body.isActive;
  if (displayName !== undefined && displayName.length < 2) return jsonError("ชื่อที่แสดงต้องมีอย่างน้อย 2 ตัวอักษร", 400);
  if (isActive !== undefined && isActive !== true && isActive !== false) return jsonError("สถานะบัญชีไม่ถูกต้อง", 400);
  if (displayName === undefined && isActive === undefined) return jsonError("ไม่มีข้อมูลสำหรับแก้ไข", 400);

  try {
    const target = await c.env.DB.prepare("SELECT id, role, display_name, is_active FROM users WHERE id = ? LIMIT 1")
      .bind(targetId).first<{ id: string; role: "owner" | "staff"; display_name: string; is_active: number }>();
    if (!target) return jsonError("ไม่พบบัญชีผู้ใช้งาน", 400);
    if (target.role !== "staff") return jsonError("API นี้อนุญาตให้จัดการบัญชี Staff เท่านั้น", 403);
    const nextName = displayName ?? target.display_name;
    const nextActive = isActive === undefined ? target.is_active : (isActive ? 1 : 0);
    const now = new Date().toISOString();
    const statements = [
      c.env.DB.prepare("UPDATE users SET display_name = ?, is_active = ?, updated_at = ? WHERE id = ? AND role = 'staff'")
        .bind(nextName, nextActive, now, targetId),
    ];
    if (nextActive === 0) statements.push(c.env.DB.prepare("DELETE FROM user_sessions WHERE user_id = ?").bind(targetId));
    statements.push(c.env.DB.prepare(
      "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, before_json, after_json) VALUES (?, ?, ?, 'user', ?, ?, ?)",
    ).bind(crypto.randomUUID(), c.get("user").id, nextActive === 0 ? "user.staff_deactivated" : (target.is_active === 0 && nextActive === 1 ? "user.staff_activated" : "user.staff_updated"), targetId,
      JSON.stringify({ displayName: target.display_name, isActive: target.is_active }), JSON.stringify({ displayName: nextName, isActive: nextActive })));
    await c.env.DB.batch(statements);
    return c.json({ success: true, user: { id: targetId, displayName: nextName, role: "staff", isActive: nextActive } });
  } catch {
    return jsonError("ไม่สามารถแก้ไขบัญชี Staff ได้", 503);
  }
});

// Product & Category Management. Reads are available to authenticated Owner/Staff;
// all catalog mutations are Owner-only and audited.
function validVatMode(value: unknown): value is "inclusive" | "exclusive" | "exempt" {
  return value === "inclusive" || value === "exclusive" || value === "exempt";
}
function optionalId(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  return typeof value === "string" && value.length <= 80 ? value : undefined;
}
function barcodeList(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20) return null;
  const values = value.map((item) => typeof item === "string" ? item.trim() : "");
  if (values.some((item) => !item || item.length > 64 || !/^[0-9A-Za-z-]+$/.test(item))) return null;
  if (new Set(values).size !== values.length) return null;
  return values;
}

api.get("/api/categories", requireAuth, async (c) => {
  try {
    const result = await c.env.DB.prepare(
      `SELECT c.id, c.name, c.is_active AS isActive,
              (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.is_active = 1) AS activeProductCount
       FROM categories c ORDER BY c.name COLLATE NOCASE`,
    ).all();
    return c.json({ categories: result.results ?? [] });
  } catch {
    return jsonError("ไม่สามารถโหลดหมวดหมู่สินค้าได้", 503);
  }
});

api.post("/api/categories", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลที่ส่งมาไม่ถูกต้อง", 400);
  const name = textField(body.name, 80);
  if (name.length < 2) return jsonError("ชื่อหมวดหมู่ต้องมีอย่างน้อย 2 ตัวอักษร", 400);
  const id = crypto.randomUUID();
  try {
    await c.env.DB.batch([
      c.env.DB.prepare("INSERT INTO categories (id, name, is_active) VALUES (?, ?, 1)").bind(id, name),
      c.env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, after_json) VALUES (?, ?, 'category.created', 'category', ?, ?)")
        .bind(crypto.randomUUID(), c.get("user").id, id, JSON.stringify({ name, isActive: 1 })),
    ]);
    return c.json({ success: true, category: { id, name, isActive: 1, activeProductCount: 0 } }, 201);
  } catch (error) {
    if (error instanceof Error && /UNIQUE/i.test(error.message)) return jsonError("ชื่อหมวดหมู่นี้มีอยู่แล้ว", 409);
    return jsonError("ไม่สามารถสร้างหมวดหมู่ได้", 503);
  }
});

api.patch("/api/categories/:id", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลที่ส่งมาไม่ถูกต้อง", 400);
  const id = c.req.param("id");
  const name = body.name === undefined ? undefined : textField(body.name, 80);
  const isActive = body.isActive;
  if (name !== undefined && name.length < 2) return jsonError("ชื่อหมวดหมู่ต้องมีอย่างน้อย 2 ตัวอักษร", 400);
  if (isActive !== undefined && isActive !== true && isActive !== false) return jsonError("สถานะหมวดหมู่ไม่ถูกต้อง", 400);
  if (name === undefined && isActive === undefined) return jsonError("ไม่มีข้อมูลสำหรับแก้ไข", 400);
  try {
    const old = await c.env.DB.prepare("SELECT id, name, is_active FROM categories WHERE id = ?").bind(id)
      .first<{ id: string; name: string; is_active: number }>();
    if (!old) return jsonError("ไม่พบหมวดหมู่", 404);
    const nextActive = isActive === undefined ? old.is_active : (isActive ? 1 : 0);
    if (nextActive === 0) {
      const count = await c.env.DB.prepare("SELECT COUNT(*) AS count FROM products WHERE category_id = ? AND is_active = 1")
        .bind(id).first<{ count: number }>();
      if ((count?.count ?? 0) > 0) return jsonError("ไม่สามารถปิดหมวดหมู่ได้ เนื่องจากยังมีสินค้าเปิดใช้งานอยู่", 409);
    }
    const nextName = name ?? old.name;
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE categories SET name = ?, is_active = ? WHERE id = ?").bind(nextName, nextActive, id),
      c.env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, before_json, after_json) VALUES (?, ?, 'category.updated', 'category', ?, ?, ?)")
        .bind(crypto.randomUUID(), c.get("user").id, id, JSON.stringify({ name: old.name, isActive: old.is_active }), JSON.stringify({ name: nextName, isActive: nextActive })),
    ]);
    return c.json({ success: true, category: { id, name: nextName, isActive: nextActive } });
  } catch (error) {
    if (error instanceof Error && /UNIQUE/i.test(error.message)) return jsonError("ชื่อหมวดหมู่นี้มีอยู่แล้ว", 409);
    return jsonError("ไม่สามารถแก้ไขหมวดหมู่ได้", 503);
  }
});

api.get("/api/products", requireAuth, async (c) => {
  const search = (c.req.query("search") ?? "").trim().slice(0, 100);
  const categoryId = c.req.query("categoryId") ?? "";
  const active = c.req.query("active");
  const clauses: string[] = [];
  const values: (string | number)[] = [];
  if (search) {
    const escaped = search.replace(/[\\%_]/g, "\\$&");
    clauses.push("(p.name LIKE ? ESCAPE '\\' OR p.product_code LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM product_barcodes b WHERE b.product_id = p.id AND b.barcode LIKE ? ESCAPE '\\'))");
    values.push(`%${escaped}%`, `%${escaped}%`, `%${escaped}%`);
  }
  if (categoryId) { clauses.push("p.category_id = ?"); values.push(categoryId); }
  if (active === "1" || active === "0") { clauses.push("p.is_active = ?"); values.push(Number(active)); }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  try {
    const rows = await c.env.DB.prepare(
      `SELECT p.id, p.product_code AS productCode, p.name, p.description,
              p.category_id AS categoryId, c.name AS categoryName,
              p.unit_id AS unitId, u.name AS unitName, u.abbreviation AS unitAbbreviation,
              p.selling_price_satang AS sellingPriceSatang, p.vat_price_mode AS vatPriceMode,
              p.minimum_stock AS minimumStock, p.expiry_alert_days AS expiryAlertDays,
              p.is_active AS isActive, p.created_at AS createdAt, p.updated_at AS updatedAt,
              (SELECT json_group_array(barcode) FROM product_barcodes pb WHERE pb.product_id = p.id ORDER BY pb.is_primary DESC, pb.barcode) AS barcodes
       FROM products p LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN units u ON u.id = p.unit_id
       ${where} ORDER BY p.name COLLATE NOCASE LIMIT 500`,
    ).bind(...values).all();
    const products = (rows.results ?? []).map((row) => ({ ...row, barcodes: typeof row.barcodes === "string" ? JSON.parse(row.barcodes) as string[] : [] }));
    return c.json({ products });
  } catch {
    return jsonError("ไม่สามารถค้นหาสินค้าได้", 503);
  }
});

api.get("/api/products/:id", requireAuth, async (c) => {
  try {
    const product = await c.env.DB.prepare(
      `SELECT p.id, p.product_code AS productCode, p.name, p.description,
              p.category_id AS categoryId, c.name AS categoryName, p.unit_id AS unitId,
              u.name AS unitName, p.selling_price_satang AS sellingPriceSatang,
              p.vat_price_mode AS vatPriceMode, p.minimum_stock AS minimumStock,
              p.expiry_alert_days AS expiryAlertDays, p.is_active AS isActive
       FROM products p LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN units u ON u.id = p.unit_id WHERE p.id = ?`)
      .bind(c.req.param("id")).first<Record<string, unknown>>();
    if (!product) return jsonError("ไม่พบสินค้า", 404);
    const barcodes = await c.env.DB.prepare("SELECT barcode, is_primary AS isPrimary FROM product_barcodes WHERE product_id = ? ORDER BY is_primary DESC, barcode")
      .bind(c.req.param("id")).all();
    return c.json({ product: { ...product, barcodes: barcodes.results ?? [] } });
  } catch {
    return jsonError("ไม่สามารถโหลดรายละเอียดสินค้าได้", 503);
  }
});

api.post("/api/products", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลที่ส่งมาไม่ถูกต้อง", 400);
  const productCode = textField(body.productCode, 40).toUpperCase();
  const name = textField(body.name, 160);
  const description = textField(body.description, 1000) || null;
  const categoryId = body.categoryId === undefined ? null : optionalId(body.categoryId);
  const requestedUnitId = body.unitId === undefined ? null : optionalId(body.unitId);
  const sellingPriceSatang = body.sellingPriceSatang;
  const vatPriceMode = body.vatPriceMode ?? "inclusive";
  const minimumStock = body.minimumStock ?? 0;
  const expiryAlertDays = body.expiryAlertDays ?? 30;
  const barcodes = barcodeList(body.barcodes);
  if (!/^[A-Z0-9._-]{2,40}$/.test(productCode)) return jsonError("SKU ต้องมี 2–40 ตัว และใช้ A-Z, 0-9, จุด, ขีดกลาง หรือขีดล่าง", 400);
  if (name.length < 2) return jsonError("ชื่อสินค้าต้องมีอย่างน้อย 2 ตัวอักษร", 400);
  if (categoryId === undefined || requestedUnitId === undefined) return jsonError("รหัสหมวดหมู่หรือหน่วยนับไม่ถูกต้อง", 400);
  if (!Number.isSafeInteger(sellingPriceSatang) || (sellingPriceSatang as number) < 0) return jsonError("ราคาขายต้องเป็นจำนวนสตางค์ตั้งแต่ 0 ขึ้นไป", 400);
  if (!validVatMode(vatPriceMode)) return jsonError("รูปแบบ VAT ไม่ถูกต้อง", 400);
  if (!Number.isSafeInteger(minimumStock) || (minimumStock as number) < 0 || !Number.isSafeInteger(expiryAlertDays) || (expiryAlertDays as number) < 0) return jsonError("จำนวนขั้นต่ำหรือวันแจ้งเตือนไม่ถูกต้อง", 400);
  if (!barcodes) return jsonError("Barcode ต้องเป็นตัวอักษรหรือตัวเลข 1–64 ตัว และห้ามซ้ำกัน", 400);
  const id = crypto.randomUUID();
  try {
    if (categoryId) {
      const category = await c.env.DB.prepare("SELECT id FROM categories WHERE id = ? AND is_active = 1").bind(categoryId).first();
      if (!category) return jsonError("ไม่พบหมวดหมู่ที่เปิดใช้งาน", 400);
    }
    let unitId = requestedUnitId;
    if (unitId) {
      const unit = await c.env.DB.prepare("SELECT id FROM units WHERE id = ?").bind(unitId).first();
      if (!unit) return jsonError("ไม่พบหน่วยนับ", 400);
    } else {
      const unit = await c.env.DB.prepare("SELECT id FROM units WHERE name = 'ชิ้น' LIMIT 1").first<{ id: string }>();
      unitId = unit?.id ?? "unit-piece";
    }
    const statements = [c.env.DB.prepare(
      `INSERT INTO products (id, product_code, name, description, category_id, unit_id, selling_price_satang, vat_price_mode, minimum_stock, expiry_alert_days, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    ).bind(id, productCode, name, description, categoryId, unitId, sellingPriceSatang, vatPriceMode, minimumStock, expiryAlertDays)];
    barcodes.forEach((barcode, index) => statements.push(c.env.DB.prepare(
      "INSERT INTO product_barcodes (id, product_id, barcode, is_primary) VALUES (?, ?, ?, ?)",
    ).bind(crypto.randomUUID(), id, barcode, index === 0 ? 1 : 0)));
    statements.push(c.env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, after_json) VALUES (?, ?, 'product.created', 'product', ?, ?)")
      .bind(crypto.randomUUID(), c.get("user").id, id, JSON.stringify({ productCode, name, categoryId, unitId, sellingPriceSatang, vatPriceMode, minimumStock, expiryAlertDays, barcodes })));
    await c.env.DB.batch(statements);
    return c.json({ success: true, product: { id, productCode, name, categoryId, unitId, sellingPriceSatang, vatPriceMode, minimumStock, expiryAlertDays, isActive: 1, barcodes } }, 201);
  } catch (error) {
    if (error instanceof Error && /UNIQUE/i.test(error.message)) return jsonError("SKU หรือ Barcode นี้ถูกใช้งานแล้ว", 409);
    return jsonError("ไม่สามารถสร้างสินค้าได้", 503);
  }
});

api.patch("/api/products/:id", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const id = c.req.param("id");
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลที่ส่งมาไม่ถูกต้อง", 400);
  try {
    const old = await c.env.DB.prepare(
      `SELECT id, product_code, name, description, category_id, unit_id, selling_price_satang, vat_price_mode, minimum_stock, expiry_alert_days, is_active
       FROM products WHERE id = ?`).bind(id).first<Record<string, unknown>>();
    if (!old) return jsonError("ไม่พบสินค้า", 404);
    const code = body.productCode === undefined ? String(old.product_code) : textField(body.productCode, 40).toUpperCase();
    const name = body.name === undefined ? String(old.name) : textField(body.name, 160);
    const description = body.description === undefined ? old.description : (textField(body.description, 1000) || null);
    if (body.categoryId !== undefined && optionalId(body.categoryId) === undefined) return jsonError("รหัสหมวดหมู่ไม่ถูกต้อง", 400);
    if (body.unitId !== undefined && optionalId(body.unitId) === undefined) return jsonError("รหัสหน่วยนับไม่ถูกต้อง", 400);
    const categoryId = body.categoryId === undefined ? (old.category_id === null ? null : String(old.category_id)) : optionalId(body.categoryId)!;
    const unitId = body.unitId === undefined ? (old.unit_id === null ? null : String(old.unit_id)) : optionalId(body.unitId)!;
    const price = body.sellingPriceSatang === undefined ? Number(old.selling_price_satang) : body.sellingPriceSatang;
    const vat = body.vatPriceMode === undefined ? old.vat_price_mode : body.vatPriceMode;
    const min = body.minimumStock === undefined ? Number(old.minimum_stock) : body.minimumStock;
    const alert = body.expiryAlertDays === undefined ? Number(old.expiry_alert_days) : body.expiryAlertDays;
    const active = body.isActive === undefined ? Number(old.is_active) : (body.isActive === true ? 1 : body.isActive === false ? 0 : -1);
    const barcodes = body.barcodes === undefined ? null : barcodeList(body.barcodes);
    if (!/^[A-Z0-9._-]{2,40}$/.test(code) || name.length < 2) return jsonError("SKU หรือชื่อสินค้าไม่ถูกต้อง", 400);
    if (!Number.isSafeInteger(price) || Number(price) < 0 || !validVatMode(vat)) return jsonError("ราคาขายหรือรูปแบบ VAT ไม่ถูกต้อง", 400);
    if (!Number.isSafeInteger(min) || Number(min) < 0 || !Number.isSafeInteger(alert) || Number(alert) < 0 || (active !== 0 && active !== 1)) return jsonError("จำนวนขั้นต่ำ วันแจ้งเตือน หรือสถานะไม่ถูกต้อง", 400);
    if (body.barcodes !== undefined && !barcodes) return jsonError("Barcode ไม่ถูกต้องหรือซ้ำกัน", 400);
    if (categoryId) {
      const category = await c.env.DB.prepare("SELECT id FROM categories WHERE id = ? AND is_active = 1").bind(categoryId).first();
      if (!category) return jsonError("ไม่พบหมวดหมู่ที่เปิดใช้งาน", 400);
    }
    if (unitId) {
      const unit = await c.env.DB.prepare("SELECT id FROM units WHERE id = ?").bind(unitId).first();
      if (!unit) return jsonError("ไม่พบหน่วยนับ", 400);
    }
    const statements = [c.env.DB.prepare(
      `UPDATE products SET product_code = ?, name = ?, description = ?, category_id = ?, unit_id = ?, selling_price_satang = ?, vat_price_mode = ?, minimum_stock = ?, expiry_alert_days = ?, is_active = ?, updated_at = ? WHERE id = ?`,
    ).bind(code, name, description, categoryId, unitId, price, vat, min, alert, active, new Date().toISOString(), id)];
    if (barcodes) {
      statements.push(c.env.DB.prepare("DELETE FROM product_barcodes WHERE product_id = ?").bind(id));
      barcodes.forEach((barcode, index) => statements.push(c.env.DB.prepare("INSERT INTO product_barcodes (id, product_id, barcode, is_primary) VALUES (?, ?, ?, ?)")
        .bind(crypto.randomUUID(), id, barcode, index === 0 ? 1 : 0)));
    }
    statements.push(c.env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, before_json, after_json) VALUES (?, ?, 'product.updated', 'product', ?, ?, ?)")
      .bind(crypto.randomUUID(), c.get("user").id, id, JSON.stringify(old), JSON.stringify({ productCode: code, name, categoryId, unitId, sellingPriceSatang: price, vatPriceMode: vat, minimumStock: min, expiryAlertDays: alert, isActive: active, barcodes: barcodes ?? undefined })));
    await c.env.DB.batch(statements);
    return c.json({ success: true, product: { id, productCode: code, name, description, categoryId, unitId, sellingPriceSatang: price, vatPriceMode: vat, minimumStock: min, expiryAlertDays: alert, isActive: active } });
  } catch (error) {
    if (error instanceof Error && /UNIQUE/i.test(error.message)) return jsonError("SKU หรือ Barcode นี้ถูกใช้งานแล้ว", 409);
    return jsonError("ไม่สามารถแก้ไขสินค้าได้", 503);
  }
});

// Inventory read APIs. Stock is derived from approved lots; no client-supplied balance is trusted.
api.get("/api/inventory", requireAuth, async (c) => {
  try {
    const rows = await c.env.DB.prepare(
      `SELECT p.id AS productId, p.product_code AS productCode, p.name AS productName,
              p.minimum_stock AS minimumStock, u.name AS unitName,
              COALESCE(SUM(CASE WHEN l.remaining_qty > 0 THEN l.remaining_qty ELSE 0 END), 0) AS quantityOnHand,
              COUNT(DISTINCT CASE WHEN l.remaining_qty > 0 THEN l.id END) AS activeLotCount,
              COALESCE(
                CAST(ROUND(pc.average_cost_microsatang / 10000.0) AS INTEGER),
                pc.average_cost_satang,
                CASE WHEN SUM(CASE WHEN l.remaining_qty > 0 THEN l.remaining_qty ELSE 0 END) > 0
                     THEN CAST(ROUND(SUM(CASE WHEN l.remaining_qty > 0 THEN l.remaining_qty * l.unit_cost_satang ELSE 0 END) * 1.0 /
                          SUM(CASE WHEN l.remaining_qty > 0 THEN l.remaining_qty ELSE 0 END)) AS INTEGER)
                     ELSE NULL END) AS weightedAverageCostSatang,
              MIN(CASE WHEN l.remaining_qty > 0 THEN l.expiry_date ELSE NULL END) AS nearestExpiryDate
       FROM products p
       LEFT JOIN units u ON u.id = p.unit_id
       LEFT JOIN inventory_lots l ON l.product_id = p.id
       LEFT JOIN product_costs pc ON pc.product_id = p.id
       WHERE p.is_active = 1
       GROUP BY p.id, p.product_code, p.name, p.minimum_stock, u.name, pc.average_cost_satang, pc.average_cost_microsatang
       ORDER BY p.name COLLATE NOCASE`)
      .all<Record<string, unknown>>();
    const items = rows.results ?? [];
    const summary = items.reduce<{ productCount: number; totalQuantity: number; outOfStockCount: number; lowStockCount: number; productsWithExpiry: number }>((acc, item) => {
      const qty = Number(item.quantityOnHand ?? 0);
      acc.productCount += 1;
      acc.totalQuantity += qty;
      if (qty <= 0) acc.outOfStockCount += 1;
      else if (qty <= Number(item.minimumStock ?? 0)) acc.lowStockCount += 1;
      if (item.nearestExpiryDate) acc.productsWithExpiry += 1;
      return acc;
    }, { productCount: 0, totalQuantity: 0, outOfStockCount: 0, lowStockCount: 0, productsWithExpiry: 0 });
    return c.json({ summary, items });
  } catch {
    return jsonError("ไม่สามารถโหลดข้อมูลคลังสินค้าได้ กรุณาตรวจสอบ Migration 0005", 503);
  }
});

// Phase 1.4-C: Lot visibility, expiry alerts, and read-only FEFO allocation preview.
api.get("/api/inventory/lots", requireAuth, async (c) => {
  const search = textField(c.req.query("search"), 100).toLocaleLowerCase("th");
  const filter = c.req.query("status") ?? "all";
  if (!["all", "expired", "expiring", "valid", "no_expiry", "depleted"].includes(filter)) {
    return jsonError("ตัวกรองสถานะ Lot ไม่ถูกต้อง", 400);
  }
  try {
    const rows = await c.env.DB.prepare(
      `SELECT l.id, l.product_id AS productId, p.product_code AS productCode,
              p.name AS productName, l.lot_number AS lotNumber,
              l.received_date AS receivedDate, l.expiry_date AS expiryDate,
              l.received_qty AS receivedQty, l.remaining_qty AS remainingQty,
              l.unit_cost_satang AS unitCostSatang, p.expiry_alert_days AS expiryAlertDays,
              CASE
                WHEN l.remaining_qty <= 0 THEN 'depleted'
                WHEN l.expiry_date IS NULL THEN 'no_expiry'
                WHEN date(l.expiry_date) < date('now') THEN 'expired'
                WHEN date(l.expiry_date) <= date('now', '+' || p.expiry_alert_days || ' days') THEN 'expiring'
                ELSE 'valid'
              END AS expiryStatus,
              CASE WHEN l.expiry_date IS NULL THEN NULL
                   ELSE CAST(julianday(date(l.expiry_date)) - julianday(date('now')) AS INTEGER) END AS daysToExpiry
       FROM inventory_lots l JOIN products p ON p.id = l.product_id
       WHERE (? = '' OR lower(p.name) LIKE '%' || ? || '%' OR lower(p.product_code) LIKE '%' || ? || '%' OR lower(l.lot_number) LIKE '%' || ? || '%')
         AND (? = 'all' OR
              (? = 'depleted' AND l.remaining_qty <= 0) OR
              (? = 'expired' AND l.remaining_qty > 0 AND l.expiry_date IS NOT NULL AND date(l.expiry_date) < date('now')) OR
              (? = 'expiring' AND l.remaining_qty > 0 AND l.expiry_date IS NOT NULL AND date(l.expiry_date) >= date('now') AND date(l.expiry_date) <= date('now', '+' || p.expiry_alert_days || ' days')) OR
              (? = 'valid' AND l.remaining_qty > 0 AND l.expiry_date IS NOT NULL AND date(l.expiry_date) > date('now', '+' || p.expiry_alert_days || ' days')) OR
              (? = 'no_expiry' AND l.remaining_qty > 0 AND l.expiry_date IS NULL))
       ORDER BY CASE WHEN l.remaining_qty > 0 AND l.expiry_date IS NOT NULL AND date(l.expiry_date) < date('now') THEN 0
                     WHEN l.remaining_qty > 0 AND l.expiry_date IS NOT NULL THEN 1
                     WHEN l.remaining_qty > 0 THEN 2 ELSE 3 END,
                CASE WHEN l.expiry_date IS NULL THEN 1 ELSE 0 END,
                l.expiry_date ASC, l.received_date ASC, p.name COLLATE NOCASE`
    ).bind(search, search, search, search, filter, filter, filter, filter, filter, filter).all<Record<string, unknown>>();
    const lots = rows.results ?? [];
    const summaryRow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS lotCount,
              SUM(CASE WHEN remaining_qty > 0 AND expiry_date IS NOT NULL AND date(expiry_date) < date('now') THEN 1 ELSE 0 END) AS expiredCount,
              SUM(CASE WHEN remaining_qty > 0 AND expiry_date IS NOT NULL AND date(expiry_date) >= date('now') AND date(expiry_date) <= date('now', '+' || p.expiry_alert_days || ' days') THEN 1 ELSE 0 END) AS expiringCount,
              SUM(CASE WHEN remaining_qty > 0 AND expiry_date IS NULL THEN 1 ELSE 0 END) AS noExpiryCount,
              SUM(CASE WHEN remaining_qty <= 0 THEN 1 ELSE 0 END) AS depletedCount
       FROM inventory_lots l JOIN products p ON p.id = l.product_id`
    ).first<Record<string, number>>();
    const summary = {
      lotCount: Number(summaryRow?.lotCount ?? 0), expiredCount: Number(summaryRow?.expiredCount ?? 0),
      expiringCount: Number(summaryRow?.expiringCount ?? 0), noExpiryCount: Number(summaryRow?.noExpiryCount ?? 0),
      depletedCount: Number(summaryRow?.depletedCount ?? 0),
    };
    return c.json({ summary, lots });
  } catch {
    return jsonError("ไม่สามารถโหลดข้อมูล Lot ได้ กรุณาตรวจสอบ Migration 0005", 503);
  }
});

api.get("/api/inventory/fefo/:productId", requireAuth, async (c) => {
  const requestedQty = Number(c.req.query("quantity") ?? 1);
  if (!Number.isSafeInteger(requestedQty) || requestedQty < 1 || requestedQty > 1_000_000) {
    return jsonError("จำนวนที่ต้องการจัดสรรต้องเป็นจำนวนเต็มตั้งแต่ 1 ถึง 1,000,000 ชิ้น", 400);
  }
  try {
    const product = await c.env.DB.prepare("SELECT id, product_code AS productCode, name FROM products WHERE id = ? AND is_active = 1")
      .bind(c.req.param("productId")).first<{ id: string; productCode: string; name: string }>();
    if (!product) return jsonError("ไม่พบสินค้าที่เปิดใช้งาน", 404);
    const result = await c.env.DB.prepare(
      `SELECT id AS lotId, lot_number AS lotNumber, expiry_date AS expiryDate,
              received_date AS receivedDate, remaining_qty AS remainingQty
       FROM inventory_lots
       WHERE product_id = ? AND remaining_qty > 0
         AND (expiry_date IS NULL OR date(expiry_date) >= date('now'))
       ORDER BY CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END,
                expiry_date ASC, received_date ASC, created_at ASC`
    ).bind(product.id).all<{ lotId: string; lotNumber: string; expiryDate: string | null; receivedDate: string; remainingQty: number }>();
    let remaining = requestedQty;
    const allocations = (result.results ?? []).flatMap((lot) => {
      if (remaining <= 0) return [];
      const quantity = Math.min(remaining, Number(lot.remainingQty));
      remaining -= quantity;
      return [{ lotId: lot.lotId, lotNumber: lot.lotNumber, expiryDate: lot.expiryDate, receivedDate: lot.receivedDate, availableQty: lot.remainingQty, allocateQty: quantity }];
    });
    return c.json({ product, requestedQty, plannedQty: requestedQty - remaining, unfulfilledQty: remaining, canFulfill: remaining === 0, allocations, note: "ผลลัพธ์นี้เป็นแผนจัดสรรแบบอ่านอย่างเดียว ยังไม่มีการตัดสต็อก" });
  } catch {
    return jsonError("ไม่สามารถคำนวณลำดับ FEFO ได้", 503);
  }
});

api.get("/api/inventory/movements", requireAuth, async (c) => {
  const limit = Math.min(200, Math.max(1, Number(c.req.query("limit") ?? 100) || 100));
  try {
    const rows = await c.env.DB.prepare(
      `SELECT m.id, m.product_id AS productId, p.product_code AS productCode,
              p.name AS productName, m.lot_id AS lotId, l.lot_number AS lotNumber,
              m.movement_type AS movementType, m.quantity, m.source_type AS sourceType,
              m.source_id AS sourceId, m.note, m.created_at AS createdAt,
              u.display_name AS performedBy
       FROM stock_movements m
       JOIN products p ON p.id = m.product_id
       LEFT JOIN inventory_lots l ON l.id = m.lot_id
       LEFT JOIN users u ON u.id = m.performed_by
       ORDER BY m.created_at DESC LIMIT ?`).bind(limit).all();
    return c.json({ movements: rows.results ?? [] });
  } catch {
    return jsonError("ไม่สามารถโหลดประวัติการเคลื่อนไหวสินค้าได้", 503);
  }
});


// Phase 1.4-D: persistent moving weighted-average cost and auditable cost history.
api.get("/api/inventory/costs", requireAuth, async (c) => {
  const search = textField(c.req.query("search"), 100).toLocaleLowerCase("th");
  try {
    const rows = await c.env.DB.prepare(
      `SELECT p.id AS productId, p.product_code AS productCode, p.name AS productName,
              COALESCE(SUM(l.remaining_qty), 0) AS quantityOnHand,
              CASE WHEN pc.average_cost_microsatang IS NOT NULL
                   THEN CAST(ROUND(COALESCE(SUM(l.remaining_qty), 0) * pc.average_cost_microsatang / 10000.0) AS INTEGER)
                   WHEN pc.average_cost_satang IS NOT NULL
                   THEN COALESCE(SUM(l.remaining_qty), 0) * pc.average_cost_satang
                   ELSE NULL END AS inventoryValueSatang,
              CASE WHEN pc.average_cost_microsatang IS NOT NULL
                   THEN CAST(ROUND(pc.average_cost_microsatang / 10000.0) AS INTEGER)
                   ELSE pc.average_cost_satang END AS averageCostSatang,
              pc.last_updated_at AS lastUpdatedAt
       FROM products p
       LEFT JOIN inventory_lots l ON l.product_id = p.id
       LEFT JOIN product_costs pc ON pc.product_id = p.id
       WHERE p.is_active = 1
         AND (? = '' OR lower(p.name) LIKE '%' || ? || '%' OR lower(p.product_code) LIKE '%' || ? || '%')
       GROUP BY p.id, p.product_code, p.name, pc.average_cost_satang, pc.average_cost_microsatang, pc.last_updated_at
       ORDER BY p.name COLLATE NOCASE`
    ).bind(search, search, search).all();
    return c.json({ items: rows.results ?? [] });
  } catch {
    return jsonError("ไม่สามารถโหลดข้อมูลต้นทุนสินค้าได้ กรุณาตรวจสอบ Migration 0006", 503);
  }
});

// Phase 1.4-E: inventory dashboard and reporting (read-only; based on approved lots and exact WAC).
api.get("/api/inventory/reports", requireAuth, async (c) => {
  const requestedDays = Number(c.req.query("days") ?? 30);
  const periodDays = [7, 30, 90, 365].includes(requestedDays) ? requestedDays : 30;
  try {
    const productResult = await c.env.DB.prepare(
      `SELECT p.id AS productId, p.product_code AS productCode, p.name AS productName,
              COALESCE(cat.name, 'ไม่ระบุหมวดหมู่') AS categoryName,
              COALESCE(u.name, 'ชิ้น') AS unitName,
              p.minimum_stock AS minimumStock,
              COALESCE(SUM(CASE WHEN l.remaining_qty > 0 THEN l.remaining_qty ELSE 0 END), 0) AS quantityOnHand,
              COUNT(DISTINCT CASE WHEN l.remaining_qty > 0 THEN l.id END) AS activeLotCount,
              MIN(CASE WHEN l.remaining_qty > 0 THEN l.expiry_date ELSE NULL END) AS nearestExpiryDate,
              CASE WHEN pc.average_cost_microsatang IS NOT NULL
                   THEN CAST(ROUND(pc.average_cost_microsatang / 10000.0) AS INTEGER)
                   ELSE pc.average_cost_satang END AS averageCostSatang,
              CASE WHEN pc.average_cost_microsatang IS NOT NULL
                   THEN CAST(ROUND(COALESCE(SUM(CASE WHEN l.remaining_qty > 0 THEN l.remaining_qty ELSE 0 END), 0) * pc.average_cost_microsatang / 10000.0) AS INTEGER)
                   WHEN pc.average_cost_satang IS NOT NULL
                   THEN COALESCE(SUM(CASE WHEN l.remaining_qty > 0 THEN l.remaining_qty ELSE 0 END), 0) * pc.average_cost_satang
                   ELSE COALESCE(SUM(CASE WHEN l.remaining_qty > 0 THEN l.remaining_qty * l.unit_cost_satang ELSE 0 END), 0) END AS inventoryValueSatang
       FROM products p
       LEFT JOIN categories cat ON cat.id = p.category_id
       LEFT JOIN units u ON u.id = p.unit_id
       LEFT JOIN inventory_lots l ON l.product_id = p.id
       LEFT JOIN product_costs pc ON pc.product_id = p.id
       WHERE p.is_active = 1
       GROUP BY p.id, p.product_code, p.name, cat.name, u.name, p.minimum_stock,
                pc.average_cost_satang, pc.average_cost_microsatang
       ORDER BY p.name COLLATE NOCASE`
    ).all<Record<string, unknown>>();
    const products = (productResult.results ?? []).map((row) => ({
      ...row,
      categoryName: String(row.categoryName ?? 'ไม่ระบุหมวดหมู่'),
      quantityOnHand: Number(row.quantityOnHand ?? 0),
      minimumStock: Number(row.minimumStock ?? 0),
      activeLotCount: Number(row.activeLotCount ?? 0),
      averageCostSatang: row.averageCostSatang == null ? null : Number(row.averageCostSatang),
      inventoryValueSatang: Number(row.inventoryValueSatang ?? 0),
    }));

    const categoryMap = new Map<string, { categoryName: string; productCount: number; quantityOnHand: number; inventoryValueSatang: number }>();
    for (const product of products) {
      const name = String(product.categoryName ?? 'ไม่ระบุหมวดหมู่');
      const current = categoryMap.get(name) ?? { categoryName: name, productCount: 0, quantityOnHand: 0, inventoryValueSatang: 0 };
      current.productCount += 1;
      current.quantityOnHand += Number(product.quantityOnHand);
      current.inventoryValueSatang += Number(product.inventoryValueSatang);
      categoryMap.set(name, current);
    }
    const categoryValues = [...categoryMap.values()].sort((a, b) => b.inventoryValueSatang - a.inventoryValueSatang);
    const totalQuantity = products.reduce((sum, item) => sum + Number(item.quantityOnHand), 0);
    const totalInventoryValueSatang = products.reduce((sum, item) => sum + Number(item.inventoryValueSatang), 0);
    const lowStockProducts = products.filter((item) => Number(item.quantityOnHand) > 0 && Number(item.quantityOnHand) <= Number(item.minimumStock));
    const outOfStockProducts = products.filter((item) => Number(item.quantityOnHand) <= 0);

    const expirySummary = await c.env.DB.prepare(
      `SELECT COUNT(*) AS trackedLotCount,
              SUM(CASE WHEN l.remaining_qty > 0 AND l.expiry_date IS NOT NULL AND date(l.expiry_date) < date('now') THEN 1 ELSE 0 END) AS expiredLotCount,
              SUM(CASE WHEN l.remaining_qty > 0 AND l.expiry_date IS NOT NULL AND date(l.expiry_date) >= date('now') AND date(l.expiry_date) <= date('now', '+' || p.expiry_alert_days || ' days') THEN 1 ELSE 0 END) AS expiringLotCount
       FROM inventory_lots l JOIN products p ON p.id = l.product_id
       WHERE l.remaining_qty > 0 AND l.expiry_date IS NOT NULL`
    ).first<Record<string, unknown>>();

    const expiryResult = await c.env.DB.prepare(
      `SELECT l.id AS lotId, p.product_code AS productCode, p.name AS productName,
              l.lot_number AS lotNumber, l.remaining_qty AS remainingQty,
              l.expiry_date AS expiryDate,
              CAST(julianday(date(l.expiry_date)) - julianday(date('now')) AS INTEGER) AS daysToExpiry,
              CASE WHEN date(l.expiry_date) < date('now') THEN 'expired' ELSE 'expiring' END AS expiryStatus
       FROM inventory_lots l JOIN products p ON p.id = l.product_id
       WHERE l.remaining_qty > 0 AND l.expiry_date IS NOT NULL
         AND (date(l.expiry_date) < date('now') OR date(l.expiry_date) <= date('now', '+' || p.expiry_alert_days || ' days'))
       ORDER BY date(l.expiry_date) ASC, p.name COLLATE NOCASE LIMIT 100`
    ).all<Record<string, unknown>>();

    const movementResult = await c.env.DB.prepare(
      `SELECT m.id, m.product_id AS productId, p.product_code AS productCode,
              p.name AS productName, l.lot_number AS lotNumber,
              m.movement_type AS movementType, m.quantity, m.source_type AS sourceType,
              m.source_id AS sourceId, m.note, m.created_at AS createdAt,
              u.display_name AS performedBy
       FROM stock_movements m JOIN products p ON p.id = m.product_id
       LEFT JOIN inventory_lots l ON l.id = m.lot_id
       LEFT JOIN users u ON u.id = m.performed_by
       WHERE m.created_at >= datetime('now', '-' || ? || ' days')
       ORDER BY m.created_at DESC LIMIT 100`
    ).bind(periodDays).all<Record<string, unknown>>();

    return c.json({
      periodDays,
      generatedAt: new Date().toISOString(),
      summary: {
        productCount: products.length,
        totalQuantity,
        totalInventoryValueSatang,
        lowStockCount: lowStockProducts.length,
        outOfStockCount: outOfStockProducts.length,
        expiredLotCount: Number(expirySummary?.expiredLotCount ?? 0),
        expiringLotCount: Number(expirySummary?.expiringLotCount ?? 0),
        trackedLotCount: Number(expirySummary?.trackedLotCount ?? 0),
      },
      categoryValues,
      products,
      lowStockProducts,
      outOfStockProducts,
      expiryLots: expiryResult.results ?? [],
      movements: movementResult.results ?? [],
    });
  } catch {
    return jsonError("ไม่สามารถสร้างรายงานคลังสินค้าได้ กรุณาตรวจสอบ Migration 0005–0007", 503);
  }
});

api.get("/api/inventory/costs/:productId/history", requireAuth, async (c) => {
  const productId = c.req.param("productId");
  try {
    const product = await c.env.DB.prepare("SELECT id, product_code AS productCode, name AS productName FROM products WHERE id = ?")
      .bind(productId).first();
    if (!product) return jsonError("ไม่พบสินค้า", 404);
    const rows = await c.env.DB.prepare(
      `SELECT h.id, h.source_type AS sourceType, h.source_id AS sourceId,
              h.quantity_before AS quantityBefore,
              h.average_cost_before_satang AS averageCostBeforeSatang,
              h.received_quantity AS receivedQuantity,
              h.received_value_satang AS receivedValueSatang,
              h.quantity_after AS quantityAfter,
              h.average_cost_after_satang AS averageCostAfterSatang,
              h.created_at AS createdAt, u.display_name AS performedBy
       FROM product_cost_history h LEFT JOIN users u ON u.id = h.actor_user_id
       WHERE h.product_id = ? ORDER BY h.created_at DESC, h.rowid DESC LIMIT 100`
    ).bind(productId).all();
    return c.json({ product, history: rows.results ?? [] });
  } catch {
    return jsonError("ไม่สามารถโหลดประวัติต้นทุนได้", 503);
  }
});

// Phase 1.4-B: supplier and goods-receipt workflow.
api.get("/api/suppliers", requireAuth, async (c) => {
  const includeInactive = c.get("user").role === "owner" && c.req.query("includeInactive") === "1";
  try {
    const rows = await c.env.DB.prepare(
      `SELECT id, supplier_code AS supplierCode, name, phone, email, address,
              tax_id AS taxId, notes, is_active AS isActive, created_at AS createdAt
       FROM suppliers ${includeInactive ? "" : "WHERE is_active = 1"}
       ORDER BY is_active DESC, name COLLATE NOCASE`,
    ).all();
    return c.json({ suppliers: rows.results ?? [] });
  } catch { return jsonError("ไม่สามารถโหลดรายชื่อผู้จำหน่ายได้", 503); }
});

api.post("/api/suppliers", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลที่ส่งมาไม่ถูกต้อง", 400);
  const name = textField(body.name, 160);
  const supplierCode = textField(body.supplierCode, 40).toUpperCase() || null;
  const phone = textField(body.phone, 40) || null;
  const email = textField(body.email, 160) || null;
  const address = textField(body.address, 500) || null;
  const taxId = textField(body.taxId, 20) || null;
  const notes = textField(body.notes, 500) || null;
  if (name.length < 2) return jsonError("ชื่อผู้จำหน่ายต้องมีอย่างน้อย 2 ตัวอักษร", 400);
  if (supplierCode && !/^[A-Z0-9._-]{2,40}$/.test(supplierCode)) return jsonError("รหัสผู้จำหน่ายไม่ถูกต้อง", 400);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonError("รูปแบบอีเมลไม่ถูกต้อง", 400);
  if (taxId && !/^[0-9-]{10,20}$/.test(taxId)) return jsonError("เลขประจำตัวผู้เสียภาษีไม่ถูกต้อง", 400);
  const id = crypto.randomUUID();
  try {
    await c.env.DB.batch([
      c.env.DB.prepare("INSERT INTO suppliers (id, supplier_code, name, phone, email, address, tax_id, notes, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)")
        .bind(id, supplierCode, name, phone, email, address, taxId, notes),
      c.env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, after_json) VALUES (?, ?, 'supplier.created', 'supplier', ?, ?)")
        .bind(crypto.randomUUID(), c.get("user").id, id, JSON.stringify({ supplierCode, name, phone, email, address, taxId, notes })),
    ]);
    return c.json({ success: true, supplier: { id, supplierCode, name, phone, email, address, taxId, notes, isActive: 1 } }, 201);
  } catch (error) {
    if (error instanceof Error && /UNIQUE/i.test(error.message)) return jsonError("รหัสผู้จำหน่ายนี้ถูกใช้งานแล้ว", 409);
    return jsonError("ไม่สามารถเพิ่มผู้จำหน่ายได้", 503);
  }
});

api.patch("/api/suppliers/:id", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลที่ส่งมาไม่ถูกต้อง", 400);
  const id = c.req.param("id");
  try {
    const old = await c.env.DB.prepare(
      "SELECT id, supplier_code, name, phone, email, address, tax_id, notes, is_active FROM suppliers WHERE id = ?",
    ).bind(id).first<Record<string, unknown>>();
    if (!old) return jsonError("ไม่พบผู้จำหน่าย", 404);
    const name = body.name === undefined ? String(old.name) : textField(body.name, 160);
    const supplierCode = body.supplierCode === undefined ? (old.supplier_code === null ? null : String(old.supplier_code)) : (textField(body.supplierCode, 40).toUpperCase() || null);
    const phone = body.phone === undefined ? old.phone : (textField(body.phone, 40) || null);
    const email = body.email === undefined ? old.email : (textField(body.email, 160) || null);
    const address = body.address === undefined ? old.address : (textField(body.address, 500) || null);
    const taxId = body.taxId === undefined ? old.tax_id : (textField(body.taxId, 20) || null);
    const notes = body.notes === undefined ? old.notes : (textField(body.notes, 500) || null);
    const isActive = body.isActive === undefined ? Number(old.is_active) : (body.isActive === true ? 1 : body.isActive === false ? 0 : -1);
    if (name.length < 2 || (supplierCode && !/^[A-Z0-9._-]{2,40}$/.test(supplierCode))) return jsonError("ชื่อหรือรหัสผู้จำหน่ายไม่ถูกต้อง", 400);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email))) return jsonError("รูปแบบอีเมลไม่ถูกต้อง", 400);
    if (taxId && !/^[0-9-]{10,20}$/.test(String(taxId))) return jsonError("เลขประจำตัวผู้เสียภาษีไม่ถูกต้อง", 400);
    if (isActive !== 0 && isActive !== 1) return jsonError("สถานะผู้จำหน่ายไม่ถูกต้อง", 400);
    if (Number(old.is_active) === 1 && isActive === 0) {
      const openPo = await c.env.DB.prepare("SELECT COUNT(*) AS count FROM purchase_orders WHERE supplier_id = ? AND status IN ('draft','ordered','partially_received')")
        .bind(id).first<{ count: number }>();
      const pendingReceipt = await c.env.DB.prepare("SELECT COUNT(*) AS count FROM goods_receipts WHERE supplier_id = ? AND status IN ('draft','submitted')")
        .bind(id).first<{ count: number }>();
      if ((openPo?.count ?? 0) > 0 || (pendingReceipt?.count ?? 0) > 0) return jsonError("ยังไม่สามารถปิดใช้งานได้ เนื่องจากมี PO หรือใบรับสินค้าที่ยังดำเนินการอยู่", 409);
    }
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE suppliers SET supplier_code = ?, name = ?, phone = ?, email = ?, address = ?, tax_id = ?, notes = ?, is_active = ? WHERE id = ?")
        .bind(supplierCode, name, phone, email, address, taxId, notes, isActive, id),
      c.env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, before_json, after_json) VALUES (?, ?, 'supplier.updated', 'supplier', ?, ?, ?)")
        .bind(crypto.randomUUID(), c.get("user").id, id, JSON.stringify(old), JSON.stringify({ supplierCode, name, phone, email, address, taxId, notes, isActive })),
    ]);
    return c.json({ success: true, supplier: { id, supplierCode, name, phone, email, address, taxId, notes, isActive } });
  } catch (error) {
    if (error instanceof Error && /UNIQUE/i.test(error.message)) return jsonError("รหัสผู้จำหน่ายนี้ถูกใช้งานแล้ว", 409);
    return jsonError("ไม่สามารถแก้ไขผู้จำหน่ายได้", 503);
  }
});

// Phase 1.6: Purchase Orders. Owner manages purchase commitments; Staff may view them
// and create Goods Receipts against ordered/partially received PO lines.
api.get("/api/purchase-orders", requireAuth, async (c) => {
  const status = c.req.query("status") ?? "all";
  const search = textField(c.req.query("search"), 100);
  const allowedStatuses = ["draft", "ordered", "partially_received", "received", "closed", "cancelled"];
  if (status !== "all" && !allowedStatuses.includes(status)) return jsonError("ตัวกรองสถานะ PO ไม่ถูกต้อง", 400);
  const clauses: string[] = [];
  const values: (string | number)[] = [];
  if (status !== "all") { clauses.push("po.status = ?"); values.push(status); }
  if (search) {
    const escaped = search.replace(/[\\%_]/g, "\\$&");
    clauses.push("(po.po_number LIKE ? ESCAPE '\\' OR s.name LIKE ? ESCAPE '\\' OR s.supplier_code LIKE ? ESCAPE '\\')");
    values.push(`%${escaped}%`, `%${escaped}%`, `%${escaped}%`);
  }
  try {
    const rows = await c.env.DB.prepare(
      `SELECT po.id, po.po_number AS poNumber, po.supplier_id AS supplierId, s.name AS supplierName,
              po.status, po.subtotal_satang AS subtotalSatang, po.vat_satang AS vatSatang,
              po.total_satang AS totalSatang, po.expected_date AS expectedDate,
              po.created_at AS createdAt, po.note,
              (SELECT COUNT(*) FROM purchase_order_items poi WHERE poi.purchase_order_id = po.id) AS itemCount,
              (SELECT COALESCE(SUM(poi.ordered_qty),0) FROM purchase_order_items poi WHERE poi.purchase_order_id = po.id) AS orderedQuantity,
              (SELECT COALESCE(SUM(gri.received_qty),0) FROM goods_receipt_items gri
                JOIN goods_receipts gr ON gr.id = gri.goods_receipt_id
                WHERE gr.purchase_order_id = po.id AND gr.status = 'approved') AS receivedQuantity
       FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id
       ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""}
       ORDER BY po.created_at DESC LIMIT 200`,
    ).bind(...values).all();
    return c.json({ purchaseOrders: rows.results ?? [] });
  } catch { return jsonError("ไม่สามารถโหลดรายการใบสั่งซื้อได้", 503); }
});

api.get("/api/purchase-orders/:id", requireAuth, async (c) => {
  const id = c.req.param("id");
  try {
    const po = await c.env.DB.prepare(
      `SELECT po.id, po.po_number AS poNumber, po.supplier_id AS supplierId, s.name AS supplierName,
              po.status, po.subtotal_satang AS subtotalSatang, po.vat_satang AS vatSatang,
              po.total_satang AS totalSatang, po.expected_date AS expectedDate,
              po.created_at AS createdAt, po.note, u.display_name AS createdByName
       FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id
       JOIN users u ON u.id = po.created_by WHERE po.id = ?`,
    ).bind(id).first<Record<string, unknown>>();
    if (!po) return jsonError("ไม่พบใบสั่งซื้อ", 404);
    const lines = await c.env.DB.prepare(
      `SELECT poi.id, poi.product_id AS productId, p.product_code AS productCode, p.name AS productName,
              poi.ordered_qty AS orderedQty, poi.cancelled_qty AS cancelledQty,
              poi.unit_cost_satang AS unitCostSatang,
              COALESCE((SELECT SUM(gri.received_qty) FROM goods_receipt_items gri
                JOIN goods_receipts gr ON gr.id = gri.goods_receipt_id
                WHERE gri.purchase_order_item_id = poi.id AND gr.status = 'approved'),0) AS receivedQty,
              COALESCE((SELECT SUM(gri.received_qty) FROM goods_receipt_items gri
                JOIN goods_receipts gr ON gr.id = gri.goods_receipt_id
                WHERE gri.purchase_order_item_id = poi.id AND gr.status IN ('draft','submitted')),0) AS reservedQty
       FROM purchase_order_items poi JOIN products p ON p.id = poi.product_id
       WHERE poi.purchase_order_id = ? ORDER BY p.name COLLATE NOCASE`,
    ).bind(id).all<Record<string, unknown>>();
    const items = (lines.results ?? []).map((line) => ({
      ...line,
      remainingQty: ["ordered", "partially_received"].includes(String(po.status))
        ? Math.max(0, Number(line.orderedQty) - Number(line.cancelledQty) - Number(line.receivedQty) - Number(line.reservedQty))
        : 0,
    }));
    return c.json({ purchaseOrder: po, items });
  } catch { return jsonError("ไม่สามารถโหลดรายละเอียดใบสั่งซื้อได้", 503); }
});

api.post("/api/purchase-orders", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลที่ส่งมาไม่ถูกต้อง", 400);
  const supplierId = optionalId(body.supplierId);
  const expectedDate = body.expectedDate === null || body.expectedDate === "" || body.expectedDate === undefined ? null : textField(body.expectedDate, 10);
  const note = textField(body.note, 500) || null;
  if (!supplierId) return jsonError("กรุณาเลือกผู้จำหน่าย", 400);
  if (expectedDate && !/^\d{4}-\d{2}-\d{2}$/.test(expectedDate)) return jsonError("วันที่คาดว่าจะได้รับไม่ถูกต้อง", 400);
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 100) return jsonError("ใบสั่งซื้อต้องมีสินค้า 1–100 รายการ", 400);
  const items: Array<{ productId: string; orderedQty: number; unitCostSatang: number }> = [];
  const seen = new Set<string>();
  let total = 0;
  for (const raw of body.items) {
    if (!raw || typeof raw !== "object") return jsonError("รายการสินค้าใน PO ไม่ถูกต้อง", 400);
    const item = raw as Record<string, unknown>;
    const productId = optionalId(item.productId);
    const orderedQty = item.orderedQty;
    const unitCostSatang = item.unitCostSatang;
    if (!productId || !Number.isSafeInteger(orderedQty) || Number(orderedQty) < 1 || Number(orderedQty) > 100000 ||
        !Number.isSafeInteger(unitCostSatang) || Number(unitCostSatang) < 0 || Number(unitCostSatang) > 100000000) {
      return jsonError("กรุณาตรวจสอบสินค้า จำนวนสั่ง และต้นทุนต่อหน่วย", 400);
    }
    if (seen.has(productId)) return jsonError("ไม่ควรเลือกสินค้าซ้ำใน PO เดียวกัน กรุณารวมจำนวนในบรรทัดเดียว", 400);
    seen.add(productId);
    const lineTotal = Number(orderedQty) * Number(unitCostSatang);
    if (!Number.isSafeInteger(lineTotal) || !Number.isSafeInteger(total + lineTotal)) return jsonError("มูลค่า PO สูงเกินขอบเขตที่ระบบรองรับ", 400);
    total += lineTotal;
    items.push({ productId, orderedQty: Number(orderedQty), unitCostSatang: Number(unitCostSatang) });
  }
  try {
    const supplier = await c.env.DB.prepare("SELECT id FROM suppliers WHERE id = ? AND is_active = 1").bind(supplierId).first();
    if (!supplier) return jsonError("ไม่พบผู้จำหน่ายที่เปิดใช้งาน", 400);
    for (const item of items) {
      const product = await c.env.DB.prepare("SELECT id FROM products WHERE id = ? AND is_active = 1").bind(item.productId).first();
      if (!product) return jsonError("มีสินค้าที่ไม่พบหรือปิดใช้งานอยู่", 400);
    }
    const id = crypto.randomUUID();
    const poNumber = `PO-${new Date().toISOString().slice(0,10).replace(/-/g,"")}-${crypto.randomUUID().slice(0,6).toUpperCase()}`;
    const userId = c.get("user").id;
    const statements = [c.env.DB.prepare(
      `INSERT INTO purchase_orders (id, po_number, supplier_id, status, subtotal_satang, vat_satang, total_satang, expected_date, created_by, note)
       VALUES (?, ?, ?, 'draft', ?, 0, ?, ?, ?, ?)`,
    ).bind(id, poNumber, supplierId, total, total, expectedDate, userId, note)];
    for (const item of items) statements.push(c.env.DB.prepare(
      "INSERT INTO purchase_order_items (id, purchase_order_id, product_id, ordered_qty, cancelled_qty, unit_cost_satang) VALUES (?, ?, ?, ?, 0, ?)",
    ).bind(crypto.randomUUID(), id, item.productId, item.orderedQty, item.unitCostSatang));
    statements.push(c.env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, after_json) VALUES (?, ?, 'purchase_order.created', 'purchase_order', ?, ?)")
      .bind(crypto.randomUUID(), userId, id, JSON.stringify({ poNumber, supplierId, expectedDate, items, totalSatang: total })));
    await c.env.DB.batch(statements);
    return c.json({ success: true, purchaseOrder: { id, poNumber, status: "draft", totalSatang: total } }, 201);
  } catch (error) {
    if (error instanceof Error && /UNIQUE/i.test(error.message)) return jsonError("เลขที่ PO ซ้ำ กรุณาลองใหม่", 409);
    return jsonError("ไม่สามารถสร้างใบสั่งซื้อได้", 503);
  }
});

api.patch("/api/purchase-orders/:id", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลที่ส่งมาไม่ถูกต้อง", 400);
  const id = c.req.param("id");
  const supplierId = optionalId(body.supplierId);
  const expectedDate = body.expectedDate === null || body.expectedDate === "" || body.expectedDate === undefined ? null : textField(body.expectedDate, 10);
  const note = textField(body.note, 500) || null;
  if (!supplierId || (expectedDate && !/^\d{4}-\d{2}-\d{2}$/.test(expectedDate))) return jsonError("ผู้จำหน่ายหรือวันที่คาดว่าจะได้รับไม่ถูกต้อง", 400);
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 100) return jsonError("PO ต้องมีสินค้า 1–100 รายการ", 400);
  const items: Array<{ productId: string; orderedQty: number; unitCostSatang: number }> = [];
  const seen = new Set<string>();
  let total = 0;
  for (const raw of body.items) {
    if (!raw || typeof raw !== "object") return jsonError("รายการสินค้าใน PO ไม่ถูกต้อง", 400);
    const item = raw as Record<string, unknown>;
    const productId = optionalId(item.productId); const qty = item.orderedQty; const cost = item.unitCostSatang;
    if (!productId || !Number.isSafeInteger(qty) || Number(qty) < 1 || Number(qty) > 100000 || !Number.isSafeInteger(cost) || Number(cost) < 0 || Number(cost) > 100000000) return jsonError("จำนวนสั่งหรือต้นทุนไม่ถูกต้อง", 400);
    if (seen.has(productId)) return jsonError("มีสินค้าซ้ำใน PO", 400); seen.add(productId);
    const lineTotal = Number(qty) * Number(cost); if (!Number.isSafeInteger(lineTotal) || !Number.isSafeInteger(total + lineTotal)) return jsonError("มูลค่า PO สูงเกินขอบเขต", 400); total += lineTotal;
    items.push({ productId, orderedQty: Number(qty), unitCostSatang: Number(cost) });
  }
  try {
    const old = await c.env.DB.prepare("SELECT id, status, supplier_id AS supplierId, po_number AS poNumber, subtotal_satang AS subtotalSatang, note FROM purchase_orders WHERE id = ?")
      .bind(id).first<Record<string, unknown>>();
    if (!old) return jsonError("ไม่พบใบสั่งซื้อ", 404);
    if (old.status !== "draft") return jsonError("แก้ไขได้เฉพาะ PO สถานะ Draft", 409);
    const supplier = await c.env.DB.prepare("SELECT id FROM suppliers WHERE id = ? AND is_active = 1").bind(supplierId).first();
    if (!supplier) return jsonError("ไม่พบผู้จำหน่ายที่เปิดใช้งาน", 400);
    for (const item of items) {
      const product = await c.env.DB.prepare("SELECT id FROM products WHERE id = ? AND is_active = 1").bind(item.productId).first();
      if (!product) return jsonError("มีสินค้าที่ไม่พบหรือปิดใช้งานอยู่", 400);
    }
    const statements = [
      c.env.DB.prepare("UPDATE purchase_orders SET supplier_id = ?, subtotal_satang = ?, vat_satang = 0, total_satang = ?, expected_date = ?, note = ? WHERE id = ? AND status = 'draft'")
        .bind(supplierId, total, total, expectedDate, note, id),
      c.env.DB.prepare("DELETE FROM purchase_order_items WHERE purchase_order_id = ?").bind(id),
    ];
    for (const item of items) statements.push(c.env.DB.prepare("INSERT INTO purchase_order_items (id, purchase_order_id, product_id, ordered_qty, cancelled_qty, unit_cost_satang) VALUES (?, ?, ?, ?, 0, ?)")
      .bind(crypto.randomUUID(), id, item.productId, item.orderedQty, item.unitCostSatang));
    statements.push(c.env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, before_json, after_json) VALUES (?, ?, 'purchase_order.updated', 'purchase_order', ?, ?, ?)")
      .bind(crypto.randomUUID(), c.get("user").id, id, JSON.stringify(old), JSON.stringify({ supplierId, expectedDate, note, items, totalSatang: total })));
    await c.env.DB.batch(statements);
    return c.json({ success: true });
  } catch (error) {
    if (error instanceof Error && /UNIQUE/i.test(error.message)) return jsonError("ไม่สามารถบันทึก PO ได้ เนื่องจากข้อมูลซ้ำ", 409);
    return jsonError("ไม่สามารถแก้ไขใบสั่งซื้อได้", 503);
  }
});

api.post("/api/purchase-orders/:id/order", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง", 403);
  const id = c.req.param("id"); const user = c.get("user");
  try {
    const po = await c.env.DB.prepare("SELECT status, po_number AS poNumber FROM purchase_orders WHERE id = ?").bind(id).first<{ status: string; poNumber: string }>();
    if (!po) return jsonError("ไม่พบใบสั่งซื้อ", 404);
    if (po.status !== "draft") return jsonError("ส่งสั่งซื้อได้เฉพาะ PO สถานะ Draft", 409);
    const count = await c.env.DB.prepare("SELECT COUNT(*) AS count FROM purchase_order_items WHERE purchase_order_id = ?").bind(id).first<{ count: number }>();
    if ((count?.count ?? 0) < 1) return jsonError("PO ต้องมีรายการสินค้าอย่างน้อย 1 รายการ", 400);
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE purchase_orders SET status = 'ordered' WHERE id = ? AND status = 'draft'").bind(id),
      c.env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, after_json) VALUES (?, ?, 'purchase_order.ordered', 'purchase_order', ?, ?)")
        .bind(crypto.randomUUID(), user.id, id, JSON.stringify({ poNumber: po.poNumber })),
    ]);
    return c.json({ success: true, status: "ordered" });
  } catch { return jsonError("ไม่สามารถส่งสั่งซื้อได้", 503); }
});

api.post("/api/purchase-orders/:id/cancel", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง", 403);
  const body = await readJson(c.req.raw); if (!body) return jsonError("ข้อมูลไม่ถูกต้อง", 400);
  const reason = textField(body.reason, 300); if (reason.length < 3) return jsonError("กรุณาระบุเหตุผลการยกเลิกอย่างน้อย 3 ตัวอักษร", 400);
  const id = c.req.param("id"); const user = c.get("user");
  try {
    const po = await c.env.DB.prepare("SELECT status, po_number AS poNumber FROM purchase_orders WHERE id = ?").bind(id).first<{ status: string; poNumber: string }>();
    if (!po) return jsonError("ไม่พบใบสั่งซื้อ", 404);
    if (!["draft", "ordered", "partially_received"].includes(po.status)) return jsonError("ยกเลิกได้เฉพาะ PO ที่ยังเปิดดำเนินการ", 409);
    const pending = await c.env.DB.prepare("SELECT COUNT(*) AS count FROM goods_receipts WHERE purchase_order_id = ? AND status IN ('draft','submitted')").bind(id).first<{ count: number }>();
    if ((pending?.count ?? 0) > 0) return jsonError("ยังยกเลิกไม่ได้ เนื่องจากมีใบรับสินค้า Draft หรือรออนุมัติอยู่", 409);
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE purchase_order_items SET cancelled_qty = MAX(ordered_qty - COALESCE((SELECT SUM(gri.received_qty) FROM goods_receipt_items gri JOIN goods_receipts gr ON gr.id = gri.goods_receipt_id WHERE gri.purchase_order_item_id = purchase_order_items.id AND gr.status = 'approved'), 0), 0) WHERE purchase_order_id = ?").bind(id),
      c.env.DB.prepare("UPDATE purchase_orders SET status = 'cancelled' WHERE id = ? AND status IN ('draft','ordered','partially_received')").bind(id),
      c.env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, after_json) VALUES (?, ?, 'purchase_order.cancelled', 'purchase_order', ?, ?)")
        .bind(crypto.randomUUID(), user.id, id, JSON.stringify({ poNumber: po.poNumber, reason })),
    ]);
    return c.json({ success: true, status: "cancelled" });
  } catch { return jsonError("ไม่สามารถยกเลิกใบสั่งซื้อได้", 503); }
});

api.post("/api/purchase-orders/:id/close", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง", 403);
  const body = await readJson(c.req.raw); if (!body) return jsonError("ข้อมูลไม่ถูกต้อง", 400);
  const reason = textField(body.reason, 300) || "ปิด PO โดย Owner";
  const id = c.req.param("id"); const user = c.get("user");
  try {
    const po = await c.env.DB.prepare("SELECT status, po_number AS poNumber FROM purchase_orders WHERE id = ?").bind(id).first<{ status: string; poNumber: string }>();
    if (!po) return jsonError("ไม่พบใบสั่งซื้อ", 404);
    if (!["ordered", "partially_received", "received"].includes(po.status)) return jsonError("ปิด PO ได้เฉพาะสถานะที่ส่งสั่งซื้อแล้ว", 409);
    const pending = await c.env.DB.prepare("SELECT COUNT(*) AS count FROM goods_receipts WHERE purchase_order_id = ? AND status IN ('draft','submitted')").bind(id).first<{ count: number }>();
    if ((pending?.count ?? 0) > 0) return jsonError("ยังปิดไม่ได้ เนื่องจากมีใบรับสินค้าที่ยังดำเนินการอยู่", 409);
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE purchase_order_items SET cancelled_qty = MAX(ordered_qty - COALESCE((SELECT SUM(gri.received_qty) FROM goods_receipt_items gri JOIN goods_receipts gr ON gr.id = gri.goods_receipt_id WHERE gri.purchase_order_item_id = purchase_order_items.id AND gr.status = 'approved'), 0), 0) WHERE purchase_order_id = ?").bind(id),
      c.env.DB.prepare("UPDATE purchase_orders SET status = 'closed' WHERE id = ? AND status IN ('ordered','partially_received','received')").bind(id),
      c.env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, after_json) VALUES (?, ?, 'purchase_order.closed', 'purchase_order', ?, ?)")
        .bind(crypto.randomUUID(), user.id, id, JSON.stringify({ poNumber: po.poNumber, reason })),
    ]);
    return c.json({ success: true, status: "closed" });
  } catch { return jsonError("ไม่สามารถปิดใบสั่งซื้อได้", 503); }
});

api.get("/api/goods-receipts", requireAuth, async (c) => {
  try {
    const rows = await c.env.DB.prepare(
      `SELECT r.id, r.receipt_number AS receiptNumber, r.status, r.received_at AS receivedAt,
              r.purchase_order_id AS purchaseOrderId, po.po_number AS purchaseOrderNumber,
              r.note, s.name AS supplierName, creator.display_name AS createdByName,
              approver.display_name AS approvedByName,
              (SELECT COUNT(*) FROM goods_receipt_items i WHERE i.goods_receipt_id = r.id) AS itemCount,
              (SELECT COALESCE(SUM(i.received_qty), 0) FROM goods_receipt_items i WHERE i.goods_receipt_id = r.id) AS totalQuantity
       FROM goods_receipts r JOIN suppliers s ON s.id = r.supplier_id
       LEFT JOIN purchase_orders po ON po.id = r.purchase_order_id
       LEFT JOIN users creator ON creator.id = r.created_by
       LEFT JOIN users approver ON approver.id = r.approved_by
       ORDER BY r.received_at DESC LIMIT 200`,
    ).all();
    return c.json({ receipts: rows.results ?? [] });
  } catch { return jsonError("ไม่สามารถโหลดประวัติใบรับสินค้าได้", 503); }
});

api.post("/api/goods-receipts", requireAuth, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลที่ส่งมาไม่ถูกต้อง", 400);
  const supplierId = optionalId(body.supplierId);
  const purchaseOrderId = body.purchaseOrderId === undefined || body.purchaseOrderId === null || body.purchaseOrderId === ""
    ? null : optionalId(body.purchaseOrderId);
  const note = textField(body.note, 500) || null;
  if (!supplierId) return jsonError("กรุณาเลือกผู้จำหน่าย", 400);
  if (body.purchaseOrderId !== undefined && body.purchaseOrderId !== null && body.purchaseOrderId !== "" && !purchaseOrderId) return jsonError("รหัส PO ไม่ถูกต้อง", 400);
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 100) return jsonError("กรุณาระบุรายการสินค้า 1–100 รายการ", 400);
  const items: Array<{ productId: string; purchaseOrderItemId: string | null; lotNumber: string; quantity: number; expiryDate: string | null; unitCostSatang: number }> = [];
  const lotKeys = new Set<string>();
  const poLineKeys = new Set<string>();
  for (const raw of body.items) {
    if (!raw || typeof raw !== "object") return jsonError("ข้อมูลรายการสินค้าไม่ถูกต้อง", 400);
    const item = raw as Record<string, unknown>;
    const productId = optionalId(item.productId);
    const purchaseOrderItemId = item.purchaseOrderItemId === undefined || item.purchaseOrderItemId === null || item.purchaseOrderItemId === "" ? null : optionalId(item.purchaseOrderItemId);
    const lotNumber = textField(item.lotNumber, 80);
    const quantity = item.quantity;
    const unitCostSatang = item.unitCostSatang;
    const expiryDate = item.expiryDate === null || item.expiryDate === "" || item.expiryDate === undefined ? null : textField(item.expiryDate, 10);
    if (!productId || !lotNumber || !Number.isSafeInteger(quantity) || Number(quantity) < 1 || !Number.isSafeInteger(unitCostSatang) || Number(unitCostSatang) < 0) return jsonError("กรุณาตรวจสอบสินค้า Lot จำนวน และต้นทุนต่อหน่วย", 400);
    if (item.purchaseOrderItemId !== undefined && item.purchaseOrderItemId !== null && item.purchaseOrderItemId !== "" && !purchaseOrderItemId) return jsonError("รหัสรายการ PO ไม่ถูกต้อง", 400);
    if (expiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) return jsonError("รูปแบบวันหมดอายุไม่ถูกต้อง", 400);
    const key = `${productId}:${lotNumber.toLocaleLowerCase()}`;
    if (lotKeys.has(key)) return jsonError("สินค้าเดียวกันมี Lot Number ซ้ำในใบรับนี้", 409);
    lotKeys.add(key);
    if (purchaseOrderId && !purchaseOrderItemId) return jsonError("ใบรับสินค้าอ้างอิง PO ต้องเลือกรายการ PO ทุกบรรทัด", 400);
    if (!purchaseOrderId && purchaseOrderItemId) return jsonError("ไม่สามารถระบุรายการ PO โดยไม่เลือก PO หลัก", 400);
    if (purchaseOrderItemId && poLineKeys.has(purchaseOrderItemId)) return jsonError("ห้ามเลือกบรรทัด PO ซ้ำในใบรับเดียวกัน", 400);
    if (purchaseOrderItemId) poLineKeys.add(purchaseOrderItemId);
    items.push({ productId, purchaseOrderItemId: purchaseOrderItemId ?? null, lotNumber, quantity: Number(quantity), expiryDate, unitCostSatang: Number(unitCostSatang) });
  }
  try {
    const supplier = await c.env.DB.prepare("SELECT id FROM suppliers WHERE id = ? AND is_active = 1").bind(supplierId).first();
    if (!supplier) return jsonError("ไม่พบผู้จำหน่ายที่เปิดใช้งาน", 400);
    if (purchaseOrderId) {
      const po = await c.env.DB.prepare("SELECT id, supplier_id AS supplierId, status, po_number AS poNumber FROM purchase_orders WHERE id = ?")
        .bind(purchaseOrderId).first<{ id: string; supplierId: string; status: string; poNumber: string }>();
      if (!po) return jsonError("ไม่พบใบสั่งซื้อที่เลือก", 404);
      if (po.supplierId !== supplierId) return jsonError("ผู้จำหน่ายของใบรับต้องตรงกับ PO", 409);
      if (po.status !== "ordered" && po.status !== "partially_received") return jsonError("รับสินค้าได้เฉพาะ PO ที่ส่งสั่งซื้อแล้วและยังเปิดรับอยู่", 409);
    }
    for (const item of items) {
      const product = await c.env.DB.prepare("SELECT id FROM products WHERE id = ? AND is_active = 1").bind(item.productId).first();
      if (!product) return jsonError("มีสินค้าที่ไม่พบหรือปิดใช้งานอยู่ในรายการ", 400);
      const duplicate = await c.env.DB.prepare("SELECT id FROM inventory_lots WHERE product_id = ? AND lot_number = ?").bind(item.productId, item.lotNumber).first();
      if (duplicate) return jsonError(`Lot ${item.lotNumber} ของสินค้านี้มีอยู่แล้ว`, 409);
      if (purchaseOrderId && item.purchaseOrderItemId) {
        const poLine = await c.env.DB.prepare(
          `SELECT id, product_id AS productId, ordered_qty AS orderedQty, cancelled_qty AS cancelledQty, unit_cost_satang AS unitCostSatang
           FROM purchase_order_items WHERE id = ? AND purchase_order_id = ?`,
        ).bind(item.purchaseOrderItemId, purchaseOrderId).first<{ id: string; productId: string; orderedQty: number; cancelledQty: number; unitCostSatang: number }>();
        if (!poLine || poLine.productId !== item.productId) return jsonError("รายการสินค้าไม่ตรงกับ PO ที่เลือก", 409);
        const reserved = await c.env.DB.prepare(
          `SELECT COALESCE(SUM(gri.received_qty),0) AS quantity
           FROM goods_receipt_items gri JOIN goods_receipts gr ON gr.id = gri.goods_receipt_id
           WHERE gri.purchase_order_item_id = ? AND gr.status IN ('draft','submitted','approved')`,
        ).bind(item.purchaseOrderItemId).first<{ quantity: number }>();
        const remaining = Number(poLine.orderedQty) - Number(poLine.cancelledQty) - Number(reserved?.quantity ?? 0);
        if (item.quantity > remaining) return jsonError(`จำนวนรับ ${item.quantity} ชิ้น เกินจำนวนคงเหลือของ PO (${Math.max(0, remaining)} ชิ้น)`, 409);
        // The PO line is the agreed cost; receipt cost cannot silently diverge.
        if (item.unitCostSatang !== Number(poLine.unitCostSatang)) return jsonError("ต้นทุนต่อหน่วยต้องตรงกับต้นทุนที่ระบุใน PO หากต้องการเปลี่ยนราคาให้แก้ PO ก่อนส่งสั่งซื้อ", 409);
      }
    }
    const id = crypto.randomUUID();
    const receiptNumber = `GR-${new Date().toISOString().slice(0,10).replace(/-/g,"")}-${crypto.randomUUID().slice(0,6).toUpperCase()}`;
    const userId = c.get("user").id;
    const statements = [c.env.DB.prepare(
      `INSERT INTO goods_receipts (id, receipt_number, purchase_order_id, supplier_id, received_by, received_at, note, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?)`,
    ).bind(id, receiptNumber, purchaseOrderId, supplierId, userId, new Date().toISOString(), note, userId)];
    for (const item of items) statements.push(c.env.DB.prepare(
      `INSERT INTO goods_receipt_items (id, goods_receipt_id, purchase_order_item_id, product_id, lot_number, received_qty, expiry_date, unit_cost_satang)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(crypto.randomUUID(), id, item.purchaseOrderItemId, item.productId, item.lotNumber, item.quantity, item.expiryDate, item.unitCostSatang));
    statements.push(c.env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, after_json) VALUES (?, ?, 'goods_receipt.created', 'goods_receipt', ?, ?)")
      .bind(crypto.randomUUID(), userId, id, JSON.stringify({ receiptNumber, supplierId, purchaseOrderId, items })));
    await c.env.DB.batch(statements);
    return c.json({ success: true, receipt: { id, receiptNumber, status: "draft", purchaseOrderId } }, 201);
  } catch (error) {
    if (error instanceof Error && /UNIQUE/i.test(error.message)) return jsonError("เลข Lot หรือเลขที่เอกสารซ้ำ กรุณาตรวจสอบ", 409);
    return jsonError("ไม่สามารถสร้างใบรับสินค้าได้", 503);
  }
});

api.post("/api/goods-receipts/:id/submit", requireAuth, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง", 403);
  const id = c.req.param("id"); const user = c.get("user");
  try {
    const receipt = await c.env.DB.prepare("SELECT id, status, created_by, purchase_order_id AS purchaseOrderId FROM goods_receipts WHERE id = ?").bind(id).first<{ id: string; status: string; created_by: string | null; purchaseOrderId: string | null }>();
    if (!receipt) return jsonError("ไม่พบใบรับสินค้า", 404);
    if (user.role !== "owner" && receipt.created_by !== user.id) return jsonError("คุณไม่มีสิทธิ์ส่งใบรับสินค้านี้", 403);
    if (receipt.status !== "draft") return jsonError("ส่งอนุมัติได้เฉพาะใบรับสินค้าสถานะ Draft", 409);
    if (receipt.purchaseOrderId) {
      const po = await c.env.DB.prepare("SELECT status FROM purchase_orders WHERE id = ?").bind(receipt.purchaseOrderId).first<{ status: string }>();
      if (!po || !["ordered", "partially_received"].includes(po.status)) return jsonError("PO ไม่อยู่ในสถานะที่รับสินค้าได้แล้ว", 409);
    }
    const count = await c.env.DB.prepare("SELECT COUNT(*) AS count FROM goods_receipt_items WHERE goods_receipt_id = ?").bind(id).first<{ count: number }>();
    if ((count?.count ?? 0) < 1) return jsonError("ใบรับสินค้าต้องมีรายการสินค้า", 400);
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE goods_receipts SET status = 'submitted' WHERE id = ? AND status = 'draft'").bind(id),
      c.env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id) VALUES (?, ?, 'goods_receipt.submitted', 'goods_receipt', ?)").bind(crypto.randomUUID(), user.id, id),
    ]);
    return c.json({ success: true, status: "submitted" });
  } catch { return jsonError("ไม่สามารถส่งใบรับสินค้าได้", 503); }
});

api.post("/api/goods-receipts/:id/approve", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง", 403);
  const id = c.req.param("id"); const user = c.get("user");
  try {
    const receipt = await c.env.DB.prepare("SELECT id, receipt_number, status, purchase_order_id AS purchaseOrderId FROM goods_receipts WHERE id = ?").bind(id).first<{ id: string; receipt_number: string; status: string; purchaseOrderId: string | null }>();
    if (!receipt) return jsonError("ไม่พบใบรับสินค้า", 404);
    if (receipt.status !== "submitted") return jsonError("อนุมัติได้เฉพาะใบรับสินค้าที่ส่งตรวจสอบแล้ว", 409);
    if (receipt.purchaseOrderId) {
      const po = await c.env.DB.prepare("SELECT status FROM purchase_orders WHERE id = ?").bind(receipt.purchaseOrderId).first<{ status: string }>();
      if (!po || !["ordered", "partially_received"].includes(po.status)) return jsonError("PO ไม่อยู่ในสถานะที่อนุมัติรับสินค้าได้แล้ว", 409);
    }
    const rows = await c.env.DB.prepare("SELECT id, product_id, lot_number, received_qty, expiry_date, unit_cost_satang FROM goods_receipt_items WHERE goods_receipt_id = ?").bind(id)
      .all<{ id: string; product_id: string; lot_number: string; received_qty: number; expiry_date: string | null; unit_cost_satang: number }>();
    const items = rows.results ?? [];
    if (!items.length) return jsonError("ไม่พบรายการสินค้าในใบรับนี้", 400);
    const statements = [];
    for (const item of items) {
      const lotId = crypto.randomUUID();
      statements.push(c.env.DB.prepare(
        `INSERT INTO inventory_lots (id, product_id, lot_number, received_date, expiry_date, received_qty, remaining_qty, unit_cost_satang, source_type, source_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'purchase', ?)`,
      ).bind(lotId, item.product_id, item.lot_number, new Date().toISOString().slice(0,10), item.expiry_date, item.received_qty, item.received_qty, item.unit_cost_satang, id));
      statements.push(c.env.DB.prepare(
        `INSERT INTO stock_movements (id, product_id, lot_id, movement_type, quantity, source_type, source_id, performed_by, note)
         VALUES (?, ?, ?, 'purchase_in', ?, 'goods_receipt', ?, ?, ?)`,
      ).bind(crypto.randomUUID(), item.product_id, lotId, item.received_qty, id, user.id, `รับเข้าจาก ${receipt.receipt_number}`));
      statements.push(c.env.DB.prepare("UPDATE goods_receipt_items SET lot_id = ? WHERE id = ?").bind(lotId, item.id));
    }
    // Recalculate one moving average per product (combine multiple lots in this receipt).
    const byProduct = new Map<string, { quantity: number; valueSatang: number }>();
    for (const item of items) {
      const current = byProduct.get(item.product_id) ?? { quantity: 0, valueSatang: 0 };
      current.quantity += Number(item.received_qty);
      current.valueSatang += Number(item.received_qty) * Number(item.unit_cost_satang);
      byProduct.set(item.product_id, current);
    }
    for (const [productId, incoming] of byProduct) {
      const stock = await c.env.DB.prepare(
        "SELECT COALESCE(SUM(remaining_qty), 0) AS quantity FROM inventory_lots WHERE product_id = ? AND remaining_qty > 0",
      ).bind(productId).first<{ quantity: number }>();
      const previous = await c.env.DB.prepare(
        "SELECT average_cost_satang AS averageCostSatang, average_cost_microsatang AS averageCostMicrosatang FROM product_costs WHERE product_id = ?",
      ).bind(productId).first<{ averageCostSatang: number; averageCostMicrosatang: number | null }>();
      const quantityBefore = Number(stock?.quantity ?? 0);
      const averageBeforeSatang = previous?.averageCostSatang === undefined ? null : Number(previous.averageCostSatang);
      const averageBeforeMicrosatang = previous?.averageCostMicrosatang == null
        ? (averageBeforeSatang === null ? null : averageBeforeSatang * 10000)
        : Number(previous.averageCostMicrosatang);
      // Existing installations may have lots but no cost row if migration 0006 was not seeded yet.
      let fallbackAverageMicrosatang = averageBeforeMicrosatang;
      if (fallbackAverageMicrosatang === null && quantityBefore > 0) {
        const fallback = await c.env.DB.prepare(
          "SELECT CAST(ROUND(SUM(remaining_qty * unit_cost_satang) * 10000.0 / SUM(remaining_qty)) AS INTEGER) AS averageCostMicrosatang FROM inventory_lots WHERE product_id = ? AND remaining_qty > 0",
        ).bind(productId).first<{ averageCostMicrosatang: number | null }>();
        fallbackAverageMicrosatang = fallback?.averageCostMicrosatang ?? null;
      }
      const quantityAfter = quantityBefore + incoming.quantity;
      const incomingValueMicrosatang = incoming.valueSatang * 10000;
      const averageAfterMicrosatang = quantityBefore > 0 && fallbackAverageMicrosatang !== null
        ? Math.round((quantityBefore * fallbackAverageMicrosatang + incomingValueMicrosatang) / quantityAfter)
        : Math.round(incomingValueMicrosatang / incoming.quantity);
      const averageAfterSatang = Math.round(averageAfterMicrosatang / 10000);
      statements.push(c.env.DB.prepare(
        `INSERT INTO product_cost_history
          (id, product_id, source_type, source_id, quantity_before, average_cost_before_satang,
           received_quantity, received_value_satang, quantity_after, average_cost_after_satang,
           average_cost_before_microsatang, average_cost_after_microsatang, actor_user_id)
         VALUES (?, ?, 'goods_receipt', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(crypto.randomUUID(), productId, id, quantityBefore,
        fallbackAverageMicrosatang === null ? null : Math.round(fallbackAverageMicrosatang / 10000),
        incoming.quantity, incoming.valueSatang, quantityAfter, averageAfterSatang,
        fallbackAverageMicrosatang, averageAfterMicrosatang, user.id));
      statements.push(c.env.DB.prepare(
        `INSERT INTO product_costs (product_id, average_cost_satang, average_cost_microsatang, last_updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(product_id) DO UPDATE SET
           average_cost_satang = excluded.average_cost_satang,
           average_cost_microsatang = excluded.average_cost_microsatang,
           last_updated_at = excluded.last_updated_at`,
      ).bind(productId, averageAfterSatang, averageAfterMicrosatang, new Date().toISOString()));
    }
    statements.push(c.env.DB.prepare("UPDATE goods_receipts SET status = 'approved', approved_by = ?, approved_at = ? WHERE id = ? AND status = 'submitted'").bind(user.id, new Date().toISOString(), id));
    if (receipt.purchaseOrderId) {
      // PO progress is based only on approved Goods Receipts; submitted receipts do not increase received quantity.
      statements.push(c.env.DB.prepare(
        `UPDATE purchase_orders SET status = CASE WHEN EXISTS (
           SELECT 1 FROM purchase_order_items poi
           WHERE poi.purchase_order_id = ? AND poi.ordered_qty - poi.cancelled_qty > COALESCE((
             SELECT SUM(gri.received_qty) FROM goods_receipt_items gri
             JOIN goods_receipts gr ON gr.id = gri.goods_receipt_id
             WHERE gri.purchase_order_item_id = poi.id AND gr.status = 'approved'
           ), 0)
         ) THEN 'partially_received' ELSE 'received' END
         WHERE id = ? AND status IN ('ordered','partially_received')`,
      ).bind(receipt.purchaseOrderId, receipt.purchaseOrderId));
    }
    const receiptValueSatang = items.reduce((sum, item) => sum + Number(item.received_qty) * Number(item.unit_cost_satang), 0);
    if (receiptValueSatang > 0) {
      let advanceToApplySatang = 0;
      if (receipt.purchaseOrderId) {
        const allocationState = await c.env.DB.prepare(
          `SELECT
             COALESCE((SELECT opening_advance_satang FROM accounting_opening_po_positions WHERE purchase_order_id=?),0) AS openingAdvanceSatang,
             COALESCE((SELECT SUM(jl.debit_satang-jl.credit_satang)
                       FROM journal_entries je JOIN journal_lines jl ON jl.journal_entry_id=je.id
                       WHERE je.origin_type IN ('supplier_payment','supplier_payment_void')
                         AND je.related_entity_id=? AND je.status='posted' AND jl.chart_account_id='coa-1301'),0) AS postCutoverAdvanceSatang,
             COALESCE((SELECT SUM(jl.credit_satang-jl.debit_satang)
                       FROM journal_entries je JOIN journal_lines jl ON jl.journal_entry_id=je.id
                       WHERE je.origin_type='goods_receipt' AND je.related_entity_id=?
                         AND je.status='posted' AND jl.chart_account_id='coa-1301'),0) AS alreadyAppliedAdvanceSatang`,
        ).bind(receipt.purchaseOrderId, receipt.purchaseOrderId, receipt.purchaseOrderId)
          .first<{ openingAdvanceSatang: number; postCutoverAdvanceSatang: number; alreadyAppliedAdvanceSatang: number }>();
        const unappliedAdvance = Math.max(0, Number(allocationState?.openingAdvanceSatang ?? 0)
          + Number(allocationState?.postCutoverAdvanceSatang ?? 0)
          - Number(allocationState?.alreadyAppliedAdvanceSatang ?? 0));
        advanceToApplySatang = Math.min(receiptValueSatang, unappliedAdvance);
      }
      const receiptJournalLines: AutoJournalLine[] = [
        { chartAccountId: "coa-1200", description: `รับสินค้าเข้า ${receipt.receipt_number}`, debitSatang: receiptValueSatang, creditSatang: 0 },
        { chartAccountId: "coa-2101", description: `ตั้งเจ้าหนี้จากใบรับสินค้า ${receipt.receipt_number}`, debitSatang: 0, creditSatang: receiptValueSatang },
      ];
      if (advanceToApplySatang > 0) {
        receiptJournalLines.push(
          { chartAccountId: "coa-2101", description: `นำเงินจ่ายล่วงหน้ามาตัดเจ้าหนี้ ${receipt.receipt_number}`, debitSatang: advanceToApplySatang, creditSatang: 0 },
          { chartAccountId: "coa-1301", description: `ตัดเงินจ่ายล่วงหน้า Supplier ${receipt.receipt_number}`, debitSatang: 0, creditSatang: advanceToApplySatang },
        );
      }
      statements.push(...await buildAutoJournalStatements(c.env.DB, {
        originType: "goods_receipt", originId: id, relatedEntityId: receipt.purchaseOrderId,
        entryDate: bangkokDateString(new Date()), memo: `บันทึกบัญชีอัตโนมัติจากใบรับสินค้า ${receipt.receipt_number}`,
        createdBy: user.id, lines: receiptJournalLines,
      }));
    }
    statements.push(c.env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, after_json) VALUES (?, ?, 'goods_receipt.approved', 'goods_receipt', ?, ?)").bind(crypto.randomUUID(), user.id, id, JSON.stringify({ receiptNumber: receipt.receipt_number, itemCount: items.length })));
    await c.env.DB.batch(statements);
    return c.json({ success: true, status: "approved", itemCount: items.length, costMethod: "weighted_average" });
  } catch (error) {
    if (error instanceof Error && /UNIQUE/i.test(error.message)) return jsonError("Lot ซ้ำหรือใบรับสินค้านี้อาจถูกอนุมัติไปแล้ว", 409);
    return jsonError("ไม่สามารถอนุมัติใบรับสินค้าได้", 503);
  }
});

api.post("/api/goods-receipts/:id/reject", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง", 403);
  const body = await readJson(c.req.raw); if (!body) return jsonError("ข้อมูลที่ส่งมาไม่ถูกต้อง", 400);
  const reason = textField(body.reason, 500); if (reason.length < 3) return jsonError("กรุณาระบุเหตุผลอย่างน้อย 3 ตัวอักษร", 400);
  const id = c.req.param("id"); const user = c.get("user");
  try {
    const receipt = await c.env.DB.prepare("SELECT status FROM goods_receipts WHERE id = ?").bind(id).first<{ status: string }>();
    if (!receipt) return jsonError("ไม่พบใบรับสินค้า", 404);
    if (receipt.status !== "submitted") return jsonError("ปฏิเสธได้เฉพาะใบรับสินค้าที่ส่งตรวจสอบแล้ว", 409);
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE goods_receipts SET status = 'rejected', rejected_by = ?, rejected_at = ?, rejection_reason = ? WHERE id = ? AND status = 'submitted'").bind(user.id, new Date().toISOString(), reason, id),
      c.env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, after_json) VALUES (?, ?, 'goods_receipt.rejected', 'goods_receipt', ?, ?)").bind(crypto.randomUUID(), user.id, id, JSON.stringify({ reason })),
    ]);
    return c.json({ success: true, status: "rejected" });
  } catch { return jsonError("ไม่สามารถปฏิเสธใบรับสินค้าได้", 503); }
});


// Phase 1.4-F: POS product lookup, authoritative checkout, FEFO decrement and receipt history.
function allocateIntegerAmount(total: number, weights: number[]): number[] {
  if (weights.length === 0) return [];
  const weightTotal = weights.reduce((sum, value) => sum + value, 0);
  if (weightTotal <= 0 || total <= 0) return weights.map(() => 0);
  const exact = weights.map((weight) => total * weight / weightTotal);
  const allocated = exact.map((value) => Math.floor(value));
  let remainder = total - allocated.reduce((sum, value) => sum + value, 0);
  const order = exact.map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (let index = 0; index < remainder; index += 1) allocated[order[index % order.length].index] += 1;
  return allocated;
}

async function loadSaleReceipt(db: D1Database, id: string): Promise<Record<string, unknown> | null> {
  const sale = await db.prepare(
    `SELECT s.id, s.receipt_number AS receiptNumber, s.subtotal_satang AS subtotalSatang,
            s.discount_satang AS discountSatang, s.vat_satang AS vatSatang,
            s.total_satang AS totalSatang, s.status, s.created_at AS createdAt,
            s.cash_received_satang AS cashReceivedSatang, s.change_satang AS changeSatang,
            s.vat_rate_basis_points AS vatRateBasisPoints,
            u.display_name AS cashierName, p.payment_method AS paymentMethod,
            p.reference_note AS referenceNote
     FROM sales s JOIN users u ON u.id = s.cashier_id
     LEFT JOIN payments p ON p.sale_id = s.id WHERE s.id = ? LIMIT 1`,
  ).bind(id).first<Record<string, unknown>>();
  if (!sale) return null;
  const items = await db.prepare(
    `SELECT si.product_id AS productId, COALESCE(si.product_code_snapshot, p.product_code) AS productCode,
            si.product_name_snapshot AS productName, MAX(si.barcode_snapshot) AS barcode,
            GROUP_CONCAT(DISTINCT l.lot_number) AS lotNumber, SUM(si.quantity) AS quantity,
            si.unit_price_satang AS unitPriceSatang, SUM(si.discount_satang) AS discountSatang,
            SUM(si.vat_satang) AS vatSatang, SUM(si.line_total_satang) AS lineTotalSatang,
            si.vat_price_mode_snapshot AS vatPriceModeSnapshot
     FROM sale_items si JOIN products p ON p.id = si.product_id
     LEFT JOIN inventory_lots l ON l.id = si.lot_id
     WHERE si.sale_id = ?
     GROUP BY si.product_id, productCode, si.product_name_snapshot, si.unit_price_satang, si.vat_price_mode_snapshot
     ORDER BY MIN(si.rowid)`,
  ).bind(id).all();
  return { ...sale, items: items.results ?? [] };
}

api.get("/api/pos/products", requireAuth, async (c) => {
  const search = textField(c.req.query("search"), 100);
  const escaped = search.replace(/[\\%_]/g, "\\$&");
  try {
    const rows = await c.env.DB.prepare(
      `SELECT p.id, p.product_code AS productCode, p.name, p.selling_price_satang AS sellingPriceSatang,
              p.vat_price_mode AS vatPriceMode, p.minimum_stock AS minimumStock,
              COALESCE(u.name, 'ชิ้น') AS unitName,
              COALESCE((SELECT SUM(l.remaining_qty) FROM inventory_lots l
                        WHERE l.product_id = p.id AND l.remaining_qty > 0
                          AND (l.expiry_date IS NULL OR date(l.expiry_date) >= date('now', '+7 hours'))), 0) AS availableQty,
              (SELECT json_group_array(barcode) FROM product_barcodes b WHERE b.product_id = p.id) AS barcodes,
              CASE WHEN lower(p.product_code) = lower(?) THEN 0
                   WHEN EXISTS (SELECT 1 FROM product_barcodes bx WHERE bx.product_id = p.id AND bx.barcode = ?) THEN 0
                   ELSE 1 END AS searchRank
       FROM products p LEFT JOIN units u ON u.id = p.unit_id
       WHERE p.is_active = 1
         AND (? = '' OR p.name LIKE ? ESCAPE '\\' OR p.product_code LIKE ? ESCAPE '\\'
              OR EXISTS (SELECT 1 FROM product_barcodes b WHERE b.product_id = p.id AND b.barcode LIKE ? ESCAPE '\\'))
       ORDER BY searchRank, p.name COLLATE NOCASE LIMIT 80`
    ).bind(search, search, search, `%${escaped}%`, `%${escaped}%`, `%${escaped}%`).all<Record<string, unknown>>();
    const products = (rows.results ?? []).map((row) => ({
      ...row,
      barcodes: typeof row.barcodes === "string" ? JSON.parse(row.barcodes) as string[] : [],
      availableQty: Number(row.availableQty ?? 0),
    }));
    return c.json({ products });
  } catch {
    return jsonError("ไม่สามารถค้นหาสินค้าสำหรับ POS ได้", 503);
  }
});

api.post("/api/sales", requireAuth, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลการขายไม่ถูกต้อง", 400);
  const requestId = textField(body.clientRequestId, 80);
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(requestId)) return jsonError("รหัสคำขอขายไม่ถูกต้อง กรุณาลองใหม่", 400);
  const paymentMethod = body.paymentMethod;
  if (paymentMethod !== "cash" && paymentMethod !== "bank_transfer" && paymentMethod !== "qr_manual") {
    return jsonError("วิธีชำระเงินไม่ถูกต้อง", 400);
  }
  const discountSatang = body.discountSatang === undefined ? 0 : body.discountSatang;
  if (!Number.isSafeInteger(discountSatang) || Number(discountSatang) < 0) return jsonError("ส่วนลดไม่ถูกต้อง", 400);
  const referenceNote = textField(body.referenceNote, 160) || null;
  const rawItems = body.items;
  if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 30) return jsonError("กรุณาระบุสินค้า 1–30 รายการ", 400);

  const merged = new Map<string, { productId: string; quantity: number; barcode: string | null }>();
  for (const raw of rawItems) {
    if (!raw || typeof raw !== "object") return jsonError("รายการสินค้าไม่ถูกต้อง", 400);
    const item = raw as Record<string, unknown>;
    const productId = optionalId(item.productId);
    const quantity = item.quantity;
    const barcode = textField(item.barcode, 64) || null;
    if (!productId || !Number.isSafeInteger(quantity) || Number(quantity) < 1 || Number(quantity) > 10000) {
      return jsonError("กรุณาตรวจสอบสินค้าและจำนวนขาย (จำนวนต้องเป็นชิ้นเต็ม)", 400);
    }
    const previous = merged.get(productId);
    const nextQuantity = (previous?.quantity ?? 0) + Number(quantity);
    if (nextQuantity > 10000) return jsonError("จำนวนสินค้าต่อรายการเกินกำหนด", 400);
    merged.set(productId, { productId, quantity: nextQuantity, barcode: barcode ?? previous?.barcode ?? null });
  }

  const user = c.get("user");
  try {
    // Idempotency prevents duplicate receipts if the cashier retries the same checkout request.
    const existing = await c.env.DB.prepare(
      "SELECT id FROM sales WHERE cashier_id = ? AND client_request_id = ? LIMIT 1",
    ).bind(user.id, requestId).first<{ id: string }>();
    if (existing) {
      const existingReceipt = await loadSaleReceipt(c.env.DB, existing.id);
      if (existingReceipt) return c.json({ success: true, duplicate: true, sale: existingReceipt });
    }

    const vatSetting = await c.env.DB.prepare(
      "SELECT setting_value FROM system_settings WHERE setting_key = 'vat_rate_basis_points' LIMIT 1",
    ).first<{ setting_value: string }>();
    const configuredRate = vatSetting ? Number(vatSetting.setting_value) : 700;
    const vatRateBasisPoints = Number.isSafeInteger(configuredRate) && configuredRate >= 0 && configuredRate <= 10000 ? configuredRate : 700;

    type CartProduct = {
      productId: string; productCode: string; name: string; unitPrice: number;
      vatMode: "inclusive" | "exclusive" | "exempt"; quantity: number; barcode: string | null;
      lots: Array<{ id: string; lotNumber: string; expiryDate: string | null; receivedDate: string; remainingQty: number }>;
      costMicrosatang: number;
    };
    const cart: CartProduct[] = [];
    for (const requested of merged.values()) {
      const product = await c.env.DB.prepare(
        `SELECT id, product_code AS productCode, name, selling_price_satang AS unitPrice,
                vat_price_mode AS vatMode
         FROM products WHERE id = ? AND is_active = 1 LIMIT 1`,
      ).bind(requested.productId).first<{ id: string; productCode: string; name: string; unitPrice: number; vatMode: "inclusive" | "exclusive" | "exempt" }>();
      if (!product) return jsonError("มีสินค้าที่ไม่พบหรือปิดใช้งานอยู่ กรุณาโหลดรายการสินค้าใหม่", 409);
      if (requested.barcode) {
        const barcodeRow = await c.env.DB.prepare("SELECT barcode FROM product_barcodes WHERE product_id = ? AND barcode = ?")
          .bind(product.id, requested.barcode).first();
        if (!barcodeRow) return jsonError(`Barcode ของสินค้า ${product.productCode} ไม่ตรงกับข้อมูลสินค้า`, 409);
      }
      const lotResult = await c.env.DB.prepare(
        `SELECT id, lot_number AS lotNumber, expiry_date AS expiryDate,
                received_date AS receivedDate, remaining_qty AS remainingQty
         FROM inventory_lots
         WHERE product_id = ? AND remaining_qty > 0
           AND (expiry_date IS NULL OR date(expiry_date) >= date('now', '+7 hours'))
         ORDER BY CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END,
                  date(expiry_date) ASC, date(received_date) ASC, created_at ASC`
      ).bind(product.id).all<{ id: string; lotNumber: string; expiryDate: string | null; receivedDate: string; remainingQty: number }>();
      const lots = lotResult.results ?? [];
      const availableQty = lots.reduce((sum, lot) => sum + Number(lot.remainingQty), 0);
      if (availableQty < requested.quantity) {
        return jsonError(`สินค้า ${product.name} มีสต็อกพร้อมขาย ${availableQty} ชิ้น แต่ต้องการ ${requested.quantity} ชิ้น`, 409);
      }
      const cost = await c.env.DB.prepare(
        "SELECT average_cost_satang AS averageCostSatang, average_cost_microsatang AS averageCostMicrosatang FROM product_costs WHERE product_id = ?",
      ).bind(product.id).first<{ averageCostSatang: number; averageCostMicrosatang: number | null }>();
      let costMicrosatang = cost?.averageCostMicrosatang == null
        ? (cost?.averageCostSatang == null ? 0 : Number(cost.averageCostSatang) * 10000)
        : Number(cost.averageCostMicrosatang);
      if (costMicrosatang === 0 && availableQty > 0) {
        const fallback = await c.env.DB.prepare(
          `SELECT CAST(ROUND(SUM(remaining_qty * unit_cost_satang) * 10000.0 / SUM(remaining_qty)) AS INTEGER) AS averageCostMicrosatang
           FROM inventory_lots WHERE product_id = ? AND remaining_qty > 0`,
        ).bind(product.id).first<{ averageCostMicrosatang: number | null }>();
        costMicrosatang = Number(fallback?.averageCostMicrosatang ?? 0);
      }
      cart.push({ productId: product.id, productCode: product.productCode, name: product.name,
        unitPrice: Number(product.unitPrice), vatMode: product.vatMode, quantity: requested.quantity,
        barcode: requested.barcode, lots, costMicrosatang });
    }

    const subtotalSatang = cart.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
    if (!Number.isSafeInteger(subtotalSatang)) return jsonError("ยอดขายสูงเกินกว่าระบบรองรับ", 400);
    if (Number(discountSatang) > subtotalSatang) return jsonError("ส่วนลดต้องไม่มากกว่ายอดสินค้าก่อนส่วนลด", 400);
    const discounts = allocateIntegerAmount(Number(discountSatang), cart.map((item) => item.unitPrice * item.quantity));

    const calculated = cart.map((item, index) => {
      const gross = item.unitPrice * item.quantity;
      const netBeforeVat = gross - discounts[index];
      const vat = item.vatMode === "inclusive"
        ? Math.round(netBeforeVat * vatRateBasisPoints / (10000 + vatRateBasisPoints))
        : item.vatMode === "exclusive"
          ? Math.round(netBeforeVat * vatRateBasisPoints / 10000)
          : 0;
      const total = item.vatMode === "exclusive" ? netBeforeVat + vat : netBeforeVat;
      return { ...item, gross, discount: discounts[index], vat, total };
    });
    const vatSatang = calculated.reduce((sum, item) => sum + item.vat, 0);
    const totalSatang = calculated.reduce((sum, item) => sum + item.total, 0);
    if (totalSatang <= 0) return jsonError("ยอดชำระต้องมากกว่า 0 บาท", 400);

    const cashReceivedSatang = paymentMethod === "cash" ? body.cashReceivedSatang : 0;
    if (paymentMethod === "cash" && (!Number.isSafeInteger(cashReceivedSatang) || Number(cashReceivedSatang) < totalSatang)) {
      return jsonError("จำนวนเงินสดที่รับมาต้องไม่น้อยกว่ายอดสุทธิ", 400);
    }
    const actualCashReceived = paymentMethod === "cash" ? Number(cashReceivedSatang) : 0;
    const changeSatang = paymentMethod === "cash" ? actualCashReceived - totalSatang : 0;

    const saleId = crypto.randomUUID();
    const bangkokDate = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10).replace(/-/g, "");
    const receiptNumber = `POS-${bangkokDate}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    const now = new Date().toISOString();
    const statements = [c.env.DB.prepare(
      `INSERT INTO sales
        (id, receipt_number, cashier_id, subtotal_satang, discount_satang, vat_satang, total_satang,
         status, note, created_at, cash_received_satang, change_satang, vat_rate_basis_points, client_request_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?, ?)`
    ).bind(saleId, receiptNumber, user.id, subtotalSatang, Number(discountSatang), vatSatang, totalSatang,
      referenceNote, now, actualCashReceived, changeSatang, vatRateBasisPoints, requestId)];

    let allocationRowCount = 0;
    for (const item of calculated) {
      let remaining = item.quantity;
      const allocations: Array<{ lotId: string; lotNumber: string; quantity: number }> = [];
      for (const lot of item.lots) {
        if (remaining <= 0) break;
        const quantity = Math.min(remaining, Number(lot.remainingQty));
        if (quantity > 0) allocations.push({ lotId: lot.id, lotNumber: lot.lotNumber, quantity });
        remaining -= quantity;
      }
      if (remaining > 0) return jsonError(`สต็อกสินค้า ${item.name} เปลี่ยนแปลงระหว่างทำรายการ กรุณาลองใหม่`, 409);
      allocationRowCount += allocations.length;
      if (allocationRowCount > 250) return jsonError("รายการนี้กระจายหลาย Lot เกินขีดจำกัด กรุณาแบ่งขายเป็นรายการย่อย", 400);
      const weights = allocations.map((allocation) => allocation.quantity);
      const lotDiscounts = allocateIntegerAmount(item.discount, weights);
      const lotVats = allocateIntegerAmount(item.vat, weights);
      const lotTotals = allocateIntegerAmount(item.total, weights);
      allocations.forEach((allocation, allocationIndex) => {
        const saleItemId = crypto.randomUUID();
        statements.push(c.env.DB.prepare(
          `INSERT INTO sale_items
            (id, sale_id, product_id, lot_id, product_name_snapshot, barcode_snapshot, quantity,
             unit_price_satang, unit_cost_satang, discount_satang, vat_satang, line_total_satang,
             unit_cost_microsatang, vat_price_mode_snapshot, product_code_snapshot)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(saleItemId, saleId, item.productId, allocation.lotId, item.name, item.barcode,
          allocation.quantity, item.unitPrice, Math.round(item.costMicrosatang / 10000),
          lotDiscounts[allocationIndex], lotVats[allocationIndex], lotTotals[allocationIndex],
          item.costMicrosatang, item.vatMode, item.productCode));
        statements.push(c.env.DB.prepare(
          `INSERT INTO stock_movements
            (id, product_id, lot_id, movement_type, quantity, source_type, source_id, performed_by, note)
           VALUES (?, ?, ?, 'sale_out', ?, 'sale', ?, ?, ?)`
        ).bind(crypto.randomUUID(), item.productId, allocation.lotId, allocation.quantity, saleId,
          user.id, `ขายตามใบเสร็จ ${receiptNumber} · FEFO`));
      });
    }

    statements.push(c.env.DB.prepare(
      "INSERT INTO payments (id, sale_id, payment_method, amount_satang, reference_note, received_by) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), saleId, paymentMethod, totalSatang, referenceNote, user.id));
    statements.push(c.env.DB.prepare(
      "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, after_json) VALUES (?, ?, 'sale.completed', 'sale', ?, ?)"
    ).bind(crypto.randomUUID(), user.id, saleId, JSON.stringify({ receiptNumber, subtotalSatang, discountSatang, vatSatang, totalSatang, paymentMethod, itemCount: cart.length, vatRateBasisPoints })));

    const saleCashChart = await resolvePaymentChartAccount(c.env.DB, paymentMethod);
    const saleCogsMicrosatang = calculated.reduce((sum, item) => sum + Number(item.quantity) * Number(item.costMicrosatang), 0);
    const saleCogsSatang = Math.round(saleCogsMicrosatang / 10000);
    const saleJournalLines: AutoJournalLine[] = [
      { chartAccountId: saleCashChart, description: `รับชำระจากใบเสร็จ ${receiptNumber}`, debitSatang: totalSatang, creditSatang: 0 },
      { chartAccountId: "coa-4101", description: `รายได้จากการขาย ${receiptNumber} (ไม่รวม VAT)`, debitSatang: 0, creditSatang: totalSatang - vatSatang },
      { chartAccountId: "coa-2201", description: `ภาษีขาย ${receiptNumber}`, debitSatang: 0, creditSatang: vatSatang },
    ];
    if (saleCogsSatang > 0) {
      saleJournalLines.push(
        { chartAccountId: "coa-5101", description: `ต้นทุนขายตาม WAC ${receiptNumber}`, debitSatang: saleCogsSatang, creditSatang: 0 },
        { chartAccountId: "coa-1200", description: `ตัดสินค้าคงเหลือตาม WAC ${receiptNumber}`, debitSatang: 0, creditSatang: saleCogsSatang },
      );
    }
    if (saleJournalLines.some((line) => line.debitSatang > 0 || line.creditSatang > 0)) {
      statements.push(...await buildAutoJournalStatements(c.env.DB, {
        originType: "sale", originId: saleId, entryDate: bangkokDateString(new Date(now)),
        memo: `บันทึกบัญชีอัตโนมัติจากการขาย ${receiptNumber}`, createdBy: user.id, lines: saleJournalLines,
      }));
    }

    await c.env.DB.batch(statements);
    return c.json({ success: true, sale: {
      id: saleId, receiptNumber, createdAt: now, cashierName: user.display_name,
      subtotalSatang, discountSatang: Number(discountSatang), vatSatang, totalSatang,
      vatRateBasisPoints, paymentMethod, cashReceivedSatang: actualCashReceived, changeSatang,
      items: calculated.map((item) => ({ productId: item.productId, productCode: item.productCode,
        productName: item.name, quantity: item.quantity, unitPriceSatang: item.unitPrice,
        discountSatang: item.discount, vatSatang: item.vat, lineTotalSatang: item.total,
        vatPriceMode: item.vatMode, lots: item.lots.map((lot) => lot.lotNumber) }))
    } }, 201);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/POS_STOCK_UNAVAILABLE/i.test(message)) return jsonError("สต็อก Lot เปลี่ยนแปลงหรือ Lot หมดอายุระหว่างชำระเงิน กรุณารีเฟรชสินค้าแล้วลองใหม่", 409);
    if (/UNIQUE/i.test(message)) {
      const duplicate = await c.env.DB.prepare(
        "SELECT id FROM sales WHERE cashier_id = ? AND client_request_id = ? LIMIT 1",
      ).bind(user.id, requestId).first<{ id: string }>();
      if (duplicate) {
        const duplicateReceipt = await loadSaleReceipt(c.env.DB, duplicate.id);
        if (duplicateReceipt) return c.json({ success: true, duplicate: true, sale: duplicateReceipt });
      }
      return jsonError("เลขที่ใบเสร็จซ้ำ กรุณาลองทำรายการใหม่", 409);
    }
    return jsonError("ไม่สามารถบันทึกการขายได้ รายการและการตัดสต็อกถูกยกเลิกแล้ว กรุณาตรวจสอบสต็อกแล้วลองใหม่", 503);
  }
});

api.get("/api/sales", requireAuth, async (c) => {
  const requestedDays = Number(c.req.query("days") ?? 30);
  const days = [7, 30, 90, 365].includes(requestedDays) ? requestedDays : 30;
  const limit = Math.min(200, Math.max(1, Number(c.req.query("limit") ?? 100) || 100));
  try {
    const rows = await c.env.DB.prepare(
      `SELECT s.id, s.receipt_number AS receiptNumber, s.subtotal_satang AS subtotalSatang,
              s.discount_satang AS discountSatang, s.vat_satang AS vatSatang,
              s.total_satang AS totalSatang, s.status, s.created_at AS createdAt,
              u.display_name AS cashierName, p.payment_method AS paymentMethod,
              (SELECT COUNT(DISTINCT si.product_id) FROM sale_items si WHERE si.sale_id = s.id) AS productCount,
              (SELECT COALESCE(SUM(si.quantity), 0) FROM sale_items si WHERE si.sale_id = s.id) AS totalQuantity
       FROM sales s JOIN users u ON u.id = s.cashier_id
       LEFT JOIN payments p ON p.sale_id = s.id
       WHERE julianday(s.created_at) >= julianday('now', '-' || ? || ' days')
       ORDER BY s.created_at DESC LIMIT ?`
    ).bind(days, limit).all();
    return c.json({ days, sales: rows.results ?? [] });
  } catch {
    return jsonError("ไม่สามารถโหลดประวัติการขายได้", 503);
  }
});

api.get("/api/sales/:id", requireAuth, async (c) => {
  const id = c.req.param("id");
  try {
    const sale = await c.env.DB.prepare(
      `SELECT s.id, s.receipt_number AS receiptNumber, s.subtotal_satang AS subtotalSatang,
              s.discount_satang AS discountSatang, s.vat_satang AS vatSatang,
              s.total_satang AS totalSatang, s.status, s.created_at AS createdAt,
              s.cash_received_satang AS cashReceivedSatang, s.change_satang AS changeSatang,
              s.vat_rate_basis_points AS vatRateBasisPoints,
              u.display_name AS cashierName, p.payment_method AS paymentMethod,
              p.reference_note AS referenceNote
       FROM sales s JOIN users u ON u.id = s.cashier_id
       LEFT JOIN payments p ON p.sale_id = s.id WHERE s.id = ? LIMIT 1`
    ).bind(id).first<Record<string, unknown>>();
    if (!sale) return jsonError("ไม่พบใบเสร็จ", 404);
    const items = await c.env.DB.prepare(
      `SELECT si.product_id AS productId, COALESCE(si.product_code_snapshot, p.product_code) AS productCode,
              si.product_name_snapshot AS productName, MAX(si.barcode_snapshot) AS barcode,
              GROUP_CONCAT(DISTINCT l.lot_number) AS lotNumber, SUM(si.quantity) AS quantity,
              si.unit_price_satang AS unitPriceSatang, SUM(si.discount_satang) AS discountSatang,
              SUM(si.vat_satang) AS vatSatang, SUM(si.line_total_satang) AS lineTotalSatang,
              si.vat_price_mode_snapshot AS vatPriceModeSnapshot
       FROM sale_items si JOIN products p ON p.id = si.product_id
       LEFT JOIN inventory_lots l ON l.id = si.lot_id
       WHERE si.sale_id = ?
       GROUP BY si.product_id, productCode, si.product_name_snapshot, si.unit_price_satang, si.vat_price_mode_snapshot
       ORDER BY MIN(si.rowid)`
    ).bind(id).all();
    return c.json({ sale, items: items.results ?? [] });
  } catch {
    return jsonError("ไม่สามารถโหลดรายละเอียดใบเสร็จได้", 503);
  }
});

// Phase 1.5: inspected sales returns and manual refunds.
api.get("/api/sales/:id/returnable-items", requireAuth, async (c) => {
  const saleId = c.req.param("id");
  try {
    const sale = await c.env.DB.prepare(
      "SELECT id, receipt_number AS receiptNumber, status FROM sales WHERE id = ? LIMIT 1",
    ).bind(saleId).first<{ id: string; receiptNumber: string; status: string }>();
    if (!sale) return jsonError("ไม่พบรายการขาย", 404);
    const rows = await c.env.DB.prepare(
      `SELECT si.id AS saleItemId, si.product_id AS productId,
              COALESCE(si.product_code_snapshot, p.product_code) AS productCode,
              si.product_name_snapshot AS productName, si.quantity AS soldQuantity,
              si.unit_price_satang AS unitPriceSatang, si.line_total_satang AS lineTotalSatang,
              si.unit_cost_satang AS unitCostSatang, si.unit_cost_microsatang AS unitCostMicrosatang,
              l.lot_number AS originalLotNumber, l.expiry_date AS originalExpiryDate,
              COALESCE((SELECT SUM(sri.quantity) FROM sales_return_items sri
                        JOIN sales_returns sr ON sr.id = sri.return_id
                        WHERE sri.sale_item_id = si.id AND sr.status = 'approved'), 0) AS returnedQuantity,
              COALESCE((SELECT SUM(sri.quantity) FROM sales_return_items sri
                        JOIN sales_returns sr ON sr.id = sri.return_id
                        WHERE sri.sale_item_id = si.id AND sr.status = 'submitted'), 0) AS pendingQuantity
       FROM sale_items si JOIN products p ON p.id = si.product_id
       LEFT JOIN inventory_lots l ON l.id = si.lot_id
       WHERE si.sale_id = ? ORDER BY si.rowid`,
    ).bind(saleId).all<Record<string, unknown>>();
    const items = (rows.results ?? []).map((row) => ({
      ...row,
      soldQuantity: Number(row.soldQuantity),
      returnedQuantity: Number(row.returnedQuantity ?? 0),
      pendingQuantity: Number(row.pendingQuantity ?? 0),
      returnableQuantity: Math.max(0, Number(row.soldQuantity) - Number(row.returnedQuantity ?? 0) - Number(row.pendingQuantity ?? 0)),
    }));
    return c.json({ sale, items });
  } catch {
    return jsonError("ไม่สามารถโหลดรายการสินค้าที่คืนได้", 503);
  }
});

api.get("/api/sales-returns", requireAuth, async (c) => {
  const requestedDays = Number(c.req.query("days") ?? 30);
  const days = [7, 30, 90, 365].includes(requestedDays) ? requestedDays : 30;
  const limit = Math.min(200, Math.max(1, Number(c.req.query("limit") ?? 100) || 100));
  try {
    const rows = await c.env.DB.prepare(
      `SELECT r.id, r.sale_id AS saleId, s.receipt_number AS receiptNumber,
              r.refund_method AS refundMethod, r.refund_total_satang AS refundTotalSatang,
              r.reason, r.status, r.refund_reference AS refundReference,
              r.created_at AS createdAt, creator.display_name AS processedByName,
              approver.display_name AS approvedByName, r.approved_at AS approvedAt,
              r.rejection_reason AS rejectionReason,
              (SELECT COUNT(*) FROM sales_return_items ri WHERE ri.return_id = r.id) AS itemCount,
              (SELECT COALESCE(SUM(ri.quantity), 0) FROM sales_return_items ri WHERE ri.return_id = r.id) AS totalQuantity
       FROM sales_returns r JOIN sales s ON s.id = r.sale_id
       JOIN users creator ON creator.id = r.processed_by
       LEFT JOIN users approver ON approver.id = r.approved_by
       WHERE julianday(r.created_at) >= julianday('now', '-' || ? || ' days')
       ORDER BY r.created_at DESC LIMIT ?`,
    ).bind(days, limit).all();
    return c.json({ days, returns: rows.results ?? [] });
  } catch {
    return jsonError("ไม่สามารถโหลดประวัติการคืนสินค้าได้", 503);
  }
});

api.get("/api/sales-returns/:id", requireAuth, async (c) => {
  const id = c.req.param("id");
  try {
    const returnRecord = await c.env.DB.prepare(
      `SELECT r.id, r.sale_id AS saleId, s.receipt_number AS receiptNumber,
              r.refund_method AS refundMethod, r.refund_total_satang AS refundTotalSatang,
              r.reason, r.status, r.refund_reference AS refundReference,
              r.created_at AS createdAt, r.approved_at AS approvedAt,
              r.rejection_reason AS rejectionReason, creator.display_name AS processedByName,
              approver.display_name AS approvedByName
       FROM sales_returns r JOIN sales s ON s.id = r.sale_id
       JOIN users creator ON creator.id = r.processed_by
       LEFT JOIN users approver ON approver.id = r.approved_by
       WHERE r.id = ? LIMIT 1`,
    ).bind(id).first<Record<string, unknown>>();
    if (!returnRecord) return jsonError("ไม่พบรายการคืนสินค้า", 404);
    const itemRows = await c.env.DB.prepare(
      `SELECT ri.id, ri.sale_item_id AS saleItemId, ri.quantity,
              ri.condition_status AS conditionStatus, ri.refund_amount_satang AS refundAmountSatang,
              ri.restock_lot_id AS restockLotId, returnedLot.lot_number AS restockLotNumber,
              si.product_name_snapshot AS productName,
              COALESCE(si.product_code_snapshot, p.product_code) AS productCode
       FROM sales_return_items ri JOIN sale_items si ON si.id = ri.sale_item_id
       JOIN products p ON p.id = si.product_id
       LEFT JOIN inventory_lots returnedLot ON returnedLot.id = ri.restock_lot_id
       WHERE ri.return_id = ? ORDER BY ri.rowid`,
    ).bind(id).all();
    return c.json({ returnRecord, items: itemRows.results ?? [] });
  } catch {
    return jsonError("ไม่สามารถโหลดรายละเอียดการคืนสินค้าได้", 503);
  }
});

api.post("/api/sales/:id/returns", requireAuth, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const saleId = c.req.param("id");
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลการคืนสินค้าไม่ถูกต้อง", 400);
  const requestId = textField(body.clientRequestId, 80);
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(requestId)) return jsonError("รหัสคำขอคืนสินค้าไม่ถูกต้อง กรุณาลองใหม่", 400);
  const refundMethod = body.refundMethod;
  if (refundMethod !== "cash" && refundMethod !== "bank_transfer") return jsonError("วิธีคืนเงินไม่ถูกต้อง", 400);
  const reason = textField(body.reason, 500);
  const refundReference = textField(body.refundReference, 160) || null;
  if (reason.length < 3) return jsonError("กรุณาระบุเหตุผลการคืนสินค้าอย่างน้อย 3 ตัวอักษร", 400);
  const rawItems = body.items;
  if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 30) return jsonError("กรุณาเลือกรายการสินค้าที่คืน 1–30 รายการ", 400);
  const user = c.get("user");
  try {
    const duplicate = await c.env.DB.prepare(
      "SELECT id, status FROM sales_returns WHERE processed_by = ? AND client_request_id = ? LIMIT 1",
    ).bind(user.id, requestId).first<{ id: string; status: string }>();
    if (duplicate) return c.json({ success: true, duplicate: true, returnId: duplicate.id, status: duplicate.status });

    const sale = await c.env.DB.prepare("SELECT id, status, receipt_number FROM sales WHERE id = ? LIMIT 1")
      .bind(saleId).first<{ id: string; status: string; receipt_number: string }>();
    if (!sale) return jsonError("ไม่พบรายการขาย", 404);
    if (sale.status !== "completed" && sale.status !== "partially_returned") return jsonError("รายการขายนี้ไม่สามารถคืนสินค้าได้", 409);

    const seen = new Set<string>();
    const selected: Array<{ saleItemId: string; quantity: number; conditionStatus: "resellable" | "damaged" }> = [];
    const todayBangkok = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
    for (const raw of rawItems) {
      if (!raw || typeof raw !== "object") return jsonError("รายการสินค้าที่คืนไม่ถูกต้อง", 400);
      const item = raw as Record<string, unknown>;
      const saleItemId = optionalId(item.saleItemId);
      const quantity = item.quantity;
      const conditionStatus = item.conditionStatus;
      if (!saleItemId || !Number.isSafeInteger(quantity) || Number(quantity) < 1 ||
          (conditionStatus !== "resellable" && conditionStatus !== "damaged")) {
        return jsonError("กรุณาตรวจสอบจำนวนคืนและสภาพสินค้า", 400);
      }
      if (seen.has(saleItemId)) return jsonError("มีรายการสินค้าเดิมซ้ำในคำขอคืน", 400);
      seen.add(saleItemId);
      const original = await c.env.DB.prepare(
        `SELECT si.id, si.quantity, l.expiry_date AS expiryDate
         FROM sale_items si LEFT JOIN inventory_lots l ON l.id = si.lot_id
         WHERE si.id = ? AND si.sale_id = ? LIMIT 1`,
      ).bind(saleItemId, saleId).first<{ id: string; quantity: number; expiryDate: string | null }>();
      if (!original) return jsonError("ไม่พบรายการสินค้าในใบเสร็จนี้", 404);
      const reserved = await c.env.DB.prepare(
        `SELECT COALESCE(SUM(ri.quantity), 0) AS quantity
         FROM sales_return_items ri JOIN sales_returns r ON r.id = ri.return_id
         WHERE ri.sale_item_id = ? AND r.status IN ('submitted','approved')`,
      ).bind(saleItemId).first<{ quantity: number }>();
      const remaining = Number(original.quantity) - Number(reserved?.quantity ?? 0);
      if (Number(quantity) > remaining) return jsonError(`จำนวนคืนเกินยอดที่ยังคืนได้ (คืนได้อีก ${remaining} ชิ้น)`, 409);
      if (conditionStatus === "resellable" && original.expiryDate && original.expiryDate < todayBangkok) {
        return jsonError("สินค้าจาก Lot ที่หมดอายุแล้วไม่สามารถตรวจเป็นสินค้าขายต่อได้ กรุณาเลือกสภาพชำรุด", 400);
      }
      selected.push({ saleItemId, quantity: Number(quantity), conditionStatus });
    }

    const returnId = crypto.randomUUID();
    const now = new Date().toISOString();
    const statements = [c.env.DB.prepare(
      `INSERT INTO sales_returns
        (id, sale_id, refund_method, refund_total_satang, reason, processed_by, created_at,
         status, refund_reference, client_request_id)
       VALUES (?, ?, ?, 0, ?, ?, ?, 'submitted', ?, ?)`,
    ).bind(returnId, saleId, refundMethod, reason, user.id, now, refundReference, requestId)];
    for (const item of selected) {
      statements.push(c.env.DB.prepare(
        `INSERT INTO sales_return_items (id, return_id, sale_item_id, quantity, condition_status, refund_amount_satang)
         VALUES (?, ?, ?, ?, ?, 0)`,
      ).bind(crypto.randomUUID(), returnId, item.saleItemId, item.quantity, item.conditionStatus));
    }
    statements.push(c.env.DB.prepare(
      "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, after_json) VALUES (?, ?, 'sale_return.submitted', 'sales_return', ?, ?)",
    ).bind(crypto.randomUUID(), user.id, returnId, JSON.stringify({ saleId, receiptNumber: sale.receipt_number, refundMethod, reason, items: selected })));
    await c.env.DB.batch(statements);
    return c.json({ success: true, returnId, status: "submitted", itemCount: selected.length }, 201);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/RETURN_QUANTITY_EXCEEDED/i.test(message)) return jsonError("จำนวนคืนเกินจำนวนที่ขายหรือมีคำขอคืนอื่นจองจำนวนนี้อยู่แล้ว", 409);
    if (/RETURN_SALE_ITEM_MISMATCH/i.test(message)) return jsonError("รายการสินค้าที่คืนไม่ตรงกับใบเสร็จ", 400);
    if (/UNIQUE/i.test(message)) return jsonError("คำขอคืนซ้ำ กรุณารีเฟรชประวัติการคืนสินค้า", 409);
    return jsonError("ไม่สามารถบันทึกคำขอคืนสินค้าได้", 503);
  }
});

api.post("/api/sales-returns/:id/approve", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง", 403);
  const id = c.req.param("id");
  const user = c.get("user");
  try {
    const returnRecord = await c.env.DB.prepare(
      `SELECT r.id, r.sale_id AS saleId, r.status, s.receipt_number AS receiptNumber,
              s.created_at AS saleCreatedAt, s.total_satang AS saleTotalSatang,
              COALESCE((SELECT SUM(si.quantity*COALESCE(si.unit_cost_microsatang,si.unit_cost_satang*10000))
                        FROM sale_items si WHERE si.sale_id=s.id),0) AS saleCostMicrosatang
       FROM sales_returns r JOIN sales s ON s.id = r.sale_id WHERE r.id = ? LIMIT 1`,
    ).bind(id).first<{ id: string; saleId: string; status: string; receiptNumber: string; saleCreatedAt: string; saleTotalSatang: number; saleCostMicrosatang: number }>();
    if (!returnRecord) return jsonError("ไม่พบคำขอคืนสินค้า", 404);
    if (returnRecord.status !== "submitted") return jsonError("อนุมัติได้เฉพาะคำขอที่รอตรวจสอบ", 409);
    const originalSaleJournal = await c.env.DB.prepare(
      "SELECT id FROM journal_entries WHERE origin_type='sale' AND origin_id=? AND status='posted' LIMIT 1",
    ).bind(returnRecord.saleId).first<{ id: string }>();
    const automationSetting = await c.env.DB.prepare(
      "SELECT created_at AS cutoverAt FROM accounting_automation_settings WHERE id='default'",
    ).first<{ cutoverAt: string }>();
    const isLegacySale = !originalSaleJournal && !!automationSetting && returnRecord.saleCreatedAt < automationSetting.cutoverAt;
    if (!originalSaleJournal && !isLegacySale && (Number(returnRecord.saleTotalSatang) > 0 || Number(returnRecord.saleCostMicrosatang) > 0)) {
      return jsonError("ไม่พบสมุดรายวันเดิมของการขายนี้ กรุณาตรวจสอบบัญชีอัตโนมัติก่อนอนุมัติคืนสินค้า", 409);
    }

    const result = await c.env.DB.prepare(
      `SELECT ri.id AS returnItemId, ri.sale_item_id AS saleItemId, ri.quantity,
              ri.condition_status AS conditionStatus, si.product_id AS productId,
              si.quantity AS soldQuantity, si.line_total_satang AS lineTotalSatang, si.vat_satang AS vatSatang,
              si.unit_cost_satang AS unitCostSatang, si.unit_cost_microsatang AS unitCostMicrosatang,
              si.product_name_snapshot AS productName, l.expiry_date AS expiryDate
       FROM sales_return_items ri JOIN sale_items si ON si.id = ri.sale_item_id
       LEFT JOIN inventory_lots l ON l.id = si.lot_id
       WHERE ri.return_id = ? ORDER BY ri.rowid`,
    ).bind(id).all<{
      returnItemId: string; saleItemId: string; quantity: number; conditionStatus: "resellable" | "damaged";
      productId: string; soldQuantity: number; lineTotalSatang: number; vatSatang: number; unitCostSatang: number;
      unitCostMicrosatang: number | null; productName: string; expiryDate: string | null;
    }>();
    const items = result.results ?? [];
    if (!items.length) return jsonError("ไม่พบรายการสินค้าในคำขอคืน", 400);
    const todayBangkok = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
    for (const item of items) {
      if (item.conditionStatus === "resellable" && item.expiryDate && item.expiryDate < todayBangkok) {
        return jsonError(`สินค้า ${item.productName} มาจาก Lot ที่หมดอายุแล้ว กรุณาปฏิเสธคำขอนี้และให้ตรวจสภาพเป็นชำรุด`, 409);
      }
    }

    const statements: D1PreparedStatement[] = [];
    const incomingByProduct = new Map<string, { quantity: number; valueMicrosatang: number }>();
    let refundTotalSatang = 0;
    let refundVatTotalSatang = 0;
    let returnedResellableCostMicrosatang = 0;
    for (const item of items) {
      const prior = await c.env.DB.prepare(
        `SELECT COALESCE(SUM(ri.quantity), 0) AS quantity,
                COALESCE(SUM(ri.refund_amount_satang), 0) AS refundAmount
         FROM sales_return_items ri JOIN sales_returns r ON r.id = ri.return_id
         WHERE ri.sale_item_id = ? AND r.status = 'approved'`,
      ).bind(item.saleItemId).first<{ quantity: number; refundAmount: number }>();
      const priorQuantity = Number(prior?.quantity ?? 0);
      const priorRefund = Number(prior?.refundAmount ?? 0);
      const cumulativeQty = priorQuantity + Number(item.quantity);
      const cumulativeRefund = Math.round(Number(item.lineTotalSatang) * cumulativeQty / Number(item.soldQuantity));
      const refundAmount = Math.max(0, cumulativeRefund - priorRefund);
      refundTotalSatang += refundAmount;
      const priorRefundVat = Math.round(Number(item.vatSatang) * priorQuantity / Number(item.soldQuantity));
      const cumulativeRefundVat = Math.round(Number(item.vatSatang) * cumulativeQty / Number(item.soldQuantity));
      refundVatTotalSatang += Math.max(0, cumulativeRefundVat - priorRefundVat);
      statements.push(c.env.DB.prepare(
        "UPDATE sales_return_items SET refund_amount_satang = ? WHERE id = ?",
      ).bind(refundAmount, item.returnItemId));

      if (item.conditionStatus === "resellable") {
        const costMicrosatang = item.unitCostMicrosatang == null || Number(item.unitCostMicrosatang) === 0
          ? Number(item.unitCostSatang) * 10000 : Number(item.unitCostMicrosatang);
        returnedResellableCostMicrosatang += Number(item.quantity) * costMicrosatang;
        const lotId = crypto.randomUUID();
        const returnLotNumber = `RET-${returnRecord.receiptNumber.slice(-12)}-${crypto.randomUUID().slice(0, 5).toUpperCase()}`;
        statements.push(c.env.DB.prepare(
          `INSERT INTO inventory_lots
            (id, product_id, lot_number, received_date, expiry_date, received_qty, remaining_qty,
             unit_cost_satang, source_type, source_id, unit_cost_microsatang)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'return', ?, ?)`,
        ).bind(lotId, item.productId, returnLotNumber, todayBangkok, item.expiryDate,
          item.quantity, item.quantity, Math.round(costMicrosatang / 10000), id, costMicrosatang));
        statements.push(c.env.DB.prepare(
          `INSERT INTO stock_movements
            (id, product_id, lot_id, movement_type, quantity, source_type, source_id, performed_by, note)
           VALUES (?, ?, ?, 'sale_return_in', ?, 'sales_return', ?, ?, ?)`,
        ).bind(crypto.randomUUID(), item.productId, lotId, item.quantity, id, user.id,
          `รับคืนสินค้าสภาพดีจาก ${returnRecord.receiptNumber}`));
        statements.push(c.env.DB.prepare("UPDATE sales_return_items SET restock_lot_id = ? WHERE id = ?")
          .bind(lotId, item.returnItemId));
        const current = incomingByProduct.get(item.productId) ?? { quantity: 0, valueMicrosatang: 0 };
        current.quantity += Number(item.quantity);
        current.valueMicrosatang += Number(item.quantity) * costMicrosatang;
        incomingByProduct.set(item.productId, current);
      } else {
        statements.push(c.env.DB.prepare(
          `INSERT INTO stock_movements
            (id, product_id, lot_id, movement_type, quantity, source_type, source_id, performed_by, note)
           VALUES (?, ?, NULL, 'damage_out', ?, 'sales_return', ?, ?, ?)`,
        ).bind(crypto.randomUUID(), item.productId, item.quantity, id, user.id,
          `รับคืนแต่ตรวจพบสินค้าชำรุดจาก ${returnRecord.receiptNumber} · ไม่เพิ่มเข้าสต็อก`));
      }
    }

    for (const [productId, incoming] of incomingByProduct) {
      const stock = await c.env.DB.prepare(
        "SELECT COALESCE(SUM(remaining_qty), 0) AS quantity FROM inventory_lots WHERE product_id = ? AND remaining_qty > 0",
      ).bind(productId).first<{ quantity: number }>();
      const quantityBefore = Number(stock?.quantity ?? 0);
      const previous = await c.env.DB.prepare(
        "SELECT average_cost_satang AS averageCostSatang, average_cost_microsatang AS averageCostMicrosatang FROM product_costs WHERE product_id = ?",
      ).bind(productId).first<{ averageCostSatang: number; averageCostMicrosatang: number | null }>();
      let averageBeforeMicrosatang = previous?.averageCostMicrosatang == null
        ? (previous?.averageCostSatang == null ? null : Number(previous.averageCostSatang) * 10000)
        : Number(previous.averageCostMicrosatang);
      if (averageBeforeMicrosatang === null && quantityBefore > 0) {
        const fallback = await c.env.DB.prepare(
          `SELECT CAST(ROUND(SUM(remaining_qty * unit_cost_microsatang) * 1.0 / SUM(remaining_qty)) AS INTEGER) AS value
           FROM inventory_lots WHERE product_id = ? AND remaining_qty > 0`,
        ).bind(productId).first<{ value: number | null }>();
        averageBeforeMicrosatang = fallback?.value ?? 0;
      }
      const quantityAfter = quantityBefore + incoming.quantity;
      const averageAfterMicrosatang = quantityBefore > 0 && averageBeforeMicrosatang !== null
        ? Math.round((quantityBefore * averageBeforeMicrosatang + incoming.valueMicrosatang) / quantityAfter)
        : Math.round(incoming.valueMicrosatang / incoming.quantity);
      const averageAfterSatang = Math.round(averageAfterMicrosatang / 10000);
      statements.push(c.env.DB.prepare(
        `INSERT INTO product_cost_history
          (id, product_id, source_type, source_id, quantity_before, average_cost_before_satang,
           received_quantity, received_value_satang, quantity_after, average_cost_after_satang,
           average_cost_before_microsatang, average_cost_after_microsatang, received_value_microsatang, actor_user_id)
         VALUES (?, ?, 'sales_return', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(crypto.randomUUID(), productId, id, quantityBefore,
        averageBeforeMicrosatang === null ? null : Math.round(averageBeforeMicrosatang / 10000),
        incoming.quantity, Math.round(incoming.valueMicrosatang / 10000), quantityAfter, averageAfterSatang,
        averageBeforeMicrosatang, averageAfterMicrosatang, incoming.valueMicrosatang, user.id));
      statements.push(c.env.DB.prepare(
        `INSERT INTO product_costs (product_id, average_cost_satang, average_cost_microsatang, last_updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(product_id) DO UPDATE SET
           average_cost_satang = excluded.average_cost_satang,
           average_cost_microsatang = excluded.average_cost_microsatang,
           last_updated_at = excluded.last_updated_at`,
      ).bind(productId, averageAfterSatang, averageAfterMicrosatang, new Date().toISOString()));
    }

    const now = new Date().toISOString();
    statements.push(c.env.DB.prepare(
      "UPDATE sales_returns SET status = 'approved', refund_total_satang = ?, approved_by = ?, approved_at = ? WHERE id = ? AND status = 'submitted'",
    ).bind(refundTotalSatang, user.id, now, id));
    statements.push(c.env.DB.prepare(
      `UPDATE sales SET status = CASE
         WHEN (SELECT COALESCE(SUM(si.quantity),0) FROM sale_items si WHERE si.sale_id = sales.id) <=
              (SELECT COALESCE(SUM(ri.quantity),0) FROM sales_return_items ri JOIN sales_returns r ON r.id = ri.return_id WHERE r.sale_id = sales.id AND r.status = 'approved')
         THEN 'returned' ELSE 'partially_returned' END
       WHERE id = ? AND status IN ('completed','partially_returned')`,
    ).bind(returnRecord.saleId));
    const returnMethod = await c.env.DB.prepare("SELECT refund_method AS refundMethod FROM sales_returns WHERE id=?")
      .bind(id).first<{ refundMethod: string }>();
    const refundChartAccount = await resolvePaymentChartAccount(c.env.DB, returnMethod?.refundMethod ?? "cash");
    const refundNetExVat = Math.max(0, refundTotalSatang - refundVatTotalSatang);
    const returnedCostSatang = Math.round(returnedResellableCostMicrosatang / 10000);
    const returnOffsetAccount = isLegacySale ? "coa-3102" : "coa-4191";
    const returnJournalLines: AutoJournalLine[] = [
      { chartAccountId: returnOffsetAccount, description: isLegacySale
          ? `ปรับทุนยกมาจากการคืนใบเสร็จเดิม ${returnRecord.receiptNumber}`
          : `รับคืนสินค้า ${returnRecord.receiptNumber} (ไม่รวม VAT)`,
        debitSatang: refundNetExVat, creditSatang: 0 },
      { chartAccountId: "coa-2201", description: `กลับรายการภาษีขายจากคืนสินค้า ${returnRecord.receiptNumber}`, debitSatang: refundVatTotalSatang, creditSatang: 0 },
      { chartAccountId: refundChartAccount, description: `จ่ายคืนลูกค้าตาม ${returnRecord.receiptNumber}`, debitSatang: 0, creditSatang: refundTotalSatang },
    ];
    if (returnedCostSatang > 0) {
      returnJournalLines.push(
        { chartAccountId: "coa-1200", description: `รับสินค้าคืนสภาพดี ${returnRecord.receiptNumber}`, debitSatang: returnedCostSatang, creditSatang: 0 },
        { chartAccountId: isLegacySale ? "coa-3102" : "coa-5101",
          description: isLegacySale
            ? `ปรับทุนยกมาจากการรับคืนสินค้าขายก่อนเริ่มบัญชีอัตโนมัติ ${returnRecord.receiptNumber}`
            : `กลับรายการต้นทุนขายสินค้าคืนสภาพดี ${returnRecord.receiptNumber}`,
          debitSatang: 0, creditSatang: returnedCostSatang },
      );
    }
    if (returnJournalLines.some((line) => line.debitSatang > 0 || line.creditSatang > 0)) {
      statements.push(...await buildAutoJournalStatements(c.env.DB, {
        originType: "sales_return", originId: id, relatedEntityId: returnRecord.saleId,
        entryDate: bangkokDateString(new Date()), memo: `บันทึกบัญชีอัตโนมัติจากการคืนสินค้า ${returnRecord.receiptNumber}`,
        createdBy: user.id, lines: returnJournalLines,
      }));
    }
    statements.push(c.env.DB.prepare(
      "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, after_json) VALUES (?, ?, 'sale_return.approved', 'sales_return', ?, ?)",
    ).bind(crypto.randomUUID(), user.id, id, JSON.stringify({ saleId: returnRecord.saleId, receiptNumber: returnRecord.receiptNumber, refundTotalSatang, restockedItems: items.filter((item) => item.conditionStatus === "resellable").length, damagedItems: items.filter((item) => item.conditionStatus === "damaged").length })));
    await c.env.DB.batch(statements);
    return c.json({ success: true, status: "approved", refundTotalSatang });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/UNIQUE/i.test(message)) return jsonError("เลข Lot รับคืนซ้ำ กรุณาลองใหม่", 409);
    return jsonError("ไม่สามารถอนุมัติคืนสินค้าได้ รายการคืนและการปรับสต็อกถูกยกเลิกแล้ว กรุณาตรวจสอบข้อมูล", 503);
  }
});

api.post("/api/sales-returns/:id/reject", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง", 403);
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลที่ส่งมาไม่ถูกต้อง", 400);
  const reason = textField(body.reason, 500);
  if (reason.length < 3) return jsonError("กรุณาระบุเหตุผลการปฏิเสธอย่างน้อย 3 ตัวอักษร", 400);
  const id = c.req.param("id");
  const user = c.get("user");
  try {
    const record = await c.env.DB.prepare("SELECT id, status, sale_id AS saleId FROM sales_returns WHERE id = ?")
      .bind(id).first<{ id: string; status: string; saleId: string }>();
    if (!record) return jsonError("ไม่พบคำขอคืนสินค้า", 404);
    if (record.status !== "submitted") return jsonError("ปฏิเสธได้เฉพาะคำขอที่รอตรวจสอบ", 409);
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE sales_returns SET status = 'rejected', rejected_by = ?, rejected_at = ?, rejection_reason = ? WHERE id = ? AND status = 'submitted'")
        .bind(user.id, new Date().toISOString(), reason, id),
      c.env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, after_json) VALUES (?, ?, 'sale_return.rejected', 'sales_return', ?, ?)")
        .bind(crypto.randomUUID(), user.id, id, JSON.stringify({ saleId: record.saleId, reason })),
    ]);
    return c.json({ success: true, status: "rejected" });
  } catch {
    return jsonError("ไม่สามารถปฏิเสธคำขอคืนสินค้าได้", 503);
  }
});

// Phase 1.7: Purchasing reports and supplier cost analysis (read-only, Owner only).
api.get("/api/purchasing/reports", requireAuth, requireOwner, async (c) => {
  // Report responses must always reflect the selected filters and latest database state.
  c.header("Cache-Control", "no-store, no-cache, must-revalidate");
  const daysText = c.req.query("days") ?? "30";
  const days = Number(daysText);
  if (![7, 30, 90, 365].includes(days)) return jsonError("ช่วงเวลารายงานไม่ถูกต้อง", 400);
  const rawSupplierId = c.req.query("supplierId") ?? "";
  const supplierId = rawSupplierId ? optionalId(rawSupplierId) : "";
  if (rawSupplierId && !supplierId) return jsonError("รหัสผู้จำหน่ายไม่ถูกต้อง", 400);
  const supplierFilter = supplierId || "";

  try {
    const poSummary = await c.env.DB.prepare(
      `SELECT COUNT(DISTINCT po.id) AS purchaseOrderCount,
              COALESCE(SUM((poi.ordered_qty - poi.cancelled_qty) * poi.unit_cost_satang), 0) AS orderedValueSatang,
              COUNT(DISTINCT CASE WHEN po.status IN ('ordered','partially_received') THEN po.id END) AS openPurchaseOrderCount
       FROM purchase_orders po
       LEFT JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
       WHERE datetime(po.created_at) >= datetime('now', '-' || ? || ' days') AND datetime(po.created_at) <= datetime('now')
         AND po.status NOT IN ('draft','cancelled')
         AND (? = '' OR po.supplier_id = ?)`
    ).bind(days, supplierFilter, supplierFilter).first<Record<string, number>>();

    const receiptSummary = await c.env.DB.prepare(
      `SELECT COUNT(DISTINCT gr.id) AS approvedReceiptCount,
              COALESCE(SUM(gri.received_qty), 0) AS receivedQuantity,
              COALESCE(SUM(gri.received_qty * gri.unit_cost_satang), 0) AS receivedValueSatang,
              COUNT(DISTINCT gr.supplier_id) AS supplierCount
       FROM goods_receipts gr
       JOIN goods_receipt_items gri ON gri.goods_receipt_id = gr.id
       WHERE gr.status = 'approved'
         AND datetime(COALESCE(gr.approved_at, gr.received_at)) >= datetime('now', '-' || ? || ' days') AND datetime(COALESCE(gr.approved_at, gr.received_at)) <= datetime('now')
         AND (? = '' OR gr.supplier_id = ?)`
    ).bind(days, supplierFilter, supplierFilter).first<Record<string, number>>();

    const leadSummary = await c.env.DB.prepare(
      `WITH first_receipt AS (
         SELECT purchase_order_id, MIN(COALESCE(approved_at, received_at)) AS firstApprovedAt
         FROM goods_receipts
         WHERE status = 'approved' AND purchase_order_id IS NOT NULL
         GROUP BY purchase_order_id
       )
       SELECT AVG(julianday(date(fr.firstApprovedAt)) - julianday(date(po.created_at))) AS averageLeadDays
       FROM purchase_orders po
       JOIN first_receipt fr ON fr.purchase_order_id = po.id
       WHERE datetime(po.created_at) >= datetime('now', '-' || ? || ' days') AND datetime(po.created_at) <= datetime('now')
         AND po.status NOT IN ('draft','cancelled')
         AND (? = '' OR po.supplier_id = ?)`
    ).bind(days, supplierFilter, supplierFilter).first<{ averageLeadDays: number | null }>();

    const supplierRows = await c.env.DB.prepare(
      `WITH po_per_order AS (
         SELECT po.id, po.supplier_id, po.created_at, po.status,
                COALESCE(SUM((poi.ordered_qty - poi.cancelled_qty) * poi.unit_cost_satang), 0) AS poValueSatang,
                COALESCE(SUM(poi.ordered_qty - poi.cancelled_qty), 0) AS orderedQuantity
         FROM purchase_orders po
         LEFT JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
         WHERE datetime(po.created_at) >= datetime('now', '-' || ? || ' days') AND datetime(po.created_at) <= datetime('now')
           AND po.status NOT IN ('draft','cancelled')
         GROUP BY po.id
       ), po_by_supplier AS (
         SELECT supplier_id, COUNT(*) AS purchaseOrderCount,
                SUM(poValueSatang) AS orderedValueSatang,
                SUM(orderedQuantity) AS orderedQuantity
         FROM po_per_order GROUP BY supplier_id
       ), receipt_by_supplier AS (
         SELECT gr.supplier_id, COUNT(DISTINCT gr.id) AS approvedReceiptCount,
                SUM(gri.received_qty) AS receivedQuantity,
                SUM(gri.received_qty * gri.unit_cost_satang) AS receivedValueSatang
         FROM goods_receipts gr
         JOIN goods_receipt_items gri ON gri.goods_receipt_id = gr.id
         WHERE gr.status = 'approved'
           AND datetime(COALESCE(gr.approved_at, gr.received_at)) >= datetime('now', '-' || ? || ' days') AND datetime(COALESCE(gr.approved_at, gr.received_at)) <= datetime('now')
         GROUP BY gr.supplier_id
       ), first_receipt AS (
         SELECT purchase_order_id, MIN(COALESCE(approved_at, received_at)) AS firstApprovedAt
         FROM goods_receipts
         WHERE status = 'approved' AND purchase_order_id IS NOT NULL
         GROUP BY purchase_order_id
       ), lead_by_supplier AS (
         SELECT po.supplier_id,
                AVG(julianday(date(fr.firstApprovedAt)) - julianday(date(po.created_at))) AS averageLeadDays
         FROM purchase_orders po
         JOIN first_receipt fr ON fr.purchase_order_id = po.id
         WHERE datetime(po.created_at) >= datetime('now', '-' || ? || ' days') AND datetime(po.created_at) <= datetime('now')
           AND po.status NOT IN ('draft','cancelled')
         GROUP BY po.supplier_id
       )
       SELECT s.id AS supplierId, s.supplier_code AS supplierCode, s.name AS supplierName,
              COALESCE(ps.purchaseOrderCount, 0) AS purchaseOrderCount,
              COALESCE(ps.orderedValueSatang, 0) AS orderedValueSatang,
              COALESCE(ps.orderedQuantity, 0) AS orderedQuantity,
              COALESCE(rs.approvedReceiptCount, 0) AS approvedReceiptCount,
              COALESCE(rs.receivedQuantity, 0) AS receivedQuantity,
              COALESCE(rs.receivedValueSatang, 0) AS receivedValueSatang,
              lbs.averageLeadDays
       FROM suppliers s
       LEFT JOIN po_by_supplier ps ON ps.supplier_id = s.id
       LEFT JOIN receipt_by_supplier rs ON rs.supplier_id = s.id
       LEFT JOIN lead_by_supplier lbs ON lbs.supplier_id = s.id
       WHERE (? = '' OR s.id = ?)
         AND (COALESCE(ps.purchaseOrderCount,0) > 0 OR COALESCE(rs.approvedReceiptCount,0) > 0)
       ORDER BY COALESCE(rs.receivedValueSatang,0) DESC, s.name COLLATE NOCASE`
    ).bind(days, days, days, supplierFilter, supplierFilter).all<Record<string, unknown>>();

    const priceRows = await c.env.DB.prepare(
      `SELECT p.id AS productId, p.product_code AS productCode, p.name AS productName,
              s.id AS supplierId, s.name AS supplierName,
              COUNT(DISTINCT gr.id) AS receiptCount,
              SUM(gri.received_qty) AS receivedQuantity,
              SUM(gri.received_qty * gri.unit_cost_satang) AS receivedValueSatang,
              CAST(ROUND(SUM(gri.received_qty * gri.unit_cost_satang) * 1.0 / NULLIF(SUM(gri.received_qty), 0)) AS INTEGER) AS weightedAverageUnitCostSatang,
              MIN(gri.unit_cost_satang) AS minimumUnitCostSatang,
              MAX(gri.unit_cost_satang) AS maximumUnitCostSatang,
              (SELECT latest.unit_cost_satang
               FROM goods_receipt_items latest
               JOIN goods_receipts latestGr ON latestGr.id = latest.goods_receipt_id
               WHERE latest.product_id = p.id AND latestGr.supplier_id = s.id AND latestGr.status = 'approved'
                 AND datetime(COALESCE(latestGr.approved_at, latestGr.received_at)) >= datetime('now', '-' || ? || ' days') AND datetime(COALESCE(latestGr.approved_at, latestGr.received_at)) <= datetime('now')
               ORDER BY COALESCE(latestGr.approved_at, latestGr.received_at) DESC, latestGr.received_at DESC, latest.id DESC
               LIMIT 1) AS latestUnitCostSatang
       FROM goods_receipt_items gri
       JOIN goods_receipts gr ON gr.id = gri.goods_receipt_id
       JOIN suppliers s ON s.id = gr.supplier_id
       JOIN products p ON p.id = gri.product_id
       WHERE gr.status = 'approved'
         AND datetime(COALESCE(gr.approved_at, gr.received_at)) >= datetime('now', '-' || ? || ' days') AND datetime(COALESCE(gr.approved_at, gr.received_at)) <= datetime('now')
         AND (? = '' OR gr.supplier_id = ?)
       GROUP BY p.id, p.product_code, p.name, s.id, s.name
       ORDER BY p.name COLLATE NOCASE, weightedAverageUnitCostSatang ASC, s.name COLLATE NOCASE`
    ).bind(days, days, supplierFilter, supplierFilter).all<Record<string, unknown>>();

    const poRows = await c.env.DB.prepare(
      `SELECT po.id, po.po_number AS poNumber, s.name AS supplierName,
              po.status, po.created_at AS createdAt, po.expected_date AS expectedDate,
              COALESCE((SELECT SUM(poi.ordered_qty) FROM purchase_order_items poi WHERE poi.purchase_order_id = po.id), 0) AS orderedQuantity,
              COALESCE((SELECT SUM(poi.cancelled_qty) FROM purchase_order_items poi WHERE poi.purchase_order_id = po.id), 0) AS cancelledQuantity,
              COALESCE((SELECT SUM(gri.received_qty) FROM goods_receipt_items gri
                        JOIN goods_receipts gr ON gr.id = gri.goods_receipt_id
                        WHERE gri.purchase_order_item_id IN (SELECT id FROM purchase_order_items WHERE purchase_order_id = po.id)
                          AND gr.status = 'approved'), 0) AS receivedQuantity,
              COALESCE((SELECT SUM((poi.ordered_qty - poi.cancelled_qty) * poi.unit_cost_satang)
                        FROM purchase_order_items poi WHERE poi.purchase_order_id = po.id), 0) AS orderedValueSatang
       FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id
       WHERE datetime(po.created_at) >= datetime('now', '-' || ? || ' days') AND datetime(po.created_at) <= datetime('now')
         AND po.status NOT IN ('draft','cancelled')
         AND (? = '' OR po.supplier_id = ?)
       ORDER BY po.created_at DESC LIMIT 100`
    ).bind(days, supplierFilter, supplierFilter).all<Record<string, unknown>>();

    const supplierOptions = await c.env.DB.prepare(
      `SELECT id AS supplierId, supplier_code AS supplierCode, name AS supplierName
       FROM suppliers WHERE is_active = 1 ORDER BY name COLLATE NOCASE`
    ).all<Record<string, unknown>>();

    return c.json({
      periodDays: days,
      generatedAt: new Date().toISOString(),
      summary: {
        purchaseOrderCount: Number(poSummary?.purchaseOrderCount ?? 0),
        orderedValueSatang: Number(poSummary?.orderedValueSatang ?? 0),
        openPurchaseOrderCount: Number(poSummary?.openPurchaseOrderCount ?? 0),
        approvedReceiptCount: Number(receiptSummary?.approvedReceiptCount ?? 0),
        receivedQuantity: Number(receiptSummary?.receivedQuantity ?? 0),
        receivedValueSatang: Number(receiptSummary?.receivedValueSatang ?? 0),
        supplierCount: Number(receiptSummary?.supplierCount ?? 0),
        averageLeadDays: leadSummary?.averageLeadDays == null ? null : Number(leadSummary.averageLeadDays),
      },
      suppliers: supplierRows.results ?? [],
      priceComparisons: priceRows.results ?? [],
      purchaseOrders: poRows.results ?? [],
      supplierOptions: supplierOptions.results ?? [],
    });
  } catch (error) {
    return jsonError("ไม่สามารถโหลดรายงานจัดซื้อได้ กรุณาตรวจสอบ Migration 0011 และโครงสร้างข้อมูล PO/GR", 503);
  }
});

// Phase 1.8: business dashboard analytics. Financial metrics are Owner-only.
// Phase 1.9: Expense and cash-flow management. Financial endpoints are Owner-only.
function validFinanceDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validPaymentMethod(value: unknown): value is "cash" | "bank_transfer" | "qr_manual" {
  return value === "cash" || value === "bank_transfer" || value === "qr_manual";
}

api.get("/api/finance/overview", requireAuth, requireOwner, async (c) => {
  c.header("Cache-Control", "no-store, no-cache, must-revalidate");
  const days = Number(c.req.query("days") ?? "30");
  if (![7, 30, 90, 365].includes(days)) return jsonError("ช่วงเวลารายงานการเงินไม่ถูกต้อง", 400);
  const offset = days - 1;
  try {
    const [salesIn, refundsOut, supplierOut, expensesOut, categories, expenseRows, supplierPaymentRows, dailyRows, expenseByCategory] = await Promise.all([
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(p.amount_satang),0) AS amountSatang, COUNT(*) AS transactionCount
         FROM payments p JOIN sales s ON s.id=p.sale_id
         WHERE s.status <> 'voided'
           AND date(p.created_at, '+7 hours') BETWEEN date('now', '+7 hours', '-' || ? || ' days') AND date('now', '+7 hours')`
      ).bind(offset).first<{ amountSatang: number; transactionCount: number }>(),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(refund_total_satang),0) AS amountSatang, COUNT(*) AS transactionCount
         FROM sales_returns
         WHERE status='approved' AND approved_at IS NOT NULL
           AND date(approved_at, '+7 hours') BETWEEN date('now', '+7 hours', '-' || ? || ' days') AND date('now', '+7 hours')`
      ).bind(offset).first<{ amountSatang: number; transactionCount: number }>(),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(amount_satang),0) AS amountSatang, COUNT(*) AS transactionCount
         FROM supplier_payments
         WHERE status='recorded' AND date(payment_date) BETWEEN date('now', '+7 hours', '-' || ? || ' days') AND date('now', '+7 hours')`
      ).bind(offset).first<{ amountSatang: number; transactionCount: number }>(),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(amount_satang),0) AS amountSatang, COUNT(*) AS transactionCount
         FROM expenses
         WHERE status='recorded' AND date(expense_date) BETWEEN date('now', '+7 hours', '-' || ? || ' days') AND date('now', '+7 hours')`
      ).bind(offset).first<{ amountSatang: number; transactionCount: number }>(),
      c.env.DB.prepare(
        "SELECT id, code, name FROM expense_categories WHERE is_active=1 ORDER BY name COLLATE NOCASE"
      ).all<Record<string, unknown>>(),
      c.env.DB.prepare(
        `SELECT e.id, e.expense_number AS expenseNumber, e.expense_date AS expenseDate,
                e.description, e.payee, e.amount_satang AS amountSatang,
                e.payment_method AS paymentMethod, e.reference_note AS referenceNote,
                e.status, e.created_at AS createdAt, c.id AS categoryId, c.name AS categoryName,
                u.display_name AS createdBy
         FROM expenses e JOIN expense_categories c ON c.id=e.category_id
         JOIN users u ON u.id=e.created_by
         WHERE date(e.expense_date) BETWEEN date('now', '+7 hours', '-' || ? || ' days') AND date('now', '+7 hours')
         ORDER BY e.expense_date DESC, e.created_at DESC LIMIT 100`
      ).bind(offset).all<Record<string, unknown>>(),
      c.env.DB.prepare(
        `SELECT sp.id, sp.payment_date AS paymentDate, sp.payment_method AS paymentMethod,
                sp.amount_satang AS amountSatang, sp.reference_note AS referenceNote,
                sp.status, sp.created_at AS createdAt, s.id AS supplierId,
                s.name AS supplierName, s.supplier_code AS supplierCode,
                COALESCE((SELECT SUM(a.allocated_satang) FROM supplier_payment_allocations a WHERE a.supplier_payment_id=sp.id),0) AS allocatedSatang,
                u.display_name AS recordedBy
         FROM supplier_payments sp JOIN suppliers s ON s.id=sp.supplier_id
         JOIN users u ON u.id=sp.recorded_by
         WHERE date(sp.payment_date) BETWEEN date('now', '+7 hours', '-' || ? || ' days') AND date('now', '+7 hours')
         ORDER BY sp.payment_date DESC, sp.created_at DESC LIMIT 100`
      ).bind(offset).all<Record<string, unknown>>(),
      c.env.DB.prepare(
        `WITH movements AS (
           SELECT date(p.created_at, '+7 hours') AS day, p.amount_satang AS inflowSatang, 0 AS outflowSatang, 'sale' AS movementType
           FROM payments p JOIN sales s ON s.id=p.sale_id WHERE s.status <> 'voided'
             AND date(p.created_at, '+7 hours') BETWEEN date('now', '+7 hours', '-' || ? || ' days') AND date('now', '+7 hours')
           UNION ALL
           SELECT date(r.approved_at, '+7 hours'), 0, r.refund_total_satang, 'refund'
           FROM sales_returns r WHERE r.status='approved' AND r.approved_at IS NOT NULL
             AND date(r.approved_at, '+7 hours') BETWEEN date('now', '+7 hours', '-' || ? || ' days') AND date('now', '+7 hours')
           UNION ALL
           SELECT date(sp.payment_date), 0, sp.amount_satang, 'supplier_payment'
           FROM supplier_payments sp WHERE sp.status='recorded'
             AND date(sp.payment_date) BETWEEN date('now', '+7 hours', '-' || ? || ' days') AND date('now', '+7 hours')
           UNION ALL
           SELECT date(e.expense_date), 0, e.amount_satang, 'expense'
           FROM expenses e WHERE e.status='recorded'
             AND date(e.expense_date) BETWEEN date('now', '+7 hours', '-' || ? || ' days') AND date('now', '+7 hours')
         )
         SELECT day AS date, COALESCE(SUM(inflowSatang),0) AS inflowSatang,
                COALESCE(SUM(outflowSatang),0) AS outflowSatang,
                COUNT(*) AS movementCount
         FROM movements GROUP BY day ORDER BY day`
      ).bind(offset, offset, offset, offset).all<Record<string, unknown>>(),
      c.env.DB.prepare(
        `SELECT c.id AS categoryId, c.name AS categoryName, COALESCE(SUM(e.amount_satang),0) AS amountSatang,
                COUNT(e.id) AS transactionCount
         FROM expense_categories c LEFT JOIN expenses e ON e.category_id=c.id AND e.status='recorded'
           AND date(e.expense_date) BETWEEN date('now', '+7 hours', '-' || ? || ' days') AND date('now', '+7 hours')
         WHERE c.is_active=1 GROUP BY c.id,c.name ORDER BY amountSatang DESC,c.name COLLATE NOCASE`
      ).bind(offset).all<Record<string, unknown>>(),
    ]);

    const salesInSatang = Number(salesIn?.amountSatang ?? 0);
    const refundOutSatang = Number(refundsOut?.amountSatang ?? 0);
    const supplierOutSatang = Number(supplierOut?.amountSatang ?? 0);
    const expenseOutSatang = Number(expensesOut?.amountSatang ?? 0);
    const cashInflowSatang = salesInSatang;
    const cashOutflowSatang = refundOutSatang + supplierOutSatang + expenseOutSatang;
    const dailyMap = new Map((dailyRows.results ?? []).map((row) => [String(row.date), row] as const));
    const bangkokToday = new Date(Date.now() + 7 * 60 * 60 * 1000);
    bangkokToday.setUTCHours(0, 0, 0, 0);
    const dailyCashFlow: Array<Record<string, number | string>> = [];
    for (let index = offset; index >= 0; index -= 1) {
      const date = new Date(bangkokToday.getTime() - index * 86_400_000).toISOString().slice(0, 10);
      const row = dailyMap.get(date);
      const inflow = Number(row?.inflowSatang ?? 0);
      const outflow = Number(row?.outflowSatang ?? 0);
      dailyCashFlow.push({ date, inflowSatang: inflow, outflowSatang: outflow, netSatang: inflow - outflow, movementCount: Number(row?.movementCount ?? 0) });
    }

    return c.json({
      periodDays: days,
      generatedAt: new Date().toISOString(),
      summary: {
        salesInflowSatang: salesInSatang,
        refundOutflowSatang: refundOutSatang,
        supplierPaymentOutflowSatang: supplierOutSatang,
        expenseOutflowSatang: expenseOutSatang,
        cashInflowSatang,
        cashOutflowSatang,
        netCashFlowSatang: cashInflowSatang - cashOutflowSatang,
        salesPaymentCount: Number(salesIn?.transactionCount ?? 0),
        refundCount: Number(refundsOut?.transactionCount ?? 0),
        supplierPaymentCount: Number(supplierOut?.transactionCount ?? 0),
        expenseCount: Number(expensesOut?.transactionCount ?? 0),
      },
      expenseCategories: categories.results ?? [],
      expenses: expenseRows.results ?? [],
      supplierPayments: supplierPaymentRows.results ?? [],
      expenseByCategory: expenseByCategory.results ?? [],
      dailyCashFlow,
    });
  } catch {
    return jsonError("ไม่สามารถโหลดข้อมูลค่าใช้จ่ายและกระแสเงินสดได้ กรุณาตรวจสอบ Migration 0013", 503);
  }
});

api.post("/api/expenses", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลที่ส่งมาไม่ถูกต้อง", 400);
  const categoryId = optionalId(body.categoryId);
  const expenseDate = body.expenseDate;
  const description = textField(body.description, 180);
  const payee = textField(body.payee, 120) || null;
  const amountSatang = body.amountSatang;
  const paymentMethod = body.paymentMethod;
  const referenceNote = textField(body.referenceNote, 160) || null;
  const clientRequestId = textField(body.clientRequestId, 80);
  if (!categoryId || typeof categoryId !== "string") return jsonError("กรุณาเลือกหมวดหมู่ค่าใช้จ่าย", 400);
  if (!validFinanceDate(expenseDate)) return jsonError("วันที่ค่าใช้จ่ายไม่ถูกต้อง", 400);
  if (expenseDate > bangkokDateString()) return jsonError("วันที่จ่ายค่าใช้จ่ายต้องไม่เป็นวันที่ในอนาคต", 400);
  if (description.length < 2) return jsonError("กรุณาระบุรายละเอียดค่าใช้จ่ายอย่างน้อย 2 ตัวอักษร", 400);
  if (!Number.isSafeInteger(amountSatang) || Number(amountSatang) <= 0 || Number(amountSatang) > 100_000_000_000) return jsonError("จำนวนเงินไม่ถูกต้อง", 400);
  if (!validPaymentMethod(paymentMethod)) return jsonError("ช่องทางชำระเงินไม่ถูกต้อง", 400);
  if (!/^[A-Za-z0-9-]{16,80}$/.test(clientRequestId)) return jsonError("รหัสคำขอไม่ถูกต้อง กรุณาลองใหม่", 400);
  try {
    if (await isBeforeAccountingCutover(c.env.DB, expenseDate)) {
      return jsonError("วันที่ค่าใช้จ่ายต้องไม่ก่อนวันเริ่มใช้ระบบบัญชีอัตโนมัติ หากต้องบันทึกรายการย้อนหลังให้ปรับยอดยกมาผ่านผู้ทำบัญชี", 400);
    }
    const existing = await c.env.DB.prepare("SELECT id, expense_number FROM expenses WHERE client_request_id=? LIMIT 1").bind(clientRequestId).first<{ id: string; expense_number: string }>();
    if (existing) return c.json({ success: true, duplicate: true, expense: { id: existing.id, expenseNumber: existing.expense_number } });
    const category = await c.env.DB.prepare("SELECT id, chart_account_id AS chartAccountId FROM expense_categories WHERE id=? AND is_active=1")
      .bind(categoryId).first<{ id: string; chartAccountId: string | null }>();
    if (!category) return jsonError("ไม่พบหมวดหมู่ค่าใช้จ่ายหรือหมวดหมู่ถูกปิดใช้งาน", 404);
    const id = crypto.randomUUID();
    const expenseNumber = `EXP-${expenseDate.replace(/-/g, "")}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    const user = c.get("user");
    const expenseStatements: D1PreparedStatement[] = [
      c.env.DB.prepare(
        `INSERT INTO expenses (id, expense_number, category_id, expense_date, description, payee, amount_satang,
          payment_method, reference_note, status, created_by, client_request_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'recorded', ?, ?)`
      ).bind(id, expenseNumber, categoryId, expenseDate, description, payee, amountSatang, paymentMethod, referenceNote, user.id, clientRequestId),
      c.env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, after_json) VALUES (?, ?, 'expense.created', 'expense', ?, ?)")
        .bind(crypto.randomUUID(), user.id, id, JSON.stringify({ expenseNumber, categoryId, expenseDate, description, payee, amountSatang, paymentMethod, referenceNote })),
    ];
    const expenseCashChart = await resolvePaymentChartAccount(c.env.DB, paymentMethod);
    expenseStatements.push(...await buildAutoJournalStatements(c.env.DB, {
      originType: "expense", originId: id, entryDate: expenseDate, memo: `บันทึกบัญชีค่าใช้จ่าย ${expenseNumber}: ${description}`,
      createdBy: user.id, lines: [
        { chartAccountId: category.chartAccountId ?? "coa-6101", description, debitSatang: Number(amountSatang), creditSatang: 0 },
        { chartAccountId: expenseCashChart, description: `จ่ายค่าใช้จ่าย ${expenseNumber}`, debitSatang: 0, creditSatang: Number(amountSatang) },
      ],
    }));
    await c.env.DB.batch(expenseStatements);
    return c.json({ success: true, expense: { id, expenseNumber } }, 201);
  } catch (error) {
    if (error instanceof Error && /UNIQUE/i.test(error.message)) {
      const existing = await c.env.DB.prepare("SELECT id, expense_number FROM expenses WHERE client_request_id=? LIMIT 1").bind(clientRequestId).first<{ id: string; expense_number: string }>();
      if (existing) return c.json({ success: true, duplicate: true, expense: { id: existing.id, expenseNumber: existing.expense_number } });
    }
    return jsonError("ไม่สามารถบันทึกค่าใช้จ่ายได้", 503);
  }
});

api.post("/api/expenses/:id/void", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const body = await readJson(c.req.raw);
  const reason = textField(body?.reason, 200);
  if (reason.length < 3) return jsonError("กรุณาระบุเหตุผลการยกเลิกรายการอย่างน้อย 3 ตัวอักษร", 400);
  const id = c.req.param("id");
  try {
    const old = await c.env.DB.prepare("SELECT id, expense_number, status, amount_satang FROM expenses WHERE id=?").bind(id).first<Record<string, unknown>>();
    if (!old) return jsonError("ไม่พบรายการค่าใช้จ่าย", 404);
    if (old.status !== "recorded") return jsonError("รายการนี้ถูกยกเลิกไปแล้ว", 409);
    const originalExpenseJournal = await c.env.DB.prepare(
      "SELECT id FROM journal_entries WHERE origin_type='expense' AND origin_id=? AND status='posted' LIMIT 1",
    ).bind(id).first<{ id: string }>();
    if (!originalExpenseJournal) return jsonError("รายการนี้อยู่ก่อนวันเริ่มบัญชีอัตโนมัติหรือไม่มีสมุดรายวันเดิม จึงยกเลิกผ่านระบบนี้ไม่ได้ กรุณาให้ผู้ทำบัญชีบันทึกรายการปรับปรุง", 409);
    const user = c.get("user");
    const now = new Date().toISOString();
    const voidStatements: D1PreparedStatement[] = [
      c.env.DB.prepare("UPDATE expenses SET status='voided', voided_by=?, voided_at=?, void_reason=? WHERE id=? AND status='recorded'")
        .bind(user.id, now, reason, id),
      c.env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, before_json, after_json) VALUES (?, ?, 'expense.voided', 'expense', ?, ?, ?)")
        .bind(crypto.randomUUID(), user.id, id, JSON.stringify(old), JSON.stringify({ status: "voided", reason })),
    ];
    voidStatements.push(...await buildReversalJournalStatements(c.env.DB, "expense", id, "expense_void", user.id, bangkokDateString(new Date(now)), `กลับรายการค่าใช้จ่าย ${String(old.expense_number ?? id)}`));
    await c.env.DB.batch(voidStatements);
    return c.json({ success: true, status: "voided" });
  } catch {
    return jsonError("ไม่สามารถยกเลิกรายการค่าใช้จ่ายได้", 503);
  }
});

api.post("/api/supplier-payments", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลที่ส่งมาไม่ถูกต้อง", 400);
  const supplierId = optionalId(body.supplierId);
  const purchaseOrderId = optionalId(body.purchaseOrderId);
  if (body.purchaseOrderId !== undefined && purchaseOrderId === undefined) return jsonError("รหัส PO ไม่ถูกต้อง", 400);
  const paymentDate = body.paymentDate;
  const paymentMethod = body.paymentMethod;
  const amountSatang = body.amountSatang;
  const referenceNote = textField(body.referenceNote, 160) || null;
  const clientRequestId = textField(body.clientRequestId, 80);
  if (!supplierId || typeof supplierId !== "string") return jsonError("กรุณาเลือก Supplier", 400);
  if (!validFinanceDate(paymentDate)) return jsonError("วันที่ชำระเงินไม่ถูกต้อง", 400);
  if (paymentDate > bangkokDateString()) return jsonError("วันที่ชำระ Supplier ต้องไม่เป็นวันที่ในอนาคต", 400);
  if (paymentMethod !== "cash" && paymentMethod !== "bank_transfer") return jsonError("ช่องทางชำระเงิน Supplier ไม่ถูกต้อง", 400);
  if (!Number.isSafeInteger(amountSatang) || Number(amountSatang) <= 0 || Number(amountSatang) > 100_000_000_000) return jsonError("จำนวนเงินไม่ถูกต้อง", 400);
  if (!/^[A-Za-z0-9-]{16,80}$/.test(clientRequestId)) return jsonError("รหัสคำขอไม่ถูกต้อง กรุณาลองใหม่", 400);
  try {
    if (await isBeforeAccountingCutover(c.env.DB, paymentDate)) {
      return jsonError("วันที่ชำระ Supplier ต้องไม่ก่อนวันเริ่มใช้ระบบบัญชีอัตโนมัติ หากต้องบันทึกรายการย้อนหลังให้ปรับยอดยกมาผ่านผู้ทำบัญชี", 400);
    }
    const existing = await c.env.DB.prepare("SELECT id FROM supplier_payments WHERE client_request_id=? LIMIT 1").bind(clientRequestId).first<{ id: string }>();
    if (existing) return c.json({ success: true, duplicate: true, paymentId: existing.id });
    const supplier = await c.env.DB.prepare("SELECT id FROM suppliers WHERE id=? AND is_active=1").bind(supplierId).first<{ id: string }>();
    if (!supplier) return jsonError("ไม่พบ Supplier หรือ Supplier ถูกปิดใช้งาน", 404);
    type SupplierPaymentPO = { id: string; supplier_id: string; status: string; total_satang: number };
    let po: SupplierPaymentPO | null = null;
    if (purchaseOrderId) {
      po = await c.env.DB.prepare("SELECT id, supplier_id, status, total_satang FROM purchase_orders WHERE id=?").bind(purchaseOrderId).first<SupplierPaymentPO>();
      if (!po || po.supplier_id !== supplierId || ["draft", "cancelled"].includes(po.status)) return jsonError("PO ไม่ถูกต้องหรือไม่ตรงกับ Supplier ที่เลือก", 400);
      const allocated = await c.env.DB.prepare(
        `SELECT COALESCE(SUM(a.allocated_satang),0) AS allocatedSatang
         FROM supplier_payment_allocations a JOIN supplier_payments sp ON sp.id=a.supplier_payment_id
         WHERE a.purchase_order_id=? AND sp.status='recorded'`
      ).bind(purchaseOrderId).first<{ allocatedSatang: number }>();
      const remaining = Math.max(0, Number(po.total_satang) - Number(allocated?.allocatedSatang ?? 0));
      if (Number(amountSatang) > remaining) return jsonError(`ยอดชำระเกินยอด PO คงเหลือ (${(remaining / 100).toFixed(2)} บาท)`, 409);
    }
    let receivedForPoSatang = 0;
    let previouslyAllocatedSatang = 0;
    if (purchaseOrderId) {
      const receiptBalance = await c.env.DB.prepare(
        `SELECT COALESCE(SUM(gri.received_qty*gri.unit_cost_satang),0) AS receivedSatang
         FROM goods_receipts gr JOIN goods_receipt_items gri ON gri.goods_receipt_id=gr.id
         WHERE gr.purchase_order_id=? AND gr.status='approved'`,
      ).bind(purchaseOrderId).first<{ receivedSatang: number }>();
      const allocationBalance = await c.env.DB.prepare(
        `SELECT COALESCE(SUM(spa.allocated_satang),0) AS allocatedSatang
         FROM supplier_payment_allocations spa JOIN supplier_payments sp ON sp.id=spa.supplier_payment_id
         WHERE spa.purchase_order_id=? AND sp.status='recorded'`,
      ).bind(purchaseOrderId).first<{ allocatedSatang: number }>();
      receivedForPoSatang = Number(receiptBalance?.receivedSatang ?? 0);
      previouslyAllocatedSatang = Number(allocationBalance?.allocatedSatang ?? 0);
    }
    const id = crypto.randomUUID();
    const user = c.get("user");
    const statements = [c.env.DB.prepare(
      `INSERT INTO supplier_payments (id, supplier_id, payment_date, payment_method, amount_satang, reference_note,
        recorded_by, status, client_request_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'recorded', ?)`
    ).bind(id, supplierId, paymentDate, paymentMethod, amountSatang, referenceNote, user.id, clientRequestId)];
    if (purchaseOrderId) statements.push(c.env.DB.prepare(
      "INSERT INTO supplier_payment_allocations (id, supplier_payment_id, purchase_order_id, allocated_satang) VALUES (?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), id, purchaseOrderId, amountSatang));
    statements.push(c.env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, after_json) VALUES (?, ?, 'supplier_payment.created', 'supplier_payment', ?, ?)")
      .bind(crypto.randomUUID(), user.id, id, JSON.stringify({ supplierId, purchaseOrderId: purchaseOrderId ?? null, paymentDate, paymentMethod, amountSatang, referenceNote })));
    const appliedToApSatang = Math.min(Number(amountSatang), Math.max(0, receivedForPoSatang - previouslyAllocatedSatang));
    const advanceSatang = Number(amountSatang) - appliedToApSatang;
    const supplierCashChart = await resolvePaymentChartAccount(c.env.DB, paymentMethod);
    const supplierPaymentLines: AutoJournalLine[] = [];
    if (appliedToApSatang > 0) supplierPaymentLines.push({ chartAccountId: "coa-2101", description: "ชำระเจ้าหนี้ Supplier ตาม PO", debitSatang: appliedToApSatang, creditSatang: 0 });
    if (advanceSatang > 0) supplierPaymentLines.push({ chartAccountId: "coa-1301", description: "เงินจ่ายล่วงหน้า Supplier", debitSatang: advanceSatang, creditSatang: 0 });
    supplierPaymentLines.push({ chartAccountId: supplierCashChart, description: "จ่ายเงินให้ Supplier", debitSatang: 0, creditSatang: Number(amountSatang) });
    statements.push(...await buildAutoJournalStatements(c.env.DB, {
      originType: "supplier_payment", originId: id, relatedEntityId: purchaseOrderId, entryDate: paymentDate,
      memo: `บันทึกบัญชีอัตโนมัติจากการชำระ Supplier ${id.slice(0, 8)}`, createdBy: user.id, lines: supplierPaymentLines,
    }));
    await c.env.DB.batch(statements);
    return c.json({ success: true, paymentId: id }, 201);
  } catch (error) {
    if (error instanceof Error && /UNIQUE/i.test(error.message)) {
      const existing = await c.env.DB.prepare("SELECT id FROM supplier_payments WHERE client_request_id=? LIMIT 1").bind(clientRequestId).first<{ id: string }>();
      if (existing) return c.json({ success: true, duplicate: true, paymentId: existing.id });
    }
    return jsonError("ไม่สามารถบันทึกการชำระเงิน Supplier ได้", 503);
  }
});

api.post("/api/supplier-payments/:id/void", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const body = await readJson(c.req.raw);
  const reason = textField(body?.reason, 200);
  if (reason.length < 3) return jsonError("กรุณาระบุเหตุผลการยกเลิกรายการอย่างน้อย 3 ตัวอักษร", 400);
  const id = c.req.param("id");
  try {
    const old = await c.env.DB.prepare("SELECT id, supplier_id, amount_satang, status FROM supplier_payments WHERE id=?").bind(id).first<Record<string, unknown>>();
    if (!old) return jsonError("ไม่พบรายการชำระเงิน Supplier", 404);
    if (old.status !== "recorded") return jsonError("รายการนี้ถูกยกเลิกไปแล้ว", 409);
    const user = c.get("user");
    const now = new Date().toISOString();
    const sourceJournal = await c.env.DB.prepare(
      "SELECT id, related_entity_id AS relatedEntityId FROM journal_entries WHERE origin_type='supplier_payment' AND origin_id=? AND status='posted' LIMIT 1",
    ).bind(id).first<{ id: string; relatedEntityId: string | null }>();
    if (!sourceJournal) return jsonError("รายการชำระเงินนี้อยู่ก่อนวันเริ่มบัญชีอัตโนมัติหรือไม่มีสมุดรายวันเดิม จึงยกเลิกผ่านระบบนี้ไม่ได้ กรุณาให้ผู้ทำบัญชีบันทึกรายการปรับปรุง", 409);
    if (sourceJournal.relatedEntityId) {
      const advanceAmount = await c.env.DB.prepare(
        "SELECT COALESCE(SUM(debit_satang),0) AS amount FROM journal_lines WHERE journal_entry_id=? AND chart_account_id='coa-1301'",
      ).bind(sourceJournal.id).first<{ amount: number }>();
      const appliedLater = await c.env.DB.prepare(
        `SELECT COALESCE(SUM(jl.credit_satang),0) AS amount FROM journal_entries je JOIN journal_lines jl ON jl.journal_entry_id=je.id
         WHERE je.origin_type='goods_receipt' AND je.related_entity_id=? AND je.status='posted' AND jl.chart_account_id='coa-1301'`,
      ).bind(sourceJournal.relatedEntityId).first<{ amount: number }>();
      if (Number(advanceAmount?.amount ?? 0) > 0 && Number(appliedLater?.amount ?? 0) > 0) {
        return jsonError("ยกเลิกรายการไม่ได้ เพราะเงินจ่ายล่วงหน้าถูกนำไปตัดเจ้าหนี้แล้ว กรุณาตรวจสอบรายการบัญชีที่เกี่ยวข้องก่อน", 409);
      }
    }
    const voidStatements: D1PreparedStatement[] = [
      c.env.DB.prepare("UPDATE supplier_payments SET status='voided', voided_by=?, voided_at=?, void_reason=? WHERE id=? AND status='recorded'")
        .bind(user.id, now, reason, id),
      c.env.DB.prepare("INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, before_json, after_json) VALUES (?, ?, 'supplier_payment.voided', 'supplier_payment', ?, ?, ?)")
        .bind(crypto.randomUUID(), user.id, id, JSON.stringify(old), JSON.stringify({ status: "voided", reason })),
    ];
    voidStatements.push(...await buildReversalJournalStatements(c.env.DB, "supplier_payment", id, "supplier_payment_void", user.id, bangkokDateString(new Date(now)), `กลับรายการชำระเงิน Supplier ${id.slice(0, 8)}`));
    await c.env.DB.batch(voidStatements);
    return c.json({ success: true, status: "voided" });
  } catch {
    return jsonError("ไม่สามารถยกเลิกรายการชำระเงิน Supplier ได้", 503);
  }
});


// Phase 2.1: automatic source journals and General Ledger helpers.
// Automated journal lines use chart accounts but intentionally leave financial_account_id NULL.
// Phase 2.0 cash/bank balance queries already include the source transactions; this avoids double counting.
type AutoJournalLine = { chartAccountId: string; description: string; debitSatang: number; creditSatang: number };
type AutoJournalInput = {
  originType: string; originId: string; relatedEntityId?: string | null; entryDate: string; memo: string;
  createdBy: string; lines: AutoJournalLine[]; reversesEntryId?: string | null;
};

function bangkokDateString(value = new Date()): string {
  return new Date(value.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

async function shouldAutoPost(db: D1Database, entryDate: string): Promise<boolean> {
  const setting = await db.prepare("SELECT cutover_date AS cutoverDate, enabled FROM accounting_automation_settings WHERE id='default'")
    .first<{ cutoverDate: string; enabled: number }>();
  if (!setting) throw new Error("AUTO_ACCOUNTING_NOT_CONFIGURED: apply Migration 0015 before recording financial transactions");
  return Number(setting.enabled) === 1 && entryDate >= setting.cutoverDate;
}

async function isBeforeAccountingCutover(db: D1Database, entryDate: string): Promise<boolean> {
  const setting = await db.prepare("SELECT cutover_date AS cutoverDate, enabled FROM accounting_automation_settings WHERE id='default'")
    .first<{ cutoverDate: string; enabled: number }>();
  if (!setting) throw new Error("AUTO_ACCOUNTING_NOT_CONFIGURED: apply Migration 0015 before recording financial transactions");
  return Number(setting.enabled) === 1 && entryDate < setting.cutoverDate;
}

async function resolvePaymentChartAccount(db: D1Database, paymentMethod: string): Promise<string> {
  const mapped = await db.prepare(
    `SELECT fa.chart_account_id AS chartAccountId
     FROM financial_account_payment_methods m JOIN financial_accounts fa ON fa.id=m.financial_account_id
     WHERE m.payment_method=? AND fa.is_active=1 LIMIT 1`,
  ).bind(paymentMethod).first<{ chartAccountId: string }>();
  if (mapped?.chartAccountId) return mapped.chartAccountId;
  if (paymentMethod === "cash") return "coa-1101";
  if (paymentMethod === "bank_transfer") return "coa-1102";
  return "coa-1103";
}

async function buildAutoJournalStatements(db: D1Database, input: AutoJournalInput): Promise<D1PreparedStatement[]> {
  if (!(await shouldAutoPost(db, input.entryDate))) return [];
  const existing = await db.prepare("SELECT id FROM journal_entries WHERE origin_type=? AND origin_id=? LIMIT 1")
    .bind(input.originType, input.originId).first<{ id: string }>();
  if (existing) return [];
  const lines = input.lines.filter((line) => line.debitSatang > 0 || line.creditSatang > 0);
  if (lines.length < 2 || lines.some((line) => !Number.isSafeInteger(line.debitSatang) || !Number.isSafeInteger(line.creditSatang) || line.debitSatang < 0 || line.creditSatang < 0 || (line.debitSatang > 0 && line.creditSatang > 0))) {
    throw new Error("AUTO_JOURNAL_INVALID_LINES");
  }
  const debitTotal = lines.reduce((sum, line) => sum + line.debitSatang, 0);
  const creditTotal = lines.reduce((sum, line) => sum + line.creditSatang, 0);
  if (debitTotal <= 0 || debitTotal !== creditTotal || !Number.isSafeInteger(debitTotal)) throw new Error("AUTO_JOURNAL_NOT_BALANCED");

  const journalId = crypto.randomUUID();
  const entryNumber = `JE-AUTO-${input.entryDate.replace(/-/g, "")}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
  const sourceType = input.reversesEntryId ? "reversal" : "manual_adjustment";
  const sourceId = input.reversesEntryId ?? null;
  const statements: D1PreparedStatement[] = [db.prepare(
    `INSERT INTO journal_entries
      (id, entry_number, entry_date, memo, source_type, source_id, status, reverses_entry_id, created_by, origin_type, origin_id, related_entity_id)
     VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)`,
  ).bind(journalId, entryNumber, input.entryDate, input.memo, sourceType, sourceId, input.reversesEntryId ?? null,
    input.createdBy, input.originType, input.originId, input.relatedEntityId ?? null)];
  lines.forEach((line, index) => {
    statements.push(db.prepare(
      `INSERT INTO journal_lines (id, journal_entry_id, line_number, chart_account_id, financial_account_id, description, debit_satang, credit_satang)
       VALUES (?, ?, ?, ?, NULL, ?, ?, ?)`,
    ).bind(crypto.randomUUID(), journalId, index + 1, line.chartAccountId, line.description, line.debitSatang, line.creditSatang));
  });
  statements.push(db.prepare("UPDATE journal_entries SET status='posted', posted_at=? WHERE id=? AND status='draft'")
    .bind(new Date().toISOString(), journalId));
  return statements;
}

async function buildReversalJournalStatements(
  db: D1Database, originType: string, originId: string, reversalOriginType: string,
  createdBy: string, entryDate: string, memo: string,
): Promise<D1PreparedStatement[]> {
  const original = await db.prepare(
    "SELECT id, related_entity_id AS relatedEntityId FROM journal_entries WHERE origin_type=? AND origin_id=? AND status='posted' LIMIT 1",
  ).bind(originType, originId).first<{ id: string; relatedEntityId: string | null }>();
  if (!original) return []; // Legacy events before the accounting cutover have no automated journal to reverse.
  return buildAutoJournalStatements(db, {
    originType: reversalOriginType, originId, relatedEntityId: original.relatedEntityId, entryDate, memo, createdBy,
    reversesEntryId: original.id,
    lines: (await db.prepare(
      "SELECT chart_account_id AS chartAccountId, description, debit_satang AS debitSatang, credit_satang AS creditSatang FROM journal_lines WHERE journal_entry_id=? ORDER BY line_number",
    ).bind(original.id).all<{ chartAccountId: string; description: string | null; debitSatang: number; creditSatang: number }>()).results?.map((line) => ({
      chartAccountId: line.chartAccountId, description: `กลับรายการ: ${line.description ?? memo}`,
      debitSatang: Number(line.creditSatang), creditSatang: Number(line.debitSatang),
    })) ?? [],
  });
}

// Phase 2.0: financial accounts, opening balances, transfers, reconciliations and accounting reports.
// Financial account balances continue to read source transactions plus opening/transfer journals.
const ACCOUNTING_PAYMENT_METHODS = new Set(["cash", "bank_transfer", "qr_manual"]);

function validDateRange(fromDate: unknown, toDate: unknown): fromDate is string {
  return validFinanceDate(fromDate) && validFinanceDate(toDate) && fromDate <= toDate &&
    Math.floor((Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86_400_000) <= 366;
}

api.get("/api/accounting/overview", requireAuth, requireOwner, async (c) => {
  c.header("Cache-Control", "no-store, no-cache, must-revalidate");
  const bangkokToday = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const defaultFrom = new Date(Date.parse(`${bangkokToday}T00:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
  const fromDate = c.req.query("fromDate") ?? defaultFrom;
  const toDate = c.req.query("toDate") ?? bangkokToday;
  if (!validDateRange(fromDate, toDate)) return jsonError("ช่วงวันที่รายงานไม่ถูกต้อง (เลือกได้ไม่เกิน 367 วัน)", 400);
  const accountingToday = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  if (toDate > accountingToday) return jsonError("วันที่สิ้นสุดรายงานต้องไม่เป็นวันที่ในอนาคต", 400);

  try {
    const [chart, accounts, journals, reconciliations, supplierPayables, salesRow, returnsRow, cogsRow, returnCostRow, expensesRow] = await Promise.all([
      c.env.DB.prepare(
        `SELECT id, account_code AS accountCode, account_name AS accountName, account_type AS accountType,
                normal_balance AS normalBalance, parent_id AS parentId, allow_posting AS allowPosting
         FROM chart_of_accounts WHERE is_active=1 ORDER BY account_code`
      ).all<Record<string, unknown>>(),
      c.env.DB.prepare(
        `SELECT fa.id, fa.account_name AS accountName, fa.account_type AS accountType,
                fa.chart_account_id AS chartAccountId, ca.account_code AS accountCode,
                fa.opening_balance_date AS openingBalanceDate, fa.bank_name AS bankName,
                fa.account_number_masked AS accountNumberMasked, fa.note, fa.is_active AS isActive,
                COALESCE((SELECT SUM(jl.debit_satang-jl.credit_satang)
                          FROM journal_lines jl JOIN journal_entries je ON je.id=jl.journal_entry_id
                          WHERE jl.financial_account_id=fa.id AND je.status='posted'
                            AND je.entry_date<=date('now','+7 hours')),0)
                + COALESCE((SELECT SUM(p.amount_satang)
                            FROM payments p JOIN sales s ON s.id=p.sale_id
                            JOIN financial_account_payment_methods m ON m.payment_method=p.payment_method
                            WHERE m.financial_account_id=fa.id AND s.status<>'voided'
                              AND date(p.created_at,'+7 hours')>=fa.opening_balance_date
                              AND date(p.created_at,'+7 hours')<=date('now','+7 hours')),0)
                - COALESCE((SELECT SUM(r.refund_total_satang)
                            FROM sales_returns r JOIN financial_account_payment_methods m ON m.payment_method=r.refund_method
                            WHERE m.financial_account_id=fa.id AND r.status='approved' AND r.approved_at IS NOT NULL
                              AND date(r.approved_at,'+7 hours')>=fa.opening_balance_date
                              AND date(r.approved_at,'+7 hours')<=date('now','+7 hours')),0)
                - COALESCE((SELECT SUM(sp.amount_satang)
                            FROM supplier_payments sp JOIN financial_account_payment_methods m ON m.payment_method=sp.payment_method
                            WHERE m.financial_account_id=fa.id AND sp.status='recorded'
                              AND date(sp.payment_date)>=fa.opening_balance_date
                              AND date(sp.payment_date)<=date('now','+7 hours')),0)
                - COALESCE((SELECT SUM(e.amount_satang)
                            FROM expenses e JOIN financial_account_payment_methods m ON m.payment_method=e.payment_method
                            WHERE m.financial_account_id=fa.id AND e.status='recorded'
                              AND date(e.expense_date)>=fa.opening_balance_date
                              AND date(e.expense_date)<=date('now','+7 hours')),0) AS balanceSatang,
                (SELECT GROUP_CONCAT(payment_method, ',') FROM financial_account_payment_methods WHERE financial_account_id=fa.id) AS mappedMethods
         FROM financial_accounts fa JOIN chart_of_accounts ca ON ca.id=fa.chart_account_id
         ORDER BY fa.is_active DESC, fa.account_type, fa.account_name COLLATE NOCASE`
      ).all<Record<string, unknown>>(),
      c.env.DB.prepare(
        `SELECT je.id, je.entry_number AS entryNumber, je.entry_date AS entryDate, je.memo,
                je.source_type AS sourceType, je.origin_type AS originType, je.origin_id AS originId,
                je.related_entity_id AS relatedEntityId, je.reverses_entry_id AS reversesEntryId, je.status, je.created_at AS createdAt,
                u.display_name AS createdBy,
                COALESCE((SELECT SUM(jl.debit_satang) FROM journal_lines jl WHERE jl.journal_entry_id=je.id),0) AS totalDebitSatang,
                COALESCE((SELECT SUM(jl.credit_satang) FROM journal_lines jl WHERE jl.journal_entry_id=je.id),0) AS totalCreditSatang
         FROM journal_entries je JOIN users u ON u.id=je.created_by
         ORDER BY je.entry_date DESC, je.created_at DESC LIMIT 50`
      ).all<Record<string, unknown>>(),
      c.env.DB.prepare(
        `SELECT r.id, r.statement_date AS statementDate, r.statement_balance_satang AS statementBalanceSatang,
                r.book_balance_satang AS bookBalanceSatang, r.difference_satang AS differenceSatang,
                r.status, r.note, r.created_at AS createdAt, fa.account_name AS accountName,
                u.display_name AS createdBy
         FROM account_reconciliations r JOIN financial_accounts fa ON fa.id=r.financial_account_id
         JOIN users u ON u.id=r.created_by
         ORDER BY r.statement_date DESC, r.created_at DESC LIMIT 50`
      ).all<Record<string, unknown>>(),
      c.env.DB.prepare(
        `WITH received_by_po AS (
           SELECT po.id AS poId, po.supplier_id AS supplierId,
                  COALESCE(SUM(gri.received_qty*gri.unit_cost_satang),0) AS receivedSatang
           FROM purchase_orders po
           LEFT JOIN goods_receipts gr ON gr.purchase_order_id=po.id AND gr.status='approved'
           LEFT JOIN goods_receipt_items gri ON gri.goods_receipt_id=gr.id
           GROUP BY po.id, po.supplier_id
         ), allocated_by_po AS (
           SELECT spa.purchase_order_id AS poId,
                  COALESCE(SUM(spa.allocated_satang),0) AS paidSatang
           FROM supplier_payment_allocations spa
           JOIN supplier_payments sp ON sp.id=spa.supplier_payment_id
           WHERE sp.status='recorded'
           GROUP BY spa.purchase_order_id
         ), po_balances AS (
           SELECT r.supplierId, r.poId, r.receivedSatang,
                  COALESCE(a.paidSatang,0) AS allocatedPaidSatang,
                  MAX(r.receivedSatang-COALESCE(a.paidSatang,0),0) AS payableSatang,
                  MAX(COALESCE(a.paidSatang,0)-r.receivedSatang,0) AS advanceSatang
           FROM received_by_po r
           LEFT JOIN allocated_by_po a ON a.poId=r.poId
         ), unlinked_receipts AS (
           SELECT gr.supplier_id AS supplierId, COALESCE(SUM(gri.received_qty*gri.unit_cost_satang),0) AS receivedSatang
           FROM goods_receipts gr JOIN goods_receipt_items gri ON gri.goods_receipt_id=gr.id
           WHERE gr.status='approved' AND gr.purchase_order_id IS NULL
           GROUP BY gr.supplier_id
         ), unallocated_payments AS (
           SELECT sp.supplier_id AS supplierId, COALESCE(SUM(sp.amount_satang),0) AS advanceSatang
           FROM supplier_payments sp
           WHERE sp.status='recorded'
             AND NOT EXISTS (SELECT 1 FROM supplier_payment_allocations spa WHERE spa.supplier_payment_id=sp.id)
           GROUP BY sp.supplier_id
         ), supplier_rows AS (
           SELECT supplierId, receivedSatang, allocatedPaidSatang, payableSatang, advanceSatang FROM (
             SELECT supplierId, receivedSatang, allocatedPaidSatang, payableSatang, advanceSatang FROM po_balances
             UNION ALL
             SELECT supplierId, receivedSatang, 0, receivedSatang, 0 FROM unlinked_receipts
             UNION ALL
             SELECT supplierId, 0, 0, 0, advanceSatang FROM unallocated_payments
           )
         ), supplier_totals AS (
           SELECT supplierId, SUM(receivedSatang) AS receivedSatang,
                  SUM(allocatedPaidSatang) AS allocatedPaidSatang,
                  SUM(payableSatang) AS payableSatang,
                  SUM(advanceSatang) AS advanceSatang
           FROM supplier_rows GROUP BY supplierId
         )
         SELECT s.id AS supplierId, s.supplier_code AS supplierCode, s.name AS supplierName,
                t.receivedSatang, t.allocatedPaidSatang, t.payableSatang, t.advanceSatang
         FROM supplier_totals t
         JOIN suppliers s ON s.id=t.supplierId
         WHERE t.receivedSatang>0 OR t.allocatedPaidSatang>0 OR t.advanceSatang>0
         ORDER BY t.payableSatang DESC,s.name COLLATE NOCASE`
      ).all<Record<string, unknown>>(),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(total_satang-vat_satang),0) AS salesExVatSatang,
                COUNT(*) AS saleCount
         FROM sales WHERE status<>'voided' AND date(created_at,'+7 hours') BETWEEN ? AND ?`
      ).bind(fromDate, toDate).first<{ salesExVatSatang: number; saleCount: number }>(),
      c.env.DB.prepare(
        `WITH return_items_ordered AS (
           SELECT r.id AS returnId, date(r.approved_at,'+7 hours') AS approvedDate,
                  ri.refund_amount_satang AS refundGrossSatang,
                  si.vat_satang AS originalVatSatang, si.quantity AS soldQuantity, ri.quantity AS returnedQuantity,
                  SUM(ri.quantity) OVER (
                    PARTITION BY ri.sale_item_id
                    ORDER BY r.approved_at, r.created_at, r.id, ri.rowid
                    ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
                  ) AS cumulativeReturnedQuantity
           FROM sales_returns r
           JOIN sales_return_items ri ON ri.return_id=r.id
           JOIN sale_items si ON si.id=ri.sale_item_id
           WHERE r.status='approved' AND r.approved_at IS NOT NULL
         ), return_rows AS (
           SELECT returnId, approvedDate, refundGrossSatang,
                  CAST(ROUND(originalVatSatang*cumulativeReturnedQuantity*1.0/NULLIF(soldQuantity,0)) AS INTEGER)
                  - CAST(ROUND(originalVatSatang*(cumulativeReturnedQuantity-returnedQuantity)*1.0/NULLIF(soldQuantity,0)) AS INTEGER) AS refundVatSatang
           FROM return_items_ordered
         )
         SELECT COALESCE(SUM(refundGrossSatang),0) AS refundGrossSatang,
                COALESCE(SUM(refundVatSatang),0) AS refundVatSatang,
                COUNT(DISTINCT returnId) AS returnCount
         FROM return_rows WHERE approvedDate BETWEEN ? AND ?`
      ).bind(fromDate, toDate).first<{ refundGrossSatang: number; refundVatSatang: number; returnCount: number }>(),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(si.quantity*COALESCE(si.unit_cost_microsatang,si.unit_cost_satang*10000)),0) AS soldCostMicrosatang
         FROM sale_items si JOIN sales s ON s.id=si.sale_id
         WHERE s.status<>'voided' AND date(s.created_at,'+7 hours') BETWEEN ? AND ?`
      ).bind(fromDate, toDate).first<{ soldCostMicrosatang: number }>(),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(CASE WHEN ri.condition_status='resellable'
                  THEN ri.quantity*COALESCE(si.unit_cost_microsatang,si.unit_cost_satang*10000) ELSE 0 END),0) AS restockedCostMicrosatang
         FROM sales_returns r JOIN sales_return_items ri ON ri.return_id=r.id
         JOIN sale_items si ON si.id=ri.sale_item_id
         WHERE r.status='approved' AND r.approved_at IS NOT NULL
           AND date(r.approved_at,'+7 hours') BETWEEN ? AND ?`
      ).bind(fromDate, toDate).first<{ restockedCostMicrosatang: number }>(),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(amount_satang),0) AS expenseSatang, COUNT(*) AS expenseCount
         FROM expenses WHERE status='recorded' AND date(expense_date) BETWEEN ? AND ?`
      ).bind(fromDate, toDate).first<{ expenseSatang: number; expenseCount: number }>(),
    ]);

    const grossRevenue = Number(salesRow?.salesExVatSatang ?? 0);
    const refundExVat = Number(returnsRow?.refundGrossSatang ?? 0) - Number(returnsRow?.refundVatSatang ?? 0);
    const netRevenue = grossRevenue - refundExVat;
    const cogs = Math.round((Number(cogsRow?.soldCostMicrosatang ?? 0) - Number(returnCostRow?.restockedCostMicrosatang ?? 0)) / 10000);
    const grossProfit = netRevenue - cogs;
    const operatingExpense = Number(expensesRow?.expenseSatang ?? 0);
    const payableTotal = (supplierPayables.results ?? []).reduce((sum, row) => sum + Number(row.payableSatang ?? 0), 0);
    const accountRows = (accounts.results ?? []).map((row) => ({
      ...row,
      mappedMethods: String(row.mappedMethods ?? "").split(",").filter(Boolean),
      balanceSatang: Number(row.balanceSatang ?? 0),
      isActive: Number(row.isActive ?? 0),
    }));

    return c.json({
      generatedAt: new Date().toISOString(), fromDate, toDate,
      chartOfAccounts: chart.results ?? [],
      accounts: accountRows,
      journalEntries: journals.results ?? [],
      reconciliations: reconciliations.results ?? [],
      supplierPayables: supplierPayables.results ?? [],
      summary: {
        grossRevenueSatang: grossRevenue,
        refundExVatSatang: refundExVat,
        netRevenueExVatSatang: netRevenue,
        cogsSatang: cogs,
        grossProfitSatang: grossProfit,
        operatingExpenseSatang: operatingExpense,
        netProfitSatang: grossProfit - operatingExpense,
        saleCount: Number(salesRow?.saleCount ?? 0),
        returnCount: Number(returnsRow?.returnCount ?? 0),
        expenseCount: Number(expensesRow?.expenseCount ?? 0),
        accountsPayableSatang: payableTotal,
        accountsReceivableSatang: 0,
      },
    });
  } catch (error) {
    return jsonError("ไม่สามารถโหลดข้อมูลบัญชีได้ กรุณาตรวจสอบ Migration 0014–0015 และข้อมูลการเงิน", 503);
  }
});

api.get("/api/accounting/general-ledger", requireAuth, requireOwner, async (c) => {
  c.header("Cache-Control", "no-store, no-cache, must-revalidate");
  const accountCode = textField(c.req.query("accountCode"), 12);
  const today = bangkokDateString();
  const defaultFrom = new Date(Date.parse(`${today}T00:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
  const fromDate = c.req.query("fromDate") ?? defaultFrom;
  const toDate = c.req.query("toDate") ?? today;
  if (!/^\d{4}$/.test(accountCode)) return jsonError("กรุณาเลือกรหัสบัญชีที่ต้องการดู", 400);
  if (!validDateRange(fromDate, toDate) || toDate > today) return jsonError("ช่วงวันที่บัญชีแยกประเภทไม่ถูกต้อง", 400);
  try {
    const account = await c.env.DB.prepare(
      `SELECT id, account_code AS accountCode, account_name AS accountName, account_type AS accountType, normal_balance AS normalBalance
       FROM chart_of_accounts WHERE account_code=? AND is_active=1 AND allow_posting=1 LIMIT 1`,
    ).bind(accountCode).first<{ id: string; accountCode: string; accountName: string; accountType: string; normalBalance: "debit" | "credit" }>();
    if (!account) return jsonError("ไม่พบบัญชีที่เลือกหรือบัญชีไม่อนุญาตให้ลงรายการ", 404);
    const opening = await c.env.DB.prepare(
      `SELECT COALESCE(SUM(jl.debit_satang),0) AS debitSatang, COALESCE(SUM(jl.credit_satang),0) AS creditSatang
       FROM journal_lines jl JOIN journal_entries je ON je.id=jl.journal_entry_id
       WHERE jl.chart_account_id=? AND je.status='posted' AND je.entry_date<?`,
    ).bind(account.id, fromDate).first<{ debitSatang: number; creditSatang: number }>();
    const rows = await c.env.DB.prepare(
      `SELECT je.id AS journalEntryId, je.entry_number AS entryNumber, je.entry_date AS entryDate, je.memo,
              je.origin_type AS originType, je.origin_id AS originId, je.reverses_entry_id AS reversesEntryId,
              jl.line_number AS lineNumber, jl.description, jl.debit_satang AS debitSatang, jl.credit_satang AS creditSatang
       FROM journal_lines jl JOIN journal_entries je ON je.id=jl.journal_entry_id
       WHERE jl.chart_account_id=? AND je.status='posted' AND je.entry_date BETWEEN ? AND ?
       ORDER BY je.entry_date, je.created_at, je.entry_number, jl.line_number`,
    ).bind(account.id, fromDate, toDate).all<Record<string, unknown>>();
    const openingBalanceSatang = account.normalBalance === "debit"
      ? Number(opening?.debitSatang ?? 0) - Number(opening?.creditSatang ?? 0)
      : Number(opening?.creditSatang ?? 0) - Number(opening?.debitSatang ?? 0);
    let runningBalance = openingBalanceSatang;
    let totalDebitSatang = 0;
    let totalCreditSatang = 0;
    const ledgerRows = (rows.results ?? []).map((row) => {
      const debit = Number(row.debitSatang ?? 0);
      const credit = Number(row.creditSatang ?? 0);
      totalDebitSatang += debit;
      totalCreditSatang += credit;
      runningBalance += account.normalBalance === "debit" ? debit - credit : credit - debit;
      return { ...row, runningBalanceSatang: runningBalance };
    });
    return c.json({
      account, fromDate, toDate, openingBalanceSatang, totalDebitSatang, totalCreditSatang,
      closingBalanceSatang: runningBalance, rows: ledgerRows, generatedAt: new Date().toISOString(),
    });
  } catch {
    return jsonError("ไม่สามารถโหลดบัญชีแยกประเภทได้", 503);
  }
});

api.post("/api/accounting/accounts", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลบัญชีไม่ถูกต้อง", 400);
  const accountName = textField(body.accountName, 100);
  const accountType = body.accountType;
  const openingBalanceSatang = body.openingBalanceSatang;
  const openingBalanceDate = body.openingBalanceDate;
  const bankName = textField(body.bankName, 100) || null;
  const accountNumberMasked = textField(body.accountNumberMasked, 32) || null;
  const note = textField(body.note, 180) || null;
  const paymentMethods = Array.isArray(body.paymentMethods) ? body.paymentMethods : [];
  if (accountName.length < 2) return jsonError("กรุณาระบุชื่อบัญชีอย่างน้อย 2 ตัวอักษร", 400);
  if (accountType !== "cash" && accountType !== "bank" && accountType !== "e_wallet") return jsonError("ประเภทบัญชีไม่ถูกต้อง", 400);
  if (!validFinanceDate(openingBalanceDate)) return jsonError("วันที่ยอดยกมาไม่ถูกต้อง", 400);
  if (openingBalanceDate > bangkokDateString()) return jsonError("วันที่ยอดยกมาต้องไม่เป็นวันที่ในอนาคต", 400);
  if (!Number.isSafeInteger(openingBalanceSatang) || Number(openingBalanceSatang) < 0 || Number(openingBalanceSatang) > 100_000_000_000) return jsonError("ยอดยกมาไม่ถูกต้อง", 400);
  if (paymentMethods.length > 3 || paymentMethods.some((method) => typeof method !== "string" || !ACCOUNTING_PAYMENT_METHODS.has(method)) || new Set(paymentMethods).size !== paymentMethods.length) {
    return jsonError("วิธีรับ/จ่ายเงินที่ผูกกับบัญชีไม่ถูกต้อง", 400);
  }
  if (accountType === "bank" && !bankName) return jsonError("กรุณาระบุชื่อธนาคาร", 400);
  try {
    if (await isBeforeAccountingCutover(c.env.DB, openingBalanceDate)) return jsonError("บัญชีใหม่ต้องเริ่มยอดยกมาไม่ก่อนวันเริ่มใช้ระบบบัญชีอัตโนมัติ เพื่อป้องกันการนับธุรกรรมย้อนหลังซ้ำ", 400);
    for (const method of paymentMethods as string[]) {
      const existingMap = await c.env.DB.prepare("SELECT payment_method FROM financial_account_payment_methods WHERE payment_method=?").bind(method).first();
      if (existingMap) return jsonError(`ช่องทาง ${method} ถูกผูกกับบัญชีอื่นแล้ว`, 409);
    }
    const user = c.get("user");
    const accountId = crypto.randomUUID();
    const chartAccountId = accountType === "cash" ? "coa-1101" : accountType === "bank" ? "coa-1102" : "coa-1103";
    const statements = [c.env.DB.prepare(
      `INSERT INTO financial_accounts (id, account_name, account_type, chart_account_id, opening_balance_date,
        bank_name, account_number_masked, note, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(accountId, accountName, accountType, chartAccountId, openingBalanceDate, bankName, accountNumberMasked, note, user.id)];
    for (const method of paymentMethods as string[]) statements.push(c.env.DB.prepare(
      "INSERT INTO financial_account_payment_methods (payment_method, financial_account_id, mapped_by) VALUES (?, ?, ?)"
    ).bind(method, accountId, user.id));

    let openingEntryId: string | null = null;
    if (Number(openingBalanceSatang) > 0) {
      openingEntryId = crypto.randomUUID();
      const entryNumber = `JE-${openingBalanceDate.replace(/-/g, "")}-${openingEntryId.slice(0, 6).toUpperCase()}`;
      statements.push(c.env.DB.prepare(
        `INSERT INTO journal_entries (id, entry_number, entry_date, memo, source_type, source_id, status, created_by)
         VALUES (?, ?, ?, ?, 'opening_balance', ?, 'draft', ?)`
      ).bind(openingEntryId, entryNumber, openingBalanceDate, `ยอดยกมา ${accountName}`, accountId, user.id));
      statements.push(c.env.DB.prepare(
        `INSERT INTO journal_lines (id, journal_entry_id, line_number, chart_account_id, financial_account_id,
          description, debit_satang, credit_satang) VALUES (?, ?, 1, ?, ?, ?, ?, 0)`
      ).bind(crypto.randomUUID(), openingEntryId, chartAccountId, accountId, `ยอดยกมา ${accountName}`, openingBalanceSatang));
      statements.push(c.env.DB.prepare(
        `INSERT INTO journal_lines (id, journal_entry_id, line_number, chart_account_id, description, debit_satang, credit_satang)
         VALUES (?, ?, 2, 'coa-3102', 'ทุนยกมาต้นงวด', 0, ?)`
      ).bind(crypto.randomUUID(), openingEntryId, openingBalanceSatang));
      statements.push(c.env.DB.prepare("UPDATE journal_entries SET status='posted', posted_at=? WHERE id=? AND status='draft'")
        .bind(new Date().toISOString(), openingEntryId));
    }
    statements.push(c.env.DB.prepare(
      "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, after_json) VALUES (?, ?, 'accounting.account_created', 'financial_account', ?, ?)"
    ).bind(crypto.randomUUID(), user.id, accountId, JSON.stringify({ accountName, accountType, openingBalanceDate, openingBalanceSatang, paymentMethods, openingEntryId })));
    await c.env.DB.batch(statements);
    return c.json({ success: true, accountId, openingJournalEntryId: openingEntryId }, 201);
  } catch (error) {
    return jsonError("ไม่สามารถสร้างบัญชีการเงินได้ กรุณาตรวจสอบข้อมูลซ้ำหรือ Migration 0014", 503);
  }
});

api.post("/api/accounting/transfers", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลการโอนไม่ถูกต้อง", 400);
  const fromAccountId = optionalId(body.fromAccountId);
  const toAccountId = optionalId(body.toAccountId);
  const transferDate = body.transferDate;
  const amountSatang = body.amountSatang;
  const memo = textField(body.memo, 180);
  if (!fromAccountId || !toAccountId || fromAccountId === toAccountId) return jsonError("กรุณาเลือกบัญชีต้นทางและปลายทางให้แตกต่างกัน", 400);
  if (!validFinanceDate(transferDate)) return jsonError("วันที่โอนไม่ถูกต้อง", 400);
  if (transferDate > bangkokDateString()) return jsonError("วันที่โอนต้องไม่เป็นวันที่ในอนาคต", 400);
  if (!Number.isSafeInteger(amountSatang) || Number(amountSatang) <= 0 || Number(amountSatang) > 100_000_000_000) return jsonError("จำนวนเงินโอนไม่ถูกต้อง", 400);
  if (memo.length < 2) return jsonError("กรุณาระบุรายละเอียดการโอน", 400);
  try {
    if (await isBeforeAccountingCutover(c.env.DB, transferDate)) return jsonError("วันที่โอนต้องไม่ก่อนวันเริ่มใช้ระบบบัญชีอัตโนมัติ เพื่อป้องกันการบันทึกสมุดรายวันย้อนหลังซ้ำกับยอดยกมาต้นงวด", 400);
    const rows = await c.env.DB.prepare(
      "SELECT id, account_name, chart_account_id, opening_balance_date, is_active FROM financial_accounts WHERE id IN (?,?)"
    ).bind(fromAccountId, toAccountId).all<{ id: string; account_name: string; chart_account_id: string; opening_balance_date: string; is_active: number }>();
    const from = rows.results?.find((row) => row.id === fromAccountId);
    const to = rows.results?.find((row) => row.id === toAccountId);
    if (!from || !to || Number(from.is_active) !== 1 || Number(to.is_active) !== 1) return jsonError("ไม่พบบัญชีต้นทางหรือปลายทางที่เปิดใช้งาน", 404);
    if (transferDate < from.opening_balance_date || transferDate < to.opening_balance_date) return jsonError("วันที่โอนต้องไม่ก่อนวันที่เริ่มต้นยอดยกมาของทั้งสองบัญชี", 400);
    const [sourceJournal, sourceSales, sourceRefunds, sourceSupplierPayments, sourceExpenses] = await Promise.all([
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(jl.debit_satang-jl.credit_satang),0) AS amountSatang
         FROM journal_lines jl JOIN journal_entries je ON je.id=jl.journal_entry_id
         WHERE jl.financial_account_id=? AND je.status='posted' AND je.entry_date<=?`
      ).bind(fromAccountId, transferDate).first<{ amountSatang: number }>(),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(p.amount_satang),0) AS amountSatang
         FROM payments p JOIN sales s ON s.id=p.sale_id
         JOIN financial_account_payment_methods m ON m.payment_method=p.payment_method
         WHERE m.financial_account_id=? AND s.status<>'voided'
           AND date(p.created_at,'+7 hours') BETWEEN ? AND ?`
      ).bind(fromAccountId, from.opening_balance_date, transferDate).first<{ amountSatang: number }>(),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(r.refund_total_satang),0) AS amountSatang
         FROM sales_returns r JOIN financial_account_payment_methods m ON m.payment_method=r.refund_method
         WHERE m.financial_account_id=? AND r.status='approved' AND r.approved_at IS NOT NULL
           AND date(r.approved_at,'+7 hours') BETWEEN ? AND ?`
      ).bind(fromAccountId, from.opening_balance_date, transferDate).first<{ amountSatang: number }>(),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(sp.amount_satang),0) AS amountSatang
         FROM supplier_payments sp JOIN financial_account_payment_methods m ON m.payment_method=sp.payment_method
         WHERE m.financial_account_id=? AND sp.status='recorded'
           AND date(sp.payment_date) BETWEEN ? AND ?`
      ).bind(fromAccountId, from.opening_balance_date, transferDate).first<{ amountSatang: number }>(),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(e.amount_satang),0) AS amountSatang
         FROM expenses e JOIN financial_account_payment_methods m ON m.payment_method=e.payment_method
         WHERE m.financial_account_id=? AND e.status='recorded'
           AND date(e.expense_date) BETWEEN ? AND ?`
      ).bind(fromAccountId, from.opening_balance_date, transferDate).first<{ amountSatang: number }>(),
    ]);
    const sourceBalanceSatang = Number(sourceJournal?.amountSatang ?? 0) + Number(sourceSales?.amountSatang ?? 0)
      - Number(sourceRefunds?.amountSatang ?? 0) - Number(sourceSupplierPayments?.amountSatang ?? 0)
      - Number(sourceExpenses?.amountSatang ?? 0);
    if (Number(amountSatang) > sourceBalanceSatang) return jsonError(`ยอดบัญชีต้นทางไม่เพียงพอ (ยอดตามระบบ ${ (sourceBalanceSatang / 100).toFixed(2) } บาท)`, 409);
    const user = c.get("user");
    const id = crypto.randomUUID();
    const entryNumber = `JE-${transferDate.replace(/-/g, "")}-${id.slice(0, 6).toUpperCase()}`;
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO journal_entries (id, entry_number, entry_date, memo, source_type, source_id, status, created_by)
         VALUES (?, ?, ?, ?, 'account_transfer', ?, 'draft', ?)`
      ).bind(id, entryNumber, transferDate, memo, id, user.id),
      c.env.DB.prepare(
        `INSERT INTO journal_lines (id, journal_entry_id, line_number, chart_account_id, financial_account_id, description, debit_satang, credit_satang)
         VALUES (?, ?, 1, ?, ?, ?, ?, 0)`
      ).bind(crypto.randomUUID(), id, to.chart_account_id, toAccountId, `รับโอนเข้า ${to.account_name}`, amountSatang),
      c.env.DB.prepare(
        `INSERT INTO journal_lines (id, journal_entry_id, line_number, chart_account_id, financial_account_id, description, debit_satang, credit_satang)
         VALUES (?, ?, 2, ?, ?, ?, 0, ?)`
      ).bind(crypto.randomUUID(), id, from.chart_account_id, fromAccountId, `โอนออกจาก ${from.account_name}`, amountSatang),
      c.env.DB.prepare("UPDATE journal_entries SET status='posted', posted_at=? WHERE id=? AND status='draft'")
        .bind(new Date().toISOString(), id),
      c.env.DB.prepare(
        "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, after_json) VALUES (?, ?, 'accounting.transfer_posted', 'journal_entry', ?, ?)"
      ).bind(crypto.randomUUID(), user.id, id, JSON.stringify({ fromAccountId, toAccountId, transferDate, amountSatang, memo, entryNumber })),
    ]);
    return c.json({ success: true, journalEntryId: id, entryNumber }, 201);
  } catch {
    return jsonError("ไม่สามารถบันทึกการโอนได้ กรุณาตรวจสอบยอดบัญชีและ Migration 0014", 503);
  }
});

api.post("/api/accounting/reconciliations", requireAuth, requireOwner, async (c) => {
  if (!isSameOrigin(c.req.raw)) return jsonError("คำขอไม่ถูกต้อง กรุณาโหลดหน้าเว็บใหม่", 403);
  const body = await readJson(c.req.raw);
  if (!body) return jsonError("ข้อมูลกระทบยอดไม่ถูกต้อง", 400);
  const accountId = optionalId(body.accountId);
  const statementDate = body.statementDate;
  const statementBalanceSatang = body.statementBalanceSatang;
  const note = textField(body.note, 180) || null;
  if (!accountId || !validFinanceDate(statementDate)) return jsonError("กรุณาเลือกบัญชีและวันที่ Statement ให้ถูกต้อง", 400);
  if (statementDate > new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10)) return jsonError("วันที่ Statement ต้องไม่เป็นวันที่ในอนาคต", 400);
  if (!Number.isSafeInteger(statementBalanceSatang) || Number(statementBalanceSatang) < 0 || Number(statementBalanceSatang) > 100_000_000_000) return jsonError("ยอดตาม Statement ไม่ถูกต้อง", 400);
  try {
    const account = await c.env.DB.prepare("SELECT id, opening_balance_date FROM financial_accounts WHERE id=? AND is_active=1")
      .bind(accountId).first<{ id: string; opening_balance_date: string }>();
    if (!account) return jsonError("ไม่พบบัญชีที่เปิดใช้งาน", 404);
    if (statementDate < account.opening_balance_date) return jsonError("วันที่ Statement ต้องไม่ก่อนวันที่เริ่มต้นยอดยกมา", 400);
    const [journal, salesIn, refundsOut, supplierOut, expensesOut] = await Promise.all([
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(jl.debit_satang-jl.credit_satang),0) AS balanceSatang
         FROM journal_lines jl JOIN journal_entries je ON je.id=jl.journal_entry_id
         WHERE jl.financial_account_id=? AND je.status='posted' AND je.entry_date<=?`
      ).bind(accountId, statementDate).first<{ balanceSatang: number }>(),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(p.amount_satang),0) AS amountSatang
         FROM payments p JOIN sales s ON s.id=p.sale_id
         JOIN financial_account_payment_methods m ON m.payment_method=p.payment_method
         WHERE m.financial_account_id=? AND s.status<>'voided'
           AND date(p.created_at,'+7 hours') BETWEEN ? AND ?`
      ).bind(accountId, account.opening_balance_date, statementDate).first<{ amountSatang: number }>(),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(r.refund_total_satang),0) AS amountSatang
         FROM sales_returns r JOIN financial_account_payment_methods m ON m.payment_method=r.refund_method
         WHERE m.financial_account_id=? AND r.status='approved' AND r.approved_at IS NOT NULL
           AND date(r.approved_at,'+7 hours') BETWEEN ? AND ?`
      ).bind(accountId, account.opening_balance_date, statementDate).first<{ amountSatang: number }>(),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(sp.amount_satang),0) AS amountSatang
         FROM supplier_payments sp JOIN financial_account_payment_methods m ON m.payment_method=sp.payment_method
         WHERE m.financial_account_id=? AND sp.status='recorded'
           AND date(sp.payment_date) BETWEEN ? AND ?`
      ).bind(accountId, account.opening_balance_date, statementDate).first<{ amountSatang: number }>(),
      c.env.DB.prepare(
        `SELECT COALESCE(SUM(e.amount_satang),0) AS amountSatang
         FROM expenses e JOIN financial_account_payment_methods m ON m.payment_method=e.payment_method
         WHERE m.financial_account_id=? AND e.status='recorded'
           AND date(e.expense_date) BETWEEN ? AND ?`
      ).bind(accountId, account.opening_balance_date, statementDate).first<{ amountSatang: number }>(),
    ]);
    const bookBalanceSatang = Number(journal?.balanceSatang ?? 0) + Number(salesIn?.amountSatang ?? 0) -
      Number(refundsOut?.amountSatang ?? 0) - Number(supplierOut?.amountSatang ?? 0) - Number(expensesOut?.amountSatang ?? 0);
    const differenceSatang = Number(statementBalanceSatang) - bookBalanceSatang;
    const id = crypto.randomUUID();
    const user = c.get("user");
    const status = differenceSatang === 0 ? "matched" : "needs_review";
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO account_reconciliations (id, financial_account_id, statement_date, statement_balance_satang,
          book_balance_satang, difference_satang, status, note, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(id, accountId, statementDate, statementBalanceSatang, bookBalanceSatang, differenceSatang, status, note, user.id),
      c.env.DB.prepare(
        "INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, after_json) VALUES (?, ?, 'accounting.reconciliation_recorded', 'account_reconciliation', ?, ?)"
      ).bind(crypto.randomUUID(), user.id, id, JSON.stringify({ accountId, statementDate, statementBalanceSatang, bookBalanceSatang, differenceSatang, status })),
    ]);
    return c.json({ success: true, reconciliationId: id, bookBalanceSatang, statementBalanceSatang, differenceSatang, status }, 201);
  } catch {
    return jsonError("ไม่สามารถบันทึกการกระทบยอดได้ กรุณาตรวจสอบข้อมูลและ Migration 0014", 503);
  }
});


api.get("/api/dashboard/analytics", requireAuth, async (c) => {
  c.header("Cache-Control", "no-store, no-cache, must-revalidate");
  const days = Number(c.req.query("days") ?? "7");
  if (![7, 30, 90].includes(days)) return jsonError("ช่วงเวลาภาพรวมไม่ถูกต้อง", 400);
  const user = c.get("user");
  const owner = user.role === "owner";
  const periodOffset = days - 1;

  try {
    const salesSummary = await c.env.DB.prepare(
      `SELECT COUNT(*) AS transactionCount,
              COALESCE(SUM(total_satang - vat_satang), 0) AS salesExVatSatang
       FROM sales
       WHERE status <> 'voided'
         AND date(created_at, '+7 hours') >= date('now', '+7 hours', '-' || ? || ' days')
         AND date(created_at, '+7 hours') <= date('now', '+7 hours')`
    ).bind(periodOffset).first<{ transactionCount: number; salesExVatSatang: number }>();

    const returnSummary = await c.env.DB.prepare(
      `SELECT COUNT(DISTINCT r.id) AS approvedReturnCount,
              COALESCE(SUM(ri.refund_amount_satang), 0) AS refundAmountSatang,
              COALESCE(SUM(CAST(ROUND(si.vat_satang * ri.quantity * 1.0 / NULLIF(si.quantity, 0)) AS INTEGER)), 0) AS refundVatSatang,
              COALESCE(SUM(CASE WHEN ri.condition_status = 'resellable'
                THEN ri.quantity * COALESCE(si.unit_cost_microsatang, si.unit_cost_satang * 10000) ELSE 0 END), 0) AS restockedCostMicrosatang
       FROM sales_returns r
       JOIN sales_return_items ri ON ri.return_id = r.id
       JOIN sale_items si ON si.id = ri.sale_item_id
       WHERE r.status = 'approved'
         AND r.approved_at IS NOT NULL
         AND date(r.approved_at, '+7 hours') >= date('now', '+7 hours', '-' || ? || ' days')
         AND date(r.approved_at, '+7 hours') <= date('now', '+7 hours')`
    ).bind(periodOffset).first<{ approvedReturnCount: number; refundAmountSatang: number; refundVatSatang: number; restockedCostMicrosatang: number }>();

    const costSummary = await c.env.DB.prepare(
      `SELECT COALESCE(SUM(si.quantity * COALESCE(si.unit_cost_microsatang, si.unit_cost_satang * 10000)), 0) AS soldCostMicrosatang
       FROM sales s JOIN sale_items si ON si.sale_id = s.id
       WHERE s.status <> 'voided'
         AND date(s.created_at, '+7 hours') >= date('now', '+7 hours', '-' || ? || ' days')
         AND date(s.created_at, '+7 hours') <= date('now', '+7 hours')`
    ).bind(periodOffset).first<{ soldCostMicrosatang: number }>();

    const stockSummary = await c.env.DB.prepare(
      `WITH product_stock AS (
         SELECT p.id, p.minimum_stock,
                COALESCE(SUM(CASE WHEN l.remaining_qty > 0 AND (l.expiry_date IS NULL OR date(l.expiry_date) >= date('now', '+7 hours'))
                                  THEN l.remaining_qty ELSE 0 END), 0) AS availableQty,
                COALESCE(SUM(CASE WHEN l.remaining_qty > 0 THEN l.remaining_qty ELSE 0 END), 0) AS physicalQty,
                COALESCE(pc.average_cost_microsatang,
                  CASE WHEN SUM(CASE WHEN l.remaining_qty > 0 THEN l.remaining_qty ELSE 0 END) > 0
                       THEN CAST(ROUND(SUM(CASE WHEN l.remaining_qty > 0 THEN l.remaining_qty * COALESCE(l.unit_cost_microsatang, l.unit_cost_satang * 10000) ELSE 0 END) * 1.0 /
                         NULLIF(SUM(CASE WHEN l.remaining_qty > 0 THEN l.remaining_qty ELSE 0 END), 0)) AS INTEGER)
                       ELSE 0 END) AS costMicrosatang
         FROM products p
         LEFT JOIN inventory_lots l ON l.product_id = p.id
         LEFT JOIN product_costs pc ON pc.product_id = p.id
         WHERE p.is_active = 1
         GROUP BY p.id, p.minimum_stock, pc.average_cost_microsatang
       )
       SELECT COUNT(*) AS productCount,
              COALESCE(SUM(physicalQty), 0) AS totalQuantity,
              COALESCE(SUM(CAST(ROUND(physicalQty * costMicrosatang / 10000.0) AS INTEGER)), 0) AS inventoryValueSatang,
              COALESCE(SUM(CASE WHEN availableQty = 0 THEN 1 ELSE 0 END), 0) AS outOfStockCount,
              COALESCE(SUM(CASE WHEN availableQty > 0 AND availableQty <= minimum_stock THEN 1 ELSE 0 END), 0) AS lowStockCount
       FROM product_stock`
    ).first<{ productCount: number; totalQuantity: number; inventoryValueSatang: number; outOfStockCount: number; lowStockCount: number }>();

    const expirySummary = await c.env.DB.prepare(
      `SELECT COALESCE(SUM(CASE WHEN date(l.expiry_date) < date('now', '+7 hours') THEN 1 ELSE 0 END), 0) AS expiredLotCount,
              COALESCE(SUM(CASE WHEN date(l.expiry_date) >= date('now', '+7 hours')
                AND date(l.expiry_date) <= date('now', '+7 hours', '+' || p.expiry_alert_days || ' days') THEN 1 ELSE 0 END), 0) AS expiringLotCount
       FROM inventory_lots l JOIN products p ON p.id = l.product_id
       WHERE p.is_active = 1 AND l.remaining_qty > 0 AND l.expiry_date IS NOT NULL`
    ).first<{ expiredLotCount: number; expiringLotCount: number }>();

    const lowStockRows = await c.env.DB.prepare(
      `WITH product_stock AS (
         SELECT p.id, p.product_code AS productCode, p.name AS productName, p.minimum_stock AS minimumStock,
                COALESCE(SUM(CASE WHEN l.remaining_qty > 0 AND (l.expiry_date IS NULL OR date(l.expiry_date) >= date('now', '+7 hours')) THEN l.remaining_qty ELSE 0 END), 0) AS availableQty
         FROM products p LEFT JOIN inventory_lots l ON l.product_id = p.id
         WHERE p.is_active = 1 GROUP BY p.id, p.product_code, p.name, p.minimum_stock
       )
       SELECT productCode, productName, availableQty, minimumStock,
              CASE WHEN availableQty = 0 THEN 'out_of_stock' ELSE 'low_stock' END AS stockStatus
       FROM product_stock
       WHERE availableQty = 0 OR (availableQty > 0 AND availableQty <= minimumStock)
       ORDER BY CASE WHEN availableQty = 0 THEN 0 ELSE 1 END, availableQty ASC, productName COLLATE NOCASE
       LIMIT 8`
    ).all<Record<string, unknown>>();

    const expiryRows = await c.env.DB.prepare(
      `SELECT p.product_code AS productCode, p.name AS productName, l.lot_number AS lotNumber,
              l.remaining_qty AS remainingQty, l.expiry_date AS expiryDate,
              CAST(julianday(date(l.expiry_date)) - julianday(date('now', '+7 hours')) AS INTEGER) AS daysToExpiry,
              CASE WHEN date(l.expiry_date) < date('now', '+7 hours') THEN 'expired' ELSE 'expiring' END AS expiryStatus
       FROM inventory_lots l JOIN products p ON p.id = l.product_id
       WHERE p.is_active = 1 AND l.remaining_qty > 0 AND l.expiry_date IS NOT NULL
         AND (date(l.expiry_date) < date('now', '+7 hours') OR
              date(l.expiry_date) <= date('now', '+7 hours', '+' || p.expiry_alert_days || ' days'))
       ORDER BY date(l.expiry_date) ASC, p.name COLLATE NOCASE LIMIT 8`
    ).all<Record<string, unknown>>();

    const salesByDay = await c.env.DB.prepare(
      `WITH sale_cost AS (
         SELECT sale_id, SUM(quantity * COALESCE(unit_cost_microsatang, unit_cost_satang * 10000)) AS soldCostMicrosatang
         FROM sale_items GROUP BY sale_id
       )
       SELECT date(s.created_at, '+7 hours') AS day,
              COUNT(*) AS transactionCount,
              COALESCE(SUM(s.total_satang - s.vat_satang), 0) AS salesExVatSatang,
              COALESCE(SUM(sc.soldCostMicrosatang), 0) AS soldCostMicrosatang
       FROM sales s LEFT JOIN sale_cost sc ON sc.sale_id = s.id
       WHERE s.status <> 'voided'
         AND date(s.created_at, '+7 hours') >= date('now', '+7 hours', '-' || ? || ' days')
         AND date(s.created_at, '+7 hours') <= date('now', '+7 hours')
       GROUP BY date(s.created_at, '+7 hours')`
    ).bind(periodOffset).all<{ day: string; transactionCount: number; salesExVatSatang: number; soldCostMicrosatang: number }>();

    const returnsByDay = await c.env.DB.prepare(
      `SELECT date(r.approved_at, '+7 hours') AS day,
              COUNT(DISTINCT r.id) AS returnCount,
              COALESCE(SUM(ri.refund_amount_satang), 0) AS refundAmountSatang,
              COALESCE(SUM(CAST(ROUND(si.vat_satang * ri.quantity * 1.0 / NULLIF(si.quantity, 0)) AS INTEGER)), 0) AS refundVatSatang,
              COALESCE(SUM(CASE WHEN ri.condition_status = 'resellable'
                THEN ri.quantity * COALESCE(si.unit_cost_microsatang, si.unit_cost_satang * 10000) ELSE 0 END), 0) AS restockedCostMicrosatang
       FROM sales_returns r JOIN sales_return_items ri ON ri.return_id = r.id
       JOIN sale_items si ON si.id = ri.sale_item_id
       WHERE r.status = 'approved' AND r.approved_at IS NOT NULL
         AND date(r.approved_at, '+7 hours') >= date('now', '+7 hours', '-' || ? || ' days')
         AND date(r.approved_at, '+7 hours') <= date('now', '+7 hours')
       GROUP BY date(r.approved_at, '+7 hours')`
    ).bind(periodOffset).all<{ day: string; returnCount: number; refundAmountSatang: number; refundVatSatang: number; restockedCostMicrosatang: number }>();

    const topProducts = await c.env.DB.prepare(
      `SELECT COALESCE(si.product_code_snapshot, p.product_code) AS productCode,
              si.product_name_snapshot AS productName,
              SUM(si.quantity) AS quantitySold,
              SUM(si.line_total_satang - si.vat_satang) AS salesExVatSatang
       FROM sale_items si JOIN sales s ON s.id = si.sale_id JOIN products p ON p.id = si.product_id
       WHERE s.status <> 'voided'
         AND date(s.created_at, '+7 hours') >= date('now', '+7 hours', '-' || ? || ' days')
         AND date(s.created_at, '+7 hours') <= date('now', '+7 hours')
       GROUP BY COALESCE(si.product_code_snapshot, p.product_code), si.product_name_snapshot
       ORDER BY quantitySold DESC, salesExVatSatang DESC LIMIT 5`
    ).bind(periodOffset).all<Record<string, unknown>>();

    const paymentRows = await c.env.DB.prepare(
      `SELECT p.payment_method AS paymentMethod, COUNT(DISTINCT p.sale_id) AS transactionCount,
              COALESCE(SUM(p.amount_satang), 0) AS amountSatang
       FROM payments p JOIN sales s ON s.id = p.sale_id
       WHERE s.status <> 'voided'
         AND date(s.created_at, '+7 hours') >= date('now', '+7 hours', '-' || ? || ' days')
         AND date(s.created_at, '+7 hours') <= date('now', '+7 hours')
       GROUP BY p.payment_method ORDER BY amountSatang DESC`
    ).bind(periodOffset).all<Record<string, unknown>>();

    let ownerSummary: Record<string, number> | null = null;
    let purchaseSummary: Record<string, number> | null = null;
    if (owner) {
      const salesExVatSatang = Number(salesSummary?.salesExVatSatang ?? 0);
      const refundAmountSatang = Number(returnSummary?.refundAmountSatang ?? 0);
      const refundVatSatang = Number(returnSummary?.refundVatSatang ?? 0);
      const netSalesExVatSatang = salesExVatSatang - (refundAmountSatang - refundVatSatang);
      const cogsMicrosatang = Number(costSummary?.soldCostMicrosatang ?? 0) - Number(returnSummary?.restockedCostMicrosatang ?? 0);
      const costOfGoodsSoldSatang = Math.round(cogsMicrosatang / 10000);
      const grossProfitSatang = netSalesExVatSatang - costOfGoodsSoldSatang;
      const transactionCount = Number(salesSummary?.transactionCount ?? 0);
      ownerSummary = {
        netSalesExVatSatang,
        transactionCount,
        averageTicketSatang: transactionCount > 0 ? Math.round(netSalesExVatSatang / transactionCount) : 0,
        approvedReturnCount: Number(returnSummary?.approvedReturnCount ?? 0),
        refundAmountSatang,
        costOfGoodsSoldSatang,
        grossProfitSatang,
        grossMarginPercent: netSalesExVatSatang > 0 ? Math.round(grossProfitSatang / netSalesExVatSatang * 10000) / 100 : 0,
        inventoryValueSatang: Number(stockSummary?.inventoryValueSatang ?? 0),
        purchasingReceivedValueSatang: 0,
        openPurchaseOrderCount: 0,
      };
      const purchaseSummaryRow = await c.env.DB.prepare(
        `SELECT COALESCE(SUM(gri.received_qty * gri.unit_cost_satang), 0) AS receivedValueSatang,
                COUNT(DISTINCT gr.id) AS approvedReceiptCount
         FROM goods_receipts gr JOIN goods_receipt_items gri ON gri.goods_receipt_id = gr.id
         WHERE gr.status = 'approved'
           AND date(COALESCE(gr.approved_at, gr.received_at), '+7 hours') >= date('now', '+7 hours', '-' || ? || ' days')
           AND date(COALESCE(gr.approved_at, gr.received_at), '+7 hours') <= date('now', '+7 hours')`
      ).bind(periodOffset).first<{ receivedValueSatang: number; approvedReceiptCount: number }>();
      const openPoRow = await c.env.DB.prepare(
        "SELECT COUNT(*) AS openPurchaseOrderCount FROM purchase_orders WHERE status IN ('ordered','partially_received')"
      ).first<{ openPurchaseOrderCount: number }>();
      purchaseSummary = {
        purchasingReceivedValueSatang: Number(purchaseSummaryRow?.receivedValueSatang ?? 0),
        approvedReceiptCount: Number(purchaseSummaryRow?.approvedReceiptCount ?? 0),
        openPurchaseOrderCount: Number(openPoRow?.openPurchaseOrderCount ?? 0),
      };
      const [expenseSummaryRow, supplierPaymentSummaryRow, salesCashRow] = await Promise.all([
        c.env.DB.prepare(
          `SELECT COALESCE(SUM(amount_satang),0) AS operatingExpenseSatang,
                  COUNT(*) AS expenseCount
           FROM expenses WHERE status='recorded'
             AND date(expense_date) BETWEEN date('now', '+7 hours', '-' || ? || ' days') AND date('now', '+7 hours')`
        ).bind(periodOffset).first<{ operatingExpenseSatang: number; expenseCount: number }>(),
        c.env.DB.prepare(
          `SELECT COALESCE(SUM(amount_satang),0) AS supplierPaymentOutflowSatang,
                  COUNT(*) AS supplierPaymentCount
           FROM supplier_payments WHERE status='recorded'
             AND date(payment_date) BETWEEN date('now', '+7 hours', '-' || ? || ' days') AND date('now', '+7 hours')`
        ).bind(periodOffset).first<{ supplierPaymentOutflowSatang: number; supplierPaymentCount: number }>(),
        c.env.DB.prepare(
          `SELECT COALESCE(SUM(p.amount_satang),0) AS salesCashInflowSatang
           FROM payments p JOIN sales s ON s.id=p.sale_id
           WHERE s.status <> 'voided'
             AND date(p.created_at, '+7 hours') BETWEEN date('now', '+7 hours', '-' || ? || ' days') AND date('now', '+7 hours')`
        ).bind(periodOffset).first<{ salesCashInflowSatang: number }>(),
      ]);
      const operatingExpenseSatang = Number(expenseSummaryRow?.operatingExpenseSatang ?? 0);
      const supplierPaymentOutflowSatang = Number(supplierPaymentSummaryRow?.supplierPaymentOutflowSatang ?? 0);
      const salesCashInflowSatang = Number(salesCashRow?.salesCashInflowSatang ?? 0);
      const cashOutflowSatang = refundAmountSatang + supplierPaymentOutflowSatang + operatingExpenseSatang;
      ownerSummary = {
        ...ownerSummary,
        ...purchaseSummary,
        operatingExpenseSatang,
        expenseCount: Number(expenseSummaryRow?.expenseCount ?? 0),
        netProfitSatang: grossProfitSatang - operatingExpenseSatang,
        supplierPaymentOutflowSatang,
        supplierPaymentCount: Number(supplierPaymentSummaryRow?.supplierPaymentCount ?? 0),
        cashInflowSatang: salesCashInflowSatang,
        cashOutflowSatang,
        netCashFlowSatang: salesCashInflowSatang - cashOutflowSatang,
      };
    }

    const salesDayMap = new Map((salesByDay.results ?? []).map((row) => [row.day, row] as const));
    const returnDayMap = new Map((returnsByDay.results ?? []).map((row) => [row.day, row] as const));
    const dailySales: Array<Record<string, number | string>> = [];
    const bangkokToday = new Date(Date.now() + 7 * 60 * 60 * 1000);
    bangkokToday.setUTCHours(0, 0, 0, 0);
    for (let index = periodOffset; index >= 0; index -= 1) {
      const day = new Date(bangkokToday.getTime() - index * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const sale = salesDayMap.get(day);
      const returned = returnDayMap.get(day);
      const transactionCount = Number(sale?.transactionCount ?? 0);
      const daily: Record<string, number | string> = { date: day, transactionCount };
      if (owner) {
        const revenue = Number(sale?.salesExVatSatang ?? 0) -
          (Number(returned?.refundAmountSatang ?? 0) - Number(returned?.refundVatSatang ?? 0));
        const cogsMicrosatang = Number(sale?.soldCostMicrosatang ?? 0) - Number(returned?.restockedCostMicrosatang ?? 0);
        daily.netSalesExVatSatang = revenue;
        daily.grossProfitSatang = revenue - Math.round(cogsMicrosatang / 10000);
      }
      dailySales.push(daily);
    }

    return c.json({
      periodDays: days,
      generatedAt: new Date().toISOString(),
      role: user.role,
      summary: {
        transactionCount: Number(salesSummary?.transactionCount ?? 0),
        productCount: Number(stockSummary?.productCount ?? 0),
        totalQuantity: Number(stockSummary?.totalQuantity ?? 0),
        lowStockCount: Number(stockSummary?.lowStockCount ?? 0),
        outOfStockCount: Number(stockSummary?.outOfStockCount ?? 0),
        expiredLotCount: Number(expirySummary?.expiredLotCount ?? 0),
        expiringLotCount: Number(expirySummary?.expiringLotCount ?? 0),
        ...(ownerSummary ?? {}),
      },
      dailySales,
      topProducts: owner ? (topProducts.results ?? []) : (topProducts.results ?? []).map((item) => ({
        productCode: item.productCode, productName: item.productName, quantitySold: item.quantitySold,
      })),
      paymentMethods: owner ? (paymentRows.results ?? []) : [],
      lowStockProducts: lowStockRows.results ?? [],
      expiryLots: expiryRows.results ?? [],
    });
  } catch {
    return jsonError("ไม่สามารถโหลดภาพรวมธุรกิจได้ กรุณาตรวจสอบโครงสร้างฐานข้อมูล Phase 1.4–1.7", 503);
  }
});

// Export these guards for subsequent inventory, POS, purchasing and settings routes.
export { requireAuth, requireOwner };

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return api.fetch(request, env, ctx);
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
