import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

type User = { id: string; username: string; displayName: string; role: "owner" | "staff" };
type SetupStatus = { setupRequired: boolean; authenticated: boolean; user: User | null };
type ManagedUser = { id: string; username: string; displayName: string; role: "owner" | "staff"; isActive: number; createdAt?: string };

async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...options,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || "เกิดข้อผิดพลาด กรุณาลองใหม่");
  return data;
}

function App() {
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function refreshStatus() {
    const next = await apiRequest<SetupStatus>("/api/setup/status");
    setStatus(next);
  }

  useEffect(() => {
    refreshStatus().catch(() => setError("ไม่สามารถเชื่อมต่อระบบได้ กรุณาตรวจสอบ Worker และฐานข้อมูล"))
      .finally(() => setLoading(false));
  }, []);

  async function handleSetup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") || "");
    const confirmPassword = String(form.get("confirmPassword") || "");
    if (password !== confirmPassword) { setError("ยืนยัน Password ไม่ตรงกัน"); return; }
    setBusy(true);
    try {
      await apiRequest("/api/auth/setup", {
        method: "POST",
        body: JSON.stringify({ username: form.get("username"), displayName: form.get("displayName"), password }),
      });
      await refreshStatus();
    } catch (err) { setError(err instanceof Error ? err.message : "ตั้งค่าบัญชีไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  async function handleLogin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const form = new FormData(event.currentTarget);
    setBusy(true);
    try {
      await apiRequest("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: form.get("username"), password: form.get("password") }),
      });
      await refreshStatus();
    } catch (err) { setError(err instanceof Error ? err.message : "เข้าสู่ระบบไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  async function handleLogout() {
    setError("");
    setBusy(true);
    try { await apiRequest("/api/auth/logout", { method: "POST", body: "{}" }); await refreshStatus(); }
    catch (err) { setError(err instanceof Error ? err.message : "ออกจากระบบไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  if (loading) return <div className="auth-screen"><div className="auth-card loading-card">กำลังตรวจสอบสถานะระบบ...</div></div>;
  if (!status?.authenticated) {
    return status?.setupRequired
      ? <AuthLayout><SetupForm onSubmit={handleSetup} busy={busy} error={error} /></AuthLayout>
      : <AuthLayout><LoginForm onSubmit={handleLogin} busy={busy} error={error} /></AuthLayout>;
  }

  return <Dashboard user={status.user!} onLogout={handleLogout} busy={busy} error={error} />;
}

function AuthLayout({ children }: { children: React.ReactNode }) {
  return <div className="auth-screen"><div className="auth-brand"><div className="brand-mark">G</div><div><strong>Grocery Manager</strong><span>ระบบจัดการร้านค้า</span></div></div>{children}<p className="auth-footnote">Grocery Store Management · Secure Access</p></div>;
}

function SetupForm({ onSubmit, busy, error }: { onSubmit: (event: React.FormEvent<HTMLFormElement>) => void; busy: boolean; error: string }) {
  return <section className="auth-card">
    <div className="auth-step">INITIAL SETUP · STEP 1 OF 1</div>
    <div className="auth-icon">✦</div>
    <h1>ตั้งค่าบัญชี Owner</h1>
    <p className="auth-description">สร้างบัญชีผู้ดูแลระบบคนแรก เพื่อเริ่มต้นใช้งาน Grocery Manager</p>
    <div className="notice-box"><strong>สิทธิ์ Owner</strong><span>สามารถจัดการระบบ ผู้ใช้งาน สินค้า คลังสินค้า และการตั้งค่าทั้งหมดได้</span></div>
    <form onSubmit={onSubmit} className="auth-form">
      <label>ชื่อที่ใช้แสดง<input name="displayName" type="text" placeholder="เช่น ผู้ดูแลร้าน" minLength={2} maxLength={80} autoComplete="name" required /></label>
      <label>Username<input name="username" type="text" placeholder="ตั้งชื่อผู้ใช้ 4–32 ตัวอักษร" minLength={4} maxLength={32} pattern="[A-Za-z0-9._-]{4,32}" autoComplete="username" required /><small>ใช้ a-z, 0-9, จุด (.) ขีดกลาง (-) หรือขีดล่าง (_)</small></label>
      <label>Password<input name="password" type="password" placeholder="อย่างน้อย 12 ตัวอักษร" minLength={12} maxLength={128} autoComplete="new-password" required /><small>แนะนำให้ใช้ข้อความยาวและไม่ซ้ำกับบริการอื่น</small></label>
      <label>ยืนยัน Password<input name="confirmPassword" type="password" placeholder="กรอก Password อีกครั้ง" minLength={12} maxLength={128} autoComplete="new-password" required /></label>
      {error && <div className="form-error" role="alert">{error}</div>}
      <button className="auth-submit" type="submit" disabled={busy}>{busy ? "กำลังสร้างบัญชี..." : "สร้างบัญชี Owner"}</button>
    </form>
    <p className="auth-security">🔒 Password จะถูกแฮชก่อนบันทึก และไม่ถูกเก็บเป็นข้อความธรรมดา</p>
  </section>;
}

function LoginForm({ onSubmit, busy, error }: { onSubmit: (event: React.FormEvent<HTMLFormElement>) => void; busy: boolean; error: string }) {
  return <section className="auth-card login-card">
    <div className="auth-step">WELCOME BACK</div>
    <div className="auth-icon">G</div>
    <h1>เข้าสู่ระบบ</h1>
    <p className="auth-description">กรุณาเข้าสู่ระบบเพื่อจัดการร้านค้าของคุณ</p>
    <form onSubmit={onSubmit} className="auth-form">
      <label>Username<input name="username" type="text" placeholder="กรอก Username" autoComplete="username" required /></label>
      <label>Password<input name="password" type="password" placeholder="กรอก Password" autoComplete="current-password" required /></label>
      {error && <div className="form-error" role="alert">{error}</div>}
      <button className="auth-submit" type="submit" disabled={busy}>{busy ? "กำลังเข้าสู่ระบบ..." : "เข้าสู่ระบบ"}</button>
    </form>
    <p className="auth-security">หากลืมรหัสผ่าน โปรดติดต่อผู้ดูแลระบบ</p>
  </section>;
}

const navItems = [["▦", "ภาพรวม"], ["▣", "ขายสินค้า POS"], ["◫", "สินค้า"], ["▤", "คลังสินค้า"], ["⇧", "จัดซื้อ"], ["▧", "ประวัติการขาย"], ["♙", "ลูกค้า"], ["▥", "รายงาน"], ["⚙", "ตั้งค่าระบบ"]];

function Dashboard({ user, onLogout, busy, error }: { user: User; onLogout: () => void; busy: boolean; error: string }) {
  const [health, setHealth] = useState("กำลังตรวจสอบ");
  const [section, setSection] = useState<"overview" | "pos" | "salesHistory" | "staff" | "categories" | "products" | "inventory" | "stockin" | "purchasing" | "purchasingReports" | "finance" | "accounting" | "lots" | "costs" | "reports">("overview");
  useEffect(() => { apiRequest<{ database: string }>("/api/health").then((data) => setHealth(data.database === "connected" ? "เชื่อมต่อฐานข้อมูลแล้ว" : "ฐานข้อมูลยังไม่พร้อม")).catch(() => setHealth("ยังไม่ได้เชื่อมต่อ API")); }, []);
  return <div className="app-shell">
    <aside className="sidebar"><div className="brand"><div className="brand-mark">G</div><div><strong>Grocery Manager</strong><span>ระบบจัดการร้านค้า</span></div></div>
      <div className="nav-label">เมนูหลัก</div><nav>
        <button className={`nav-item nav-button ${section === "overview" ? "active" : ""}`} onClick={() => setSection("overview")}><span className="nav-icon">▦</span><span>ภาพรวม</span></button>
        <button className={`nav-item nav-button ${section === "pos" ? "active" : ""}`} onClick={() => setSection("pos")}><span className="nav-icon">▣</span><span>ขายสินค้า POS</span></button>
        <button className={`nav-item nav-button ${section === "salesHistory" ? "active" : ""}`} onClick={() => setSection("salesHistory")}><span className="nav-icon">▧</span><span>ประวัติการขาย</span></button>
        {user.role === "owner" && <button className={`nav-item nav-button ${section === "staff" ? "active" : ""}`} onClick={() => setSection("staff")}><span className="nav-icon">♙</span><span>จัดการพนักงาน</span></button>}
        <button className={`nav-item nav-button ${section === "categories" ? "active" : ""}`} onClick={() => setSection("categories")}><span className="nav-icon">▤</span><span>หมวดหมู่สินค้า</span></button>
        <button className={`nav-item nav-button ${section === "products" ? "active" : ""}`} onClick={() => setSection("products")}><span className="nav-icon">◫</span><span>สินค้า</span></button>
        <button className={`nav-item nav-button ${section === "inventory" ? "active" : ""}`} onClick={() => setSection("inventory")}><span className="nav-icon">▦</span><span>คลังสินค้า</span></button>
        <button className={`nav-item nav-button ${section === "purchasing" ? "active" : ""}`} onClick={() => setSection("purchasing")}><span className="nav-icon">⇧</span><span>จัดซื้อ / Supplier</span></button>
        {user.role === "owner" && <button className={`nav-item nav-button ${section === "purchasingReports" ? "active" : ""}`} onClick={() => setSection("purchasingReports")}><span className="nav-icon">▥</span><span>รายงานจัดซื้อ / Supplier</span></button>}
        {user.role === "owner" && <button className={`nav-item nav-button ${section === "finance" ? "active" : ""}`} onClick={() => setSection("finance")}><span className="nav-icon">฿</span><span>ค่าใช้จ่าย / กระแสเงินสด</span></button>}
        {user.role === "owner" && <button className={`nav-item nav-button ${section === "accounting" ? "active" : ""}`} onClick={() => setSection("accounting")}><span className="nav-icon">▤</span><span>การเงินและบัญชี</span></button>}
        <button className={`nav-item nav-button ${section === "stockin" ? "active" : ""}`} onClick={() => setSection("stockin")}><span className="nav-icon">⇩</span><span>รับสินค้าเข้า</span></button>
        <button className={`nav-item nav-button ${section === "lots" ? "active" : ""}`} onClick={() => setSection("lots")}><span className="nav-icon">◷</span><span>Lot และวันหมดอายุ</span></button>
        <button className={`nav-item nav-button ${section === "costs" ? "active" : ""}`} onClick={() => setSection("costs")}><span className="nav-icon">฿</span><span>ต้นทุนสินค้า</span></button>
        <button className={`nav-item nav-button ${section === "reports" ? "active" : ""}`} onClick={() => setSection("reports")}><span className="nav-icon">▥</span><span>รายงานคลังสินค้า</span></button>
        {navItems.filter((item) => !["สินค้า", "ภาพรวม", "ขายสินค้า POS", "ประวัติการขาย", "คลังสินค้า", "จัดซื้อ", "รายงาน"].includes(item[1])).map(([icon, label]) => <a className="nav-item disabled" href="#" key={label} onClick={(event) => event.preventDefault()}><span className="nav-icon">{icon}</span><span>{label}</span></a>)}
      </nav>
      <div className="sidebar-bottom"><div className="user-avatar">{user.displayName.slice(0, 1).toUpperCase()}</div><div className="user-meta"><strong>{user.displayName}</strong><span>{user.role === "owner" ? "Owner · ผู้ดูแลระบบ" : "Staff · พนักงาน"}</span></div><button className="logout-mini" onClick={onLogout} disabled={busy} title="ออกจากระบบ">↪</button></div>
    </aside>
    <main className="main"><header className="topbar"><div><div className="eyebrow">STORE MANAGEMENT</div><h1>{section === "pos" ? "ขายสินค้า POS" : section === "salesHistory" ? "ประวัติการขาย" : section === "staff" ? "จัดการพนักงาน" : section === "categories" ? "หมวดหมู่สินค้า" : section === "products" ? "จัดการสินค้า" : section === "inventory" ? "คลังสินค้า" : section === "stockin" ? "รับสินค้าเข้า" : section === "purchasing" ? "จัดซื้อและผู้จำหน่าย" : section === "purchasingReports" ? "รายงานจัดซื้อและต้นทุน Supplier" : section === "finance" ? "ค่าใช้จ่ายและกระแสเงินสด" : section === "accounting" ? "การเงินและบัญชี" : section === "lots" ? "Lot และวันหมดอายุ" : section === "costs" ? "ต้นทุนสินค้า" : section === "reports" ? "รายงานคลังสินค้า" : "ภาพรวมร้านค้า"}</h1></div><div className="top-actions"><span className="today">เข้าสู่ระบบในชื่อ {user.username}</span><button className="profile-button" onClick={onLogout} disabled={busy} aria-label="ออกจากระบบ">{user.displayName.slice(0, 1).toUpperCase()}</button></div></header>
      {error && <div className="form-error dashboard-error" role="alert">{error}</div>}
      {section === "pos" ? <PointOfSale user={user} /> : section === "salesHistory" ? <SalesHistory user={user} /> : section === "staff" && user.role === "owner" ? <StaffManagement /> : section === "categories" ? <CategoryManagement user={user} /> : section === "products" ? <ProductManagement user={user} /> : section === "inventory" ? <InventoryManagement /> : section === "stockin" ? <StockInManagement user={user} /> : section === "purchasing" ? <PurchasingManagement user={user} /> : section === "purchasingReports" && user.role === "owner" ? <PurchasingReports /> : section === "finance" && user.role === "owner" ? <FinancialManagement /> : section === "accounting" && user.role === "owner" ? <FinancialAccounting /> : section === "lots" ? <LotExpiryManagement /> : section === "costs" ? <WeightedAverageCostManagement /> : section === "reports" ? <InventoryReports /> : <BusinessDashboard user={user} health={health} />}
    </main>
  </div>;
}



type DashboardDay = { date: string; transactionCount: number; netSalesExVatSatang?: number; grossProfitSatang?: number };
type DashboardAnalyticsData = {
  periodDays: number;
  generatedAt: string;
  role: "owner" | "staff";
  summary: {
    transactionCount: number; productCount: number; totalQuantity: number;
    lowStockCount: number; outOfStockCount: number; expiredLotCount: number; expiringLotCount: number;
    netSalesExVatSatang?: number; averageTicketSatang?: number; approvedReturnCount?: number;
    refundAmountSatang?: number; costOfGoodsSoldSatang?: number; grossProfitSatang?: number;
    grossMarginPercent?: number; inventoryValueSatang?: number; purchasingReceivedValueSatang?: number;
    approvedReceiptCount?: number; openPurchaseOrderCount?: number; operatingExpenseSatang?: number;
    expenseCount?: number; netProfitSatang?: number; supplierPaymentOutflowSatang?: number;
    supplierPaymentCount?: number; cashInflowSatang?: number; cashOutflowSatang?: number; netCashFlowSatang?: number;
  };
  dailySales: DashboardDay[];
  topProducts: Array<{ productCode: string; productName: string; quantitySold: number; salesExVatSatang?: number }>;
  paymentMethods: Array<{ paymentMethod: string; transactionCount: number; amountSatang: number }>;
  lowStockProducts: Array<{ productCode: string; productName: string; availableQty: number; minimumStock: number; stockStatus: string }>;
  expiryLots: Array<{ productCode: string; productName: string; lotNumber: string; remainingQty: number; expiryDate: string; daysToExpiry: number; expiryStatus: string }>;
};

function BusinessDashboard({ user, health }: { user: User; health: string }) {
  const [days, setDays] = useState("7");
  const [data, setData] = useState<DashboardAnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const requestSequence = useRef(0);
  const owner = user.role === "owner";

  async function loadDashboard() {
    const sequence = ++requestSequence.current;
    setLoading(true); setError("");
    try {
      const result = await apiRequest<DashboardAnalyticsData>(`/api/dashboard/analytics?days=${days}`, { cache: "no-store" });
      if (sequence === requestSequence.current) setData(result);
    } catch (err) {
      if (sequence === requestSequence.current) setError(err instanceof Error ? err.message : "โหลดภาพรวมธุรกิจไม่สำเร็จ");
    } finally {
      if (sequence === requestSequence.current) setLoading(false);
    }
  }
  useEffect(() => { void loadDashboard(); }, [days]);

  const money = (satang: number | undefined | null) => satang == null
    ? "—" : `฿${(satang / 100).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const dayLabel = (date: string) => {
    const [year, month, day] = date.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, day, 12)).toLocaleDateString("th-TH", { day: "numeric", month: "short", timeZone: "UTC" });
  };
  const paymentLabel: Record<string, string> = { cash: "เงินสด", bank_transfer: "โอนเงิน", qr_manual: "QR / พร้อมเพย์" };
  const paymentTotal = (data?.paymentMethods ?? []).reduce((sum, item) => sum + Number(item.amountSatang), 0);
  const chartValues = (data?.dailySales ?? []).map((item) => owner ? Number(item.netSalesExVatSatang ?? 0) : Number(item.transactionCount));
  const chartMax = Math.max(1, ...chartValues);
  const chartMin = Math.min(0, ...chartValues);
  const barRange = Math.max(1, chartMax - chartMin);
  const labelIndexes = new Set([0, Math.floor(((data?.dailySales.length ?? 1) - 1) / 2), Math.max(0, (data?.dailySales.length ?? 1) - 1)]);

  return <div className="business-dashboard">
    <section className="welcome-row dashboard-welcome"><div><h2>ยินดีต้อนรับ, {user.displayName}</h2><p>{owner ? "ภาพรวมยอดขาย กำไรขั้นต้น มูลค่าสต็อก และการจัดซื้อของร้าน" : "ติดตามจำนวนบิลขาย สถานะสินค้า และรายการสต็อกที่ควรดำเนินการ"}</p></div><div className="dashboard-toolbar"><label>ช่วงเวลารายงาน<select value={days} onChange={(event) => setDays(event.target.value)}><option value="7">7 วันล่าสุด</option><option value="30">30 วันล่าสุด</option><option value="90">90 วันล่าสุด</option></select></label><button className="select-button" onClick={() => void loadDashboard()} disabled={loading}>↻ {loading ? "กำลังรีเฟรช..." : "รีเฟรช"}</button></div></section>
    {error && <div className="form-error" role="alert">{error}</div>}
    {loading && !data ? <div className="panel table-empty">กำลังรวบรวมข้อมูลภาพรวมธุรกิจ...</div> : data && <>
      {owner ? <section className="stats-grid dashboard-kpis">
        <Stat title="ยอดขายสุทธิ (ไม่รวม VAT)" value={money(data.summary.netSalesExVatSatang)} note={`${data.summary.approvedReturnCount ?? 0} รายการคืน · หักคืนเงินแล้ว`} icon="฿" />
        <Stat title="รายการขาย" value={Number(data.summary.transactionCount).toLocaleString("th-TH")} note={`เฉลี่ย ${money(data.summary.averageTicketSatang)} / บิล`} icon="▤" />
        <Stat title="ยอดคืนเงินที่อนุมัติ" value={money(data.summary.refundAmountSatang)} note={`${data.summary.approvedReturnCount ?? 0} คำขอคืนที่อนุมัติในช่วงนี้`} icon="↩" />
        <Stat title="กำไรขั้นต้น" value={money(data.summary.grossProfitSatang)} note={`ต้นทุนขาย ${money(data.summary.costOfGoodsSoldSatang)}`} icon="↗" />
        <Stat title="ค่าใช้จ่ายดำเนินงาน" value={money(data.summary.operatingExpenseSatang)} note={`${Number(data.summary.expenseCount ?? 0).toLocaleString("th-TH")} รายการที่บันทึกแล้ว`} icon="↘" />
        <Stat title="กำไรสุทธิประมาณการ" value={money(data.summary.netProfitSatang)} note="กำไรขั้นต้น − ค่าใช้จ่ายดำเนินงาน" icon="฿" />
        <Stat title="อัตรากำไรขั้นต้น" value={`${Number(data.summary.grossMarginPercent ?? 0).toLocaleString("th-TH", { maximumFractionDigits: 2 })}%`} note="กำไรขั้นต้น ÷ ยอดขายสุทธิ" icon="%" />
        <Stat title="มูลค่าสต็อกตาม WAC" value={money(data.summary.inventoryValueSatang)} note={`${Number(data.summary.totalQuantity).toLocaleString("th-TH")} ชิ้นคงเหลือ`} icon="▦" />
        <Stat title="มูลค่ารับสินค้าจริง" value={money(data.summary.purchasingReceivedValueSatang)} note={`${data.summary.approvedReceiptCount ?? 0} ใบรับที่อนุมัติในช่วงนี้`} icon="⇩" />
      </section> : <section className="stats-grid dashboard-kpis staff-kpis">
        <Stat title="รายการขาย" value={Number(data.summary.transactionCount).toLocaleString("th-TH")} note={`ช่วง ${data.periodDays} วันที่เลือก`} icon="▤" />
        <Stat title="สินค้าในระบบ" value={Number(data.summary.productCount).toLocaleString("th-TH")} note="รายการสินค้าที่เปิดใช้งาน" icon="◫" />
        <Stat title="สินค้าใกล้หมด / หมด" value={`${data.summary.lowStockCount} / ${data.summary.outOfStockCount}`} note="ตรวจจากสต็อกที่ยังไม่หมดอายุ" icon="!" />
        <Stat title="Lot ใกล้หมดอายุ / หมดอายุ" value={`${data.summary.expiringLotCount} / ${data.summary.expiredLotCount}`} note="เฉพาะ Lot ที่ยังมีจำนวนคงเหลือ" icon="◷" />
      </section>}

      <section className="dashboard-main-grid">
        <div className="panel dashboard-chart-panel">
          <div className="panel-heading"><div><h3>{owner ? "แนวโน้มยอดขายสุทธิ" : "แนวโน้มจำนวนบิลขาย"}</h3><p>{owner ? "ยอดขายหลังส่วนลดและคืนเงิน ไม่รวม VAT · แสดงตามวันในเวลาไทย" : "จำนวนรายการขายต่อวัน"}</p></div><span className="dashboard-period-chip">{data.periodDays} วัน</span></div>
          {data.dailySales.every((item) => Number(item.transactionCount) === 0 && Number(item.netSalesExVatSatang ?? 0) === 0) ? <div className="table-empty">ยังไม่มีรายการขายหรือคืนสินค้าในช่วงเวลานี้</div> : <>
            <div className="dashboard-chart-summary">{owner ? <><strong>{money(data.summary.netSalesExVatSatang)}</strong><span>ยอดขายสุทธิในช่วงเวลาที่เลือก</span></> : <><strong>{Number(data.summary.transactionCount).toLocaleString("th-TH")} บิล</strong><span>จำนวนขายรวมในช่วงเวลาที่เลือก</span></>}</div>
            <div className="dashboard-bar-chart" role="img" aria-label={owner ? "กราฟยอดขายสุทธิรายวัน" : "กราฟจำนวนบิลรายวัน"}>
              {data.dailySales.map((item, index) => {
                const value = chartValues[index] ?? 0;
                const height = value <= 0 ? 2 : Math.max(3, (value - chartMin) / barRange * 100);
                const showLabel = labelIndexes.has(index) || (data.periodDays <= 7);
                return <div className="dashboard-bar-column" key={item.date} title={`${dayLabel(item.date)} · ${owner ? money(value) : `${value} บิล`}`}>
                  <div className="dashboard-bar-track"><i style={{ height: `${Math.min(100, height)}%` }} /></div>
                  {showLabel ? <small>{dayLabel(item.date)}</small> : <small className="dashboard-hidden-label">.</small>}
                </div>;
              })}
            </div>
            {owner && <div className="dashboard-chart-footnote">กำไรขั้นต้นในช่วงนี้: <strong>{money(data.summary.grossProfitSatang)}</strong> · อัตรากำไร {Number(data.summary.grossMarginPercent ?? 0).toLocaleString("th-TH", { maximumFractionDigits: 2 })}%</div>}
          </>}
        </div>
        <div className="panel dashboard-top-products">
          <div className="panel-heading"><div><h3>สินค้าขายดี</h3><p>เรียงตามจำนวนชิ้นที่ขายในช่วงเวลาที่เลือก · ยอดขายก่อนหักคืนสินค้า</p></div></div>
          {data.topProducts.length === 0 ? <div className="table-empty">ยังไม่มีรายการขายในช่วงนี้</div> : <div className="dashboard-ranked-list">{data.topProducts.map((item, index) => <div className="dashboard-rank-row" key={`${item.productCode}-${index}`}><span className="dashboard-rank-index">{index + 1}</span><div className="dashboard-rank-main"><strong>{item.productName}</strong><small>{item.productCode}</small></div><div className="dashboard-rank-value"><strong>{Number(item.quantitySold).toLocaleString("th-TH")} ชิ้น</strong>{owner && <small>{money(item.salesExVatSatang)}</small>}</div></div>)}</div>}
        </div>
      </section>

      <section className="dashboard-lower-grid">
        <div className="panel">
          <div className="panel-heading"><div><h3>สถานะสต็อกสินค้า</h3><p>รายการที่ควรติดตามและดำเนินการ</p></div></div>
          <div className="dashboard-alert-summary"><span><b>{data.summary.lowStockCount}</b> ใกล้หมด</span><span><b>{data.summary.outOfStockCount}</b> หมดสต็อก</span><span><b>{data.summary.expiringLotCount}</b> ใกล้หมดอายุ</span><span><b>{data.summary.expiredLotCount}</b> หมดอายุ</span></div>
          {data.lowStockProducts.length === 0 ? <div className="dashboard-empty-inline">ไม่มีสินค้าต่ำกว่าระดับขั้นต่ำ</div> : <div className="dashboard-compact-list">{data.lowStockProducts.slice(0, 5).map((item) => <div className="dashboard-compact-row" key={item.productCode}><div><strong>{item.productName}</strong><small>{item.productCode}</small></div><span className={item.stockStatus === "out_of_stock" ? "text-danger" : "text-warning"}>{Number(item.availableQty).toLocaleString("th-TH")} / {Number(item.minimumStock).toLocaleString("th-TH")}</span></div>)}</div>}
        </div>
        <div className="panel">
          <div className="panel-heading"><div><h3>Lot ใกล้หมดอายุและหมดอายุแล้ว</h3><p>เฉพาะ Lot ที่ยังมีจำนวนคงเหลือ</p></div></div>
          {data.expiryLots.length === 0 ? <div className="dashboard-empty-inline">ไม่มี Lot ที่ต้องติดตาม</div> : <div className="dashboard-compact-list">{data.expiryLots.slice(0, 5).map((item, index) => <div className="dashboard-compact-row" key={`${item.productCode}-${item.lotNumber}-${index}`}><div><strong>{item.productName}</strong><small>Lot {item.lotNumber} · {Number(item.remainingQty).toLocaleString("th-TH")} ชิ้น</small></div><span className={item.expiryStatus === "expired" ? "text-danger" : "text-warning"}>{item.expiryStatus === "expired" ? "หมดอายุ" : `${Number(item.daysToExpiry)} วัน`}</span></div>)}</div>}
        </div>
      </section>

      {owner && <section className="dashboard-finance-grid">
        <div className="panel"><div className="panel-heading"><div><h3>ช่องทางรับชำระเงิน</h3><p>ยอดชำระตามช่องทางจากรายการขายในช่วงที่เลือก</p></div></div>
          {data.paymentMethods.length === 0 ? <div className="dashboard-empty-inline">ยังไม่มีข้อมูลการชำระเงิน</div> : <div className="dashboard-payment-list">{data.paymentMethods.map((item) => <div className="dashboard-payment-row" key={item.paymentMethod}><div><strong>{paymentLabel[item.paymentMethod] ?? item.paymentMethod}</strong><small>{Number(item.transactionCount).toLocaleString("th-TH")} บิล</small></div><strong>{money(item.amountSatang)}</strong><div className="dashboard-payment-track"><i style={{ width: `${paymentTotal > 0 ? Number(item.amountSatang) / paymentTotal * 100 : 0}%` }} /></div></div>)}</div>}
        </div>
        <div className="panel"><div className="panel-heading"><div><h3>ภาพรวมการจัดซื้อ</h3><p>ข้อมูลการรับสินค้าที่ Owner อนุมัติแล้ว</p></div></div>
          <div className="dashboard-purchase-stat"><span>มูลค่ารับสินค้าในช่วงนี้</span><strong>{money(data.summary.purchasingReceivedValueSatang)}</strong></div>
          <div className="dashboard-purchase-stat"><span>ใบรับสินค้าที่อนุมัติ</span><strong>{Number(data.summary.approvedReceiptCount ?? 0).toLocaleString("th-TH")} ใบ</strong></div>
          <div className="dashboard-purchase-stat"><span>PO ที่ยังเปิดอยู่</span><strong>{Number(data.summary.openPurchaseOrderCount ?? 0).toLocaleString("th-TH")} ใบ</strong></div>
          <p className="dashboard-footnote">มูลค่ารับสินค้าอ้างอิงจากจำนวนรับจริง × ต้นทุนต่อหน่วยของ Goods Receipt ที่อนุมัติแล้ว</p>
        </div>
        <div className="panel"><div className="panel-heading"><div><h3>กระแสเงินสดสุทธิ</h3><p>เงินรับจาก POS หักคืนเงิน ชำระ Supplier และค่าใช้จ่าย</p></div></div>
          <div className="dashboard-purchase-stat"><span>เงินรับจากการขาย</span><strong>{money(data.summary.cashInflowSatang)}</strong></div>
          <div className="dashboard-purchase-stat"><span>เงินจ่ายรวม</span><strong>{money(data.summary.cashOutflowSatang)}</strong></div>
          <div className="dashboard-purchase-stat"><span>กระแสเงินสดสุทธิ</span><strong className={Number(data.summary.netCashFlowSatang ?? 0) < 0 ? "text-danger" : ""}>{money(data.summary.netCashFlowSatang)}</strong></div>
          <p className="dashboard-footnote">เป็นกระแสเงินสดจากรายการที่บันทึกในระบบ ไม่ใช่ยอดเงินสดคงเหลือในบัญชีธนาคารหรือหน้าร้าน</p>
        </div>
      </section>}
      {owner && <p className="dashboard-footnote">หลักการคำนวณ: กำไรขั้นต้น = ยอดขายสุทธิไม่รวม VAT − COGS ตาม WAC · กำไรสุทธิประมาณการ = กำไรขั้นต้น − ค่าใช้จ่ายที่บันทึกแล้ว (ยังไม่แยกภาษีซื้อและภาษีเงินได้)</p>}
      <p className="dashboard-generated">อัปเดตข้อมูลล่าสุด {new Date(data.generatedAt).toLocaleString("th-TH")} · ช่วงรายงาน {data.periodDays} วัน · {health}</p>
    </>}
  </div>;
}

type FinanceCategory = { id: string; code: string; name: string };
type FinanceExpense = {
  id: string; expenseNumber: string; expenseDate: string; description: string; payee: string | null;
  amountSatang: number; paymentMethod: string; referenceNote: string | null; status: "recorded" | "voided";
  categoryId: string; categoryName: string; createdBy: string;
};
type FinanceSupplierPayment = {
  id: string; paymentDate: string; paymentMethod: string; amountSatang: number; referenceNote: string | null;
  status: "recorded" | "voided"; supplierId: string; supplierName: string; supplierCode: string | null;
  allocatedSatang: number; recordedBy: string;
};
type FinanceOverview = {
  periodDays: number; generatedAt: string;
  summary: {
    salesInflowSatang: number; refundOutflowSatang: number; supplierPaymentOutflowSatang: number;
    expenseOutflowSatang: number; cashInflowSatang: number; cashOutflowSatang: number; netCashFlowSatang: number;
    salesPaymentCount: number; refundCount: number; supplierPaymentCount: number; expenseCount: number;
  };
  expenseCategories: FinanceCategory[]; expenses: FinanceExpense[];
  supplierPayments: FinanceSupplierPayment[];
  expenseByCategory: Array<{ categoryId: string; categoryName: string; amountSatang: number; transactionCount: number }>;
  dailyCashFlow: Array<{ date: string; inflowSatang: number; outflowSatang: number; netSatang: number; movementCount: number }>;
};
type FinanceSupplier = { id: string; supplierCode: string | null; name: string; isActive: number };
type FinancePO = { id: string; poNumber: string; supplierId: string; supplierName: string; status: string; totalSatang: number };

function FinancialManagement() {
  const [days, setDays] = useState("30");
  const [tab, setTab] = useState<"cashflow" | "expenses" | "supplierPayments">("cashflow");
  const [data, setData] = useState<FinanceOverview | null>(null);
  const [suppliers, setSuppliers] = useState<FinanceSupplier[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<FinancePO[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [expenseDescription, setExpenseDescription] = useState("");
  const [expenseCategoryId, setExpenseCategoryId] = useState("");
  const [expenseDate, setExpenseDate] = useState(() => new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10));
  const [expensePayee, setExpensePayee] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [expenseMethod, setExpenseMethod] = useState("cash");
  const [expenseReference, setExpenseReference] = useState("");
  const [paymentSupplierId, setPaymentSupplierId] = useState("");
  const [paymentPOId, setPaymentPOId] = useState("");
  const [paymentDate, setPaymentDate] = useState(() => new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10));
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("bank_transfer");
  const [paymentReference, setPaymentReference] = useState("");
  const requestSequence = useRef(0);

  const money = (satang: number | null | undefined) => satang == null
    ? "—" : `฿${(Number(satang) / 100).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const paymentLabels: Record<string, string> = { cash: "เงินสด", bank_transfer: "โอนเงิน", qr_manual: "QR / พร้อมเพย์" };
  const expensePOs = purchaseOrders.filter((po) => po.supplierId === paymentSupplierId && !["draft", "cancelled"].includes(po.status));

  async function loadOverview() {
    const sequence = ++requestSequence.current;
    setLoading(true); setError("");
    try {
      const [overview, supplierResult, poResult] = await Promise.all([
        apiRequest<FinanceOverview>(`/api/finance/overview?days=${days}`, { cache: "no-store" }),
        apiRequest<{ suppliers: FinanceSupplier[] }>("/api/suppliers", { cache: "no-store" }),
        apiRequest<{ purchaseOrders: FinancePO[] }>("/api/purchase-orders?status=all", { cache: "no-store" }),
      ]);
      if (sequence === requestSequence.current) {
        setData(overview); setSuppliers(supplierResult.suppliers); setPurchaseOrders(poResult.purchaseOrders);
        if (!expenseCategoryId && overview.expenseCategories[0]) setExpenseCategoryId(overview.expenseCategories[0].id);
        if (!paymentSupplierId && supplierResult.suppliers[0]) setPaymentSupplierId(supplierResult.suppliers[0].id);
      }
    } catch (err) {
      if (sequence === requestSequence.current) setError(err instanceof Error ? err.message : "ไม่สามารถโหลดข้อมูลการเงินได้");
    } finally {
      if (sequence === requestSequence.current) setLoading(false);
    }
  }

  useEffect(() => { void loadOverview(); }, [days]);

  async function submitExpense(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setNotice("");
    const amount = Number(expenseAmount);
    if (!Number.isFinite(amount) || amount <= 0 || Math.round(amount * 100) <= 0) { setError("กรุณาระบุจำนวนเงินให้ถูกต้อง"); return; }
    setSaving(true);
    try {
      await apiRequest("/api/expenses", { method: "POST", body: JSON.stringify({
        categoryId: expenseCategoryId, expenseDate, description: expenseDescription, payee: expensePayee,
        amountSatang: Math.round(amount * 100), paymentMethod: expenseMethod, referenceNote: expenseReference,
        clientRequestId: crypto.randomUUID(),
      }) });
      setExpenseDescription(""); setExpensePayee(""); setExpenseAmount(""); setExpenseReference("");
      setNotice("บันทึกค่าใช้จ่ายแล้ว"); await loadOverview();
    } catch (err) { setError(err instanceof Error ? err.message : "บันทึกค่าใช้จ่ายไม่สำเร็จ"); }
    finally { setSaving(false); }
  }

  async function submitSupplierPayment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setNotice("");
    const amount = Number(paymentAmount);
    if (!Number.isFinite(amount) || amount <= 0 || Math.round(amount * 100) <= 0) { setError("กรุณาระบุจำนวนเงินให้ถูกต้อง"); return; }
    if (!paymentSupplierId) { setError("กรุณาเลือก Supplier"); return; }
    setSaving(true);
    try {
      await apiRequest("/api/supplier-payments", { method: "POST", body: JSON.stringify({
        supplierId: paymentSupplierId, purchaseOrderId: paymentPOId || null, paymentDate,
        paymentMethod, amountSatang: Math.round(amount * 100), referenceNote: paymentReference,
        clientRequestId: crypto.randomUUID(),
      }) });
      setPaymentAmount(""); setPaymentReference(""); setPaymentPOId("");
      setNotice("บันทึกการชำระเงิน Supplier แล้ว"); await loadOverview();
    } catch (err) { setError(err instanceof Error ? err.message : "บันทึกการชำระเงินไม่สำเร็จ"); }
    finally { setSaving(false); }
  }

  async function voidEntry(kind: "expense" | "supplier", id: string, label: string) {
    const reason = window.prompt(`ระบุเหตุผลที่ยกเลิกรายการ ${label} (อย่างน้อย 3 ตัวอักษร)`);
    if (reason === null) return;
    if (reason.trim().length < 3) { setError("กรุณาระบุเหตุผลอย่างน้อย 3 ตัวอักษร"); return; }
    setError(""); setNotice(""); setSaving(true);
    try {
      const endpoint = kind === "expense" ? `/api/expenses/${id}/void` : `/api/supplier-payments/${id}/void`;
      await apiRequest(endpoint, { method: "POST", body: JSON.stringify({ reason }) });
      setNotice("ยกเลิกรายการแล้ว โดยเก็บประวัติเดิมไว้"); await loadOverview();
    } catch (err) { setError(err instanceof Error ? err.message : "ยกเลิกรายการไม่สำเร็จ"); }
    finally { setSaving(false); }
  }

  function exportExpenses() {
    if (!data) return;
    downloadCsv(`expenses-${days}days-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["เลขที่ค่าใช้จ่าย", "วันที่", "หมวดหมู่", "รายละเอียด", "ผู้รับเงิน", "จำนวนเงิน (บาท)", "วิธีชำระ", "อ้างอิง", "สถานะ", "ผู้บันทึก"],
      ...data.expenses.map((row) => [row.expenseNumber, row.expenseDate, row.categoryName, row.description, row.payee ?? "", (row.amountSatang / 100).toFixed(2), paymentLabels[row.paymentMethod] ?? row.paymentMethod, row.referenceNote ?? "", row.status === "recorded" ? "บันทึกแล้ว" : "ยกเลิก", row.createdBy]),
    ]);
  }
  function exportSupplierPayments() {
    if (!data) return;
    downloadCsv(`supplier-payments-${days}days-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["วันที่", "Supplier", "รหัส Supplier", "จำนวนเงิน (บาท)", "วิธีชำระ", "อ้างอิง", "จัดสรร PO (บาท)", "สถานะ", "ผู้บันทึก"],
      ...data.supplierPayments.map((row) => [row.paymentDate, row.supplierName, row.supplierCode ?? "", (row.amountSatang / 100).toFixed(2), paymentLabels[row.paymentMethod] ?? row.paymentMethod, row.referenceNote ?? "", (Number(row.allocatedSatang) / 100).toFixed(2), row.status === "recorded" ? "บันทึกแล้ว" : "ยกเลิก", row.recordedBy]),
    ]);
  }

  return <div className="finance-layout">
    <section className="panel finance-toolbar">
      <div><strong>ค่าใช้จ่ายและกระแสเงินสด</strong><p>บันทึกค่าใช้จ่ายและเงินชำระ Supplier พร้อมสรุปเงินรับ–จ่ายจากธุรกรรมจริง</p></div>
      <div className="finance-toolbar-actions">
        <label>ช่วงเวลา<select value={days} onChange={(event) => setDays(event.target.value)}><option value="7">7 วัน</option><option value="30">30 วัน</option><option value="90">90 วัน</option><option value="365">365 วัน</option></select></label>
        <button className="select-button" type="button" onClick={() => void loadOverview()} disabled={loading}>{loading ? "กำลังรีเฟรช..." : "↻ รีเฟรช"}</button>
      </div>
    </section>
    <div className="finance-updated" role="status">{data ? `ข้อมูลล่าสุด ${new Date(data.generatedAt).toLocaleString("th-TH")} · ช่วง ${data.periodDays} วัน` : "กำลังโหลดข้อมูล"}</div>
    {error && <div className="form-error" role="alert">{error}</div>}
    {notice && <div className="success-notice" role="status">{notice}</div>}
    {data && <>
      <section className="stats-grid finance-kpis">
        <Stat title="เงินรับจากการขาย" value={money(data.summary.salesInflowSatang)} note={`${data.summary.salesPaymentCount} รายการชำระ`} icon="↗" />
        <Stat title="คืนเงินลูกค้า" value={money(data.summary.refundOutflowSatang)} note={`${data.summary.refundCount} รายการอนุมัติ`} icon="↩" />
        <Stat title="จ่าย Supplier" value={money(data.summary.supplierPaymentOutflowSatang)} note={`${data.summary.supplierPaymentCount} รายการ`} icon="⇧" />
        <Stat title="ค่าใช้จ่ายร้าน" value={money(data.summary.expenseOutflowSatang)} note={`${data.summary.expenseCount} รายการ`} icon="฿" />
        <Stat title="กระแสเงินสดสุทธิ" value={money(data.summary.netCashFlowSatang)} note="เงินรับ − เงินจ่ายในช่วงที่เลือก" icon="∑" />
      </section>
      <div className="finance-tabs" role="tablist" aria-label="เมนูการเงิน">
        <button type="button" role="tab" aria-selected={tab === "cashflow"} className={tab === "cashflow" ? "active" : ""} onClick={() => setTab("cashflow")}>กระแสเงินสด</button>
        <button type="button" role="tab" aria-selected={tab === "expenses"} className={tab === "expenses" ? "active" : ""} onClick={() => setTab("expenses")}>ค่าใช้จ่าย</button>
        <button type="button" role="tab" aria-selected={tab === "supplierPayments"} className={tab === "supplierPayments" ? "active" : ""} onClick={() => setTab("supplierPayments")}>ชำระเงิน Supplier</button>
      </div>
      {tab === "cashflow" && <>
        <section className="panel">
          <div className="panel-heading"><div><h3>ภาพรวมกระแสเงินสด</h3><p>เงินรับจากการชำระ POS หักเงินคืนลูกค้า ค่าใช้จ่าย และการชำระ Supplier</p></div></div>
          <div className="finance-cashflow-grid">
            <div><span>เงินรับรวม</span><strong className="finance-positive">{money(data.summary.cashInflowSatang)}</strong></div>
            <div><span>เงินจ่ายรวม</span><strong>{money(data.summary.cashOutflowSatang)}</strong></div>
            <div><span>เงินสดสุทธิในช่วงเวลา</span><strong className={data.summary.netCashFlowSatang < 0 ? "text-danger" : "finance-positive"}>{money(data.summary.netCashFlowSatang)}</strong></div>
          </div>
          <p className="finance-footnote">ตัวเลขนี้เป็นกระแสเงินสดจากรายการที่บันทึกในระบบ ไม่ใช่ยอดเงินสดคงเหลือในลิ้นชักหรือยอดเงินในบัญชีธนาคาร และยังไม่รวมยอดหนี้ Supplier ที่ยังไม่ได้ชำระ</p>
        </section>
        <section className="panel">
          <div className="panel-heading"><div><h3>กระแสเงินสดรายวัน</h3><p>แสดงเงินรับ เงินจ่าย และเงินสุทธิรายวัน</p></div></div>
          {data.dailyCashFlow.length === 0 ? <div className="table-empty">ไม่มีข้อมูลกระแสเงินสดในช่วงนี้</div> : <div className="staff-table-wrap"><table className="staff-table finance-table"><thead><tr><th>วันที่</th><th>เงินรับ</th><th>เงินจ่าย</th><th>เงินสุทธิ</th><th>รายการ</th></tr></thead><tbody>{data.dailyCashFlow.filter((row) => row.movementCount > 0).slice().reverse().map((row) => <tr key={row.date}><td>{new Date(`${row.date}T12:00:00+07:00`).toLocaleDateString("th-TH")}</td><td className="finance-positive">{money(row.inflowSatang)}</td><td>{money(row.outflowSatang)}</td><td className={row.netSatang < 0 ? "text-danger" : "finance-positive"}><strong>{money(row.netSatang)}</strong></td><td>{row.movementCount}</td></tr>)}</tbody></table></div>}
        </section>
        <section className="panel">
          <div className="panel-heading"><div><h3>ค่าใช้จ่ายแยกตามหมวดหมู่</h3><p>เฉพาะรายการที่ยังมีสถานะบันทึกแล้ว</p></div></div>
          {data.expenseByCategory.filter((row) => row.amountSatang > 0).length === 0 ? <div className="table-empty">ยังไม่มีค่าใช้จ่ายในช่วงนี้</div> : <div className="finance-category-list">{data.expenseByCategory.filter((row) => row.amountSatang > 0).map((row) => <div className="finance-category-row" key={row.categoryId}><div><strong>{row.categoryName}</strong><small>{row.transactionCount} รายการ</small></div><strong>{money(row.amountSatang)}</strong></div>)}</div>}
        </section>
      </>}
      {tab === "expenses" && <>
        <section className="panel">
          <div className="panel-heading"><div><h3>บันทึกค่าใช้จ่าย</h3><p>บันทึกเมื่อมีการจ่ายเงินจริง · จำนวนเงินเป็นยอดที่จ่ายรวมแล้ว</p></div></div>
          <form className="finance-form" onSubmit={submitExpense}>
            <label>วันที่จ่าย<input type="date" value={expenseDate} onChange={(event) => setExpenseDate(event.target.value)} required /></label>
            <label>หมวดหมู่<select value={expenseCategoryId} onChange={(event) => setExpenseCategoryId(event.target.value)} required><option value="">เลือกหมวดหมู่</option>{data.expenseCategories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label className="finance-wide">รายละเอียด<input value={expenseDescription} onChange={(event) => setExpenseDescription(event.target.value)} minLength={2} maxLength={180} placeholder="เช่น ค่าไฟประจำเดือน" required /></label>
            <label>ผู้รับเงิน / ร้านค้า<input value={expensePayee} onChange={(event) => setExpensePayee(event.target.value)} maxLength={120} placeholder="ไม่บังคับ" /></label>
            <label>จำนวนเงิน (บาท)<input type="number" min="0.01" max="1000000000" step="0.01" value={expenseAmount} onChange={(event) => setExpenseAmount(event.target.value)} placeholder="0.00" required /></label>
            <label>วิธีชำระ<select value={expenseMethod} onChange={(event) => setExpenseMethod(event.target.value)}><option value="cash">เงินสด</option><option value="bank_transfer">โอนเงิน</option><option value="qr_manual">QR / พร้อมเพย์</option></select></label>
            <label>เลขอ้างอิง<input value={expenseReference} onChange={(event) => setExpenseReference(event.target.value)} maxLength={160} placeholder="ไม่บังคับ" /></label>
            <div className="finance-form-actions"><button className="primary-button" type="submit" disabled={saving}>{saving ? "กำลังบันทึก..." : "บันทึกค่าใช้จ่าย"}</button></div>
          </form>
        </section>
        <section className="panel">
          <div className="panel-heading"><div><h3>ประวัติค่าใช้จ่าย</h3><p>แสดงไม่เกิน 100 รายการในช่วงเวลาที่เลือก · ยกเลิกได้โดยเก็บประวัติไว้</p></div><button className="select-button" type="button" onClick={exportExpenses}>↓ ส่งออก CSV</button></div>
          {data.expenses.length === 0 ? <div className="table-empty">ยังไม่มีรายการค่าใช้จ่ายในช่วงนี้</div> : <div className="staff-table-wrap"><table className="staff-table finance-table"><thead><tr><th>วันที่ / เลขที่</th><th>หมวดหมู่ / รายละเอียด</th><th>ผู้รับเงิน</th><th>วิธีชำระ</th><th>จำนวนเงิน</th><th>สถานะ</th><th>จัดการ</th></tr></thead><tbody>{data.expenses.map((row) => <tr key={row.id}><td><strong>{row.expenseNumber}</strong><small>{row.expenseDate}</small></td><td><strong>{row.categoryName}</strong><small>{row.description}</small></td><td>{row.payee || "—"}</td><td>{paymentLabels[row.paymentMethod] ?? row.paymentMethod}</td><td><strong>{money(row.amountSatang)}</strong></td><td><span className={`staff-status ${row.status === "recorded" ? "is-active" : "is-inactive"}`}>{row.status === "recorded" ? "บันทึกแล้ว" : "ยกเลิก"}</span></td><td>{row.status === "recorded" && <button className="small-button danger-button" type="button" disabled={saving} onClick={() => void voidEntry("expense", row.id, row.expenseNumber)}>ยกเลิก</button>}</td></tr>)}</tbody></table></div>}
        </section>
      </>}
      {tab === "supplierPayments" && <>
        <section className="panel">
          <div className="panel-heading"><div><h3>บันทึกการชำระเงิน Supplier</h3><p>บันทึกเงินที่จ่ายจริง · สามารถระบุ PO เพื่อจัดสรรยอดชำระได้</p></div></div>
          <form className="finance-form" onSubmit={submitSupplierPayment}>
            <label>วันที่จ่าย<input type="date" value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} required /></label>
            <label>Supplier<select value={paymentSupplierId} onChange={(event) => { setPaymentSupplierId(event.target.value); setPaymentPOId(""); }} required><option value="">เลือก Supplier</option>{suppliers.map((item) => <option key={item.id} value={item.id}>{item.supplierCode ? `${item.supplierCode} · ` : ""}{item.name}</option>)}</select></label>
            <label className="finance-wide">จัดสรรให้ PO (ไม่บังคับ)<select value={paymentPOId} onChange={(event) => setPaymentPOId(event.target.value)}><option value="">ไม่ระบุ PO / เงินล่วงหน้า</option>{expensePOs.map((po) => <option key={po.id} value={po.id}>{po.poNumber} · {po.supplierName} · {money(po.totalSatang)}</option>)}</select></label>
            <label>จำนวนเงิน (บาท)<input type="number" min="0.01" max="1000000000" step="0.01" value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)} placeholder="0.00" required /></label>
            <label>วิธีชำระ<select value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)}><option value="bank_transfer">โอนเงิน</option><option value="cash">เงินสด</option></select></label>
            <label className="finance-wide">เลขอ้างอิง / หมายเหตุ<input value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} maxLength={160} placeholder="เลขที่โอน / รายละเอียด" /></label>
            <div className="finance-form-actions"><button className="primary-button" type="submit" disabled={saving || suppliers.length === 0}>{saving ? "กำลังบันทึก..." : "บันทึกการชำระ Supplier"}</button></div>
          </form>
        </section>
        <section className="panel">
          <div className="panel-heading"><div><h3>ประวัติการชำระเงิน Supplier</h3><p>แสดงไม่เกิน 100 รายการในช่วงเวลาที่เลือก</p></div><button className="select-button" type="button" onClick={exportSupplierPayments}>↓ ส่งออก CSV</button></div>
          {data.supplierPayments.length === 0 ? <div className="table-empty">ยังไม่มีรายการชำระเงิน Supplier ในช่วงนี้</div> : <div className="staff-table-wrap"><table className="staff-table finance-table"><thead><tr><th>วันที่</th><th>Supplier</th><th>จำนวนเงิน</th><th>วิธีชำระ</th><th>จัดสรร PO</th><th>สถานะ</th><th>จัดการ</th></tr></thead><tbody>{data.supplierPayments.map((row) => <tr key={row.id}><td>{row.paymentDate}</td><td><strong>{row.supplierName}</strong><small>{row.supplierCode || ""}</small></td><td><strong>{money(row.amountSatang)}</strong></td><td>{paymentLabels[row.paymentMethod] ?? row.paymentMethod}</td><td>{money(Number(row.allocatedSatang))}</td><td><span className={`staff-status ${row.status === "recorded" ? "is-active" : "is-inactive"}`}>{row.status === "recorded" ? "บันทึกแล้ว" : "ยกเลิก"}</span></td><td>{row.status === "recorded" && <button className="small-button danger-button" type="button" disabled={saving} onClick={() => void voidEntry("supplier", row.id, row.supplierName)}>ยกเลิก</button>}</td></tr>)}</tbody></table></div>}
        </section>
      </>}
    </>}
    <p className="finance-footnote">หมายเหตุ: รายการที่บันทึกถือว่าจ่ายแล้วในวันที่ระบุ การแก้ไขรายการใช้วิธียกเลิกพร้อมเหตุผลแทนการลบ ระบบยังไม่ติดตามยอดหนี้ค้างชำระหรือยอดเงินสดคงเหลือจริง และยังไม่แยกภาษีซื้อจากค่าใช้จ่าย</p>
  </div>;
}


type AccountingAccount = {
  id: string; accountName: string; accountType: "cash" | "bank" | "e_wallet"; accountCode: string;
  openingBalanceDate: string; bankName: string | null; accountNumberMasked: string | null; note: string | null;
  isActive: number; balanceSatang: number; mappedMethods: string[];
};
type AccountingOverview = {
  generatedAt: string; fromDate: string; toDate: string;
  chartOfAccounts: Array<{ id: string; accountCode: string; accountName: string; accountType: string; normalBalance: string; parentId: string | null; allowPosting: number }>;
  accounts: AccountingAccount[];
  journalEntries: Array<{ id: string; entryNumber: string; entryDate: string; memo: string; sourceType: string; originType: string | null; originId: string | null; relatedEntityId: string | null; reversesEntryId: string | null; status: string; createdBy: string; totalDebitSatang: number; totalCreditSatang: number }>;
  reconciliations: Array<{ id: string; statementDate: string; statementBalanceSatang: number; bookBalanceSatang: number; differenceSatang: number; status: string; note: string | null; accountName: string; createdBy: string }>;
  supplierPayables: Array<{ supplierId: string; supplierCode: string | null; supplierName: string; receivedSatang: number; allocatedPaidSatang: number; payableSatang: number; advanceSatang: number }>;
  summary: { grossRevenueSatang: number; refundExVatSatang: number; netRevenueExVatSatang: number; cogsSatang: number; grossProfitSatang: number; operatingExpenseSatang: number; netProfitSatang: number; saleCount: number; returnCount: number; expenseCount: number; accountsPayableSatang: number; accountsReceivableSatang: number };
};
type GeneralLedgerData = {
  account: { id: string; accountCode: string; accountName: string; accountType: string; normalBalance: "debit" | "credit" };
  fromDate: string; toDate: string; openingBalanceSatang: number; totalDebitSatang: number; totalCreditSatang: number;
  closingBalanceSatang: number; generatedAt: string;
  rows: Array<{ journalEntryId: string; entryNumber: string; entryDate: string; memo: string; originType: string | null; originId: string | null; reversesEntryId: string | null; lineNumber: number; description: string | null; debitSatang: number; creditSatang: number; runningBalanceSatang: number }>;
};

function FinancialAccounting() {
  const localToday = () => new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const [fromDate, setFromDate] = useState(() => new Date(Date.now() + 7 * 60 * 60 * 1000 - 29 * 86_400_000).toISOString().slice(0, 10));
  const [toDate, setToDate] = useState(localToday);
  const [data, setData] = useState<AccountingOverview | null>(null);
  const [tab, setTab] = useState<"accounts" | "transfers" | "reconcile" | "reports" | "ledger">("accounts");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [accountName, setAccountName] = useState("");
  const [accountType, setAccountType] = useState<"cash" | "bank" | "e_wallet">("cash");
  const [openingDate, setOpeningDate] = useState(localToday);
  const [openingBalance, setOpeningBalance] = useState("0.00");
  const [bankName, setBankName] = useState("");
  const [accountLast4, setAccountLast4] = useState("");
  const [accountNote, setAccountNote] = useState("");
  const [mapCash, setMapCash] = useState(true);
  const [mapTransfer, setMapTransfer] = useState(false);
  const [mapQr, setMapQr] = useState(false);

  const [transferDate, setTransferDate] = useState(localToday);
  const [fromAccountId, setFromAccountId] = useState("");
  const [toAccountId, setToAccountId] = useState("");
  const [transferAmount, setTransferAmount] = useState("");
  const [transferMemo, setTransferMemo] = useState("โอนเงินระหว่างบัญชี");

  const [reconcileAccountId, setReconcileAccountId] = useState("");
  const [statementDate, setStatementDate] = useState(localToday);
  const [statementBalance, setStatementBalance] = useState("");
  const [reconcileNote, setReconcileNote] = useState("");
  const [lastReconcileResult, setLastReconcileResult] = useState<{ bookBalanceSatang: number; statementBalanceSatang: number; differenceSatang: number; status: string } | null>(null);
  const [ledgerAccountCode, setLedgerAccountCode] = useState("1101");
  const [ledgerData, setLedgerData] = useState<GeneralLedgerData | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState("");
  const requestSequence = useRef(0);

  const money = (satang: number | null | undefined) => satang == null
    ? "—" : `฿${(Number(satang) / 100).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const accountTypeLabels: Record<string, string> = { cash: "เงินสด", bank: "ธนาคาร", e_wallet: "Wallet / QR" };
  const accountTypeBadge: Record<string, string> = { cash: "is-active", bank: "is-neutral", e_wallet: "is-warning" };
  const methodLabels: Record<string, string> = { cash: "เงินสด", bank_transfer: "โอนเงิน", qr_manual: "QR / พร้อมเพย์" };

  async function loadAccounting() {
    const sequence = ++requestSequence.current;
    setLoading(true); setError("");
    try {
      const result = await apiRequest<AccountingOverview>(`/api/accounting/overview?fromDate=${encodeURIComponent(fromDate)}&toDate=${encodeURIComponent(toDate)}`, { cache: "no-store" });
      if (sequence === requestSequence.current) {
        setData(result);
        if (!reconcileAccountId && result.accounts.find((account) => account.isActive)) setReconcileAccountId(result.accounts.find((account) => account.isActive)!.id);
        if (!fromAccountId && result.accounts.find((account) => account.isActive)) setFromAccountId(result.accounts.find((account) => account.isActive)!.id);
        if (!toAccountId && result.accounts.find((account) => account.isActive && account.id !== result.accounts.find((item) => item.isActive)?.id)) {
          setToAccountId(result.accounts.find((account) => account.isActive && account.id !== result.accounts.find((item) => item.isActive)?.id)!.id);
        }
      }
    } catch (err) { if (sequence === requestSequence.current) setError(err instanceof Error ? err.message : "โหลดข้อมูลบัญชีไม่สำเร็จ"); }
    finally { if (sequence === requestSequence.current) setLoading(false); }
  }

  useEffect(() => { void loadAccounting(); }, [fromDate, toDate]);

  async function loadGeneralLedger() {
    if (!ledgerAccountCode) return;
    setLedgerLoading(true); setLedgerError("");
    try {
      const result = await apiRequest<GeneralLedgerData>(`/api/accounting/general-ledger?accountCode=${encodeURIComponent(ledgerAccountCode)}&fromDate=${encodeURIComponent(fromDate)}&toDate=${encodeURIComponent(toDate)}`, { cache: "no-store" });
      setLedgerData(result);
    } catch (err) { setLedgerError(err instanceof Error ? err.message : "โหลดบัญชีแยกประเภทไม่สำเร็จ"); }
    finally { setLedgerLoading(false); }
  }

  async function submitAccount(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    const methods = [mapCash ? "cash" : null, mapTransfer ? "bank_transfer" : null, mapQr ? "qr_manual" : null].filter(Boolean);
    try {
      await apiRequest("/api/accounting/accounts", { method: "POST", body: JSON.stringify({
        accountName, accountType, openingBalanceDate: openingDate,
        openingBalanceSatang: Math.round(Number(openingBalance || 0) * 100), bankName, accountNumberMasked: accountLast4,
        note: accountNote, paymentMethods: methods,
      }) });
      setAccountName(""); setOpeningBalance("0.00"); setBankName(""); setAccountLast4(""); setAccountNote("");
      setNotice("สร้างบัญชีและบันทึกยอดยกมาแล้ว"); await loadAccounting();
    } catch (err) { setError(err instanceof Error ? err.message : "สร้างบัญชีไม่สำเร็จ"); }
    finally { setSaving(false); }
  }

  async function submitTransfer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      await apiRequest("/api/accounting/transfers", { method: "POST", body: JSON.stringify({
        transferDate, fromAccountId, toAccountId, amountSatang: Math.round(Number(transferAmount || 0) * 100), memo: transferMemo,
      }) });
      setTransferAmount(""); setNotice("บันทึกการโอนเงินและรายการบัญชีคู่แล้ว"); await loadAccounting();
    } catch (err) { setError(err instanceof Error ? err.message : "บันทึกการโอนไม่สำเร็จ"); }
    finally { setSaving(false); }
  }

  async function submitReconciliation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError(""); setNotice(""); setLastReconcileResult(null);
    try {
      const result = await apiRequest<{ success: boolean; bookBalanceSatang: number; statementBalanceSatang: number; differenceSatang: number; status: string }>("/api/accounting/reconciliations", {
        method: "POST", body: JSON.stringify({ accountId: reconcileAccountId, statementDate, statementBalanceSatang: Math.round(Number(statementBalance || 0) * 100), note: reconcileNote }),
      });
      setLastReconcileResult(result); setReconcileNote("");
      setNotice(result.status === "matched" ? "กระทบยอดตรงกัน" : "บันทึกยอดแล้ว แต่พบผลต่างที่ต้องตรวจสอบ");
      await loadAccounting();
    } catch (err) { setError(err instanceof Error ? err.message : "บันทึกการกระทบยอดไม่สำเร็จ"); }
    finally { setSaving(false); }
  }

  const activeAccounts = (data?.accounts ?? []).filter((account) => account.isActive === 1);
  const selectedFrom = activeAccounts.find((account) => account.id === fromAccountId);
  const transferNumeric = Number(transferAmount || 0);
  const transferInsufficient = !!selectedFrom && Math.round(transferNumeric * 100) > selectedFrom.balanceSatang;

  return <div className="accounting-page">
    <section className="panel accounting-toolbar">
      <div><h3>การเงินและบัญชี</h3><p>จัดการบัญชีเงินสด/ธนาคาร ยอดยกมา รายการบัญชีคู่ กระทบยอด และรายงานทางการเงิน</p></div>
      <div className="accounting-period"><label>จากวันที่<input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} /></label><label>ถึงวันที่<input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} /></label><button type="button" className="select-button" onClick={() => void loadAccounting()} disabled={loading}>↻ {loading ? "กำลังโหลด..." : "รีเฟรช"}</button></div>
    </section>
    {error && <div className="form-error" role="alert">{error}</div>}{notice && <div className="form-success" role="status">{notice}</div>}
    {lastReconcileResult && <div className={`accounting-reconcile-result ${lastReconcileResult.status === "matched" ? "matched" : "difference"}`}>
      <strong>{lastReconcileResult.status === "matched" ? "ยอด Statement ตรงกับบัญชี" : "พบผลต่างระหว่าง Statement กับบัญชี"}</strong>
      <span>ยอดตาม Statement {money(lastReconcileResult.statementBalanceSatang)} · ยอดตามบัญชี {money(lastReconcileResult.bookBalanceSatang)} · ผลต่าง {money(lastReconcileResult.differenceSatang)}</span>
    </div>}
    <section className="stats-grid accounting-kpis">
      <Stat title="บัญชีที่เปิดใช้งาน" value={String(activeAccounts.length)} note="เงินสด ธนาคาร และ Wallet" icon="▤" />
      <Stat title="ยอดเจ้าหนี้ Supplier" value={money(data?.summary.accountsPayableSatang)} note="คำนวณจากรับสินค้าจริง หักยอดชำระที่จัดสรร" icon="↓" />
      <Stat title="ยอดลูกหนี้การค้า" value="฿0.00" note="ยังไม่เปิดขายเชื่อใน POS" icon="↑" />
      <Stat title="กำไรสุทธิประมาณการ" value={money(data?.summary.netProfitSatang)} note="ตามงวดรายงานที่เลือก" icon="฿" />
    </section>
    <div className="accounting-tabs" role="tablist">
      <button type="button" role="tab" aria-selected={tab === "accounts"} className={tab === "accounts" ? "active" : ""} onClick={() => setTab("accounts")}>บัญชีเงินสด / ธนาคาร</button>
      <button type="button" role="tab" aria-selected={tab === "transfers"} className={tab === "transfers" ? "active" : ""} onClick={() => setTab("transfers")}>โอนเงินระหว่างบัญชี</button>
      <button type="button" role="tab" aria-selected={tab === "reconcile"} className={tab === "reconcile" ? "active" : ""} onClick={() => setTab("reconcile")}>กระทบยอด Statement</button>
      <button type="button" role="tab" aria-selected={tab === "reports"} className={tab === "reports" ? "active" : ""} onClick={() => setTab("reports")}>รายงาน / ผังบัญชี</button>
      <button type="button" role="tab" aria-selected={tab === "ledger"} className={tab === "ledger" ? "active" : ""} onClick={() => { setTab("ledger"); setLedgerData(null); }}>บัญชีแยกประเภท</button>
    </div>
    {loading && !data ? <div className="panel"><div className="table-empty">กำลังโหลดข้อมูลบัญชี...</div></div> : data && <>
      {tab === "accounts" && <>
        <section className="panel">
          <div className="panel-heading"><div><h3>เพิ่มบัญชีเงินสด / ธนาคาร</h3><p>ระบุยอดยกมา ณ ต้นวันที่เลือก และผูกช่องทางรับ/จ่ายเงินสำหรับคำนวณยอดคงเหลือ</p></div></div>
          <form className="finance-form accounting-form" onSubmit={submitAccount}>
            <label>ชื่อบัญชี<input value={accountName} onChange={(event) => setAccountName(event.target.value)} minLength={2} maxLength={100} placeholder="เช่น เงินสดหน้าร้าน / ธนาคารหลัก" required /></label>
            <label>ประเภทบัญชี<select value={accountType} onChange={(event) => {
              const nextType = event.target.value as "cash" | "bank" | "e_wallet";
              setAccountType(nextType);
              setMapCash(nextType === "cash"); setMapTransfer(nextType === "bank"); setMapQr(nextType === "e_wallet");
            }}><option value="cash">เงินสด</option><option value="bank">ธนาคาร</option><option value="e_wallet">Wallet / QR</option></select></label>
            <label>วันที่เริ่มต้นยอดยกมา<input type="date" value={openingDate} onChange={(event) => setOpeningDate(event.target.value)} required /></label>
            <label>ยอดยกมา (บาท)<input type="number" min="0" max="1000000000" step="0.01" value={openingBalance} onChange={(event) => setOpeningBalance(event.target.value)} required /></label>
            {accountType === "bank" && <><label>ชื่อธนาคาร<input value={bankName} onChange={(event) => setBankName(event.target.value)} maxLength={100} placeholder="เช่น ธนาคาร..." required /></label><label>เลขบัญชี (ระบุเฉพาะเลขท้าย/ข้อมูลปกปิด)<input value={accountLast4} onChange={(event) => setAccountLast4(event.target.value)} maxLength={32} placeholder="เช่น xxx-x-12345-x" /></label></>}
            <label className="finance-wide">หมายเหตุ<input value={accountNote} onChange={(event) => setAccountNote(event.target.value)} maxLength={180} placeholder="ไม่บังคับ" /></label>
            <div className="accounting-method-map finance-wide"><strong>ผูกช่องทางธุรกรรมกับบัญชีนี้</strong><div className="accounting-checks">
              <label><input type="checkbox" checked={mapCash} onChange={(event) => setMapCash(event.target.checked)} /> เงินสด</label>
              <label><input type="checkbox" checked={mapTransfer} onChange={(event) => setMapTransfer(event.target.checked)} /> โอนเงิน</label>
              <label><input type="checkbox" checked={mapQr} onChange={(event) => setMapQr(event.target.checked)} /> QR / พร้อมเพย์</label>
            </div><small>แต่ละช่องทางผูกได้เพียงบัญชีเดียว การเปลี่ยนการผูกหลังมีธุรกรรมต้องตรวจสอบผลย้อนหลัง</small></div>
            <div className="finance-form-actions"><button className="primary-button" type="submit" disabled={saving}>{saving ? "กำลังบันทึก..." : "สร้างบัญชีและบันทึกยอดยกมา"}</button></div>
          </form>
        </section>
        <section className="panel">
          <div className="panel-heading"><div><h3>บัญชีที่ใช้งาน</h3><p>ยอดคงเหลือคำนวณจากยอดยกมา + รายการรับจ่ายที่ผูกช่องทาง + การโอนภายใน</p></div></div>
          {data.accounts.length === 0 ? <div className="table-empty">ยังไม่มีบัญชี กรุณาสร้างบัญชีเงินสดหรือธนาคารก่อน</div> : <div className="staff-table-wrap"><table className="staff-table finance-table"><thead><tr><th>บัญชี</th><th>ประเภท</th><th>ช่องทาง</th><th>วันที่เริ่มต้น</th><th>ยอดคงเหลือ</th><th>สถานะ</th></tr></thead><tbody>{data.accounts.map((account) => <tr key={account.id}><td><strong>{account.accountName}</strong><small>{account.bankName || account.accountNumberMasked || account.accountCode}</small></td><td><span className={`staff-status ${accountTypeBadge[account.accountType]}`}>{accountTypeLabels[account.accountType]}</span></td><td>{account.mappedMethods.length ? account.mappedMethods.map((method) => methodLabels[method] ?? method).join(", ") : "ยังไม่ผูกช่องทาง"}</td><td>{account.openingBalanceDate}</td><td><strong className={account.balanceSatang < 0 ? "text-danger" : "finance-positive"}>{money(account.balanceSatang)}</strong></td><td>{account.isActive === 1 ? "ใช้งาน" : "ปิดใช้งาน"}</td></tr>)}</tbody></table></div>}
        </section>
      </>}
      {tab === "transfers" && <>
        <section className="panel">
          <div className="panel-heading"><div><h3>โอนเงินระหว่างบัญชี</h3><p>บันทึกเป็นรายการบัญชีคู่: เดบิตบัญชีปลายทาง และเครดิตบัญชีต้นทาง ไม่ถือเป็นรายได้หรือค่าใช้จ่าย</p></div></div>
          {activeAccounts.length < 2 ? <div className="notice-box"><strong>ต้องมีบัญชีอย่างน้อย 2 บัญชี</strong><span>สร้างบัญชีเงินสดและบัญชีธนาคารก่อนจึงจะโอนเงินระหว่างบัญชีได้</span></div> : <form className="finance-form accounting-form" onSubmit={submitTransfer}>
            <label>วันที่โอน<input type="date" value={transferDate} onChange={(event) => setTransferDate(event.target.value)} required /></label>
            <label>บัญชีต้นทาง<select value={fromAccountId} onChange={(event) => setFromAccountId(event.target.value)} required><option value="">เลือกบัญชีต้นทาง</option>{activeAccounts.map((account) => <option key={account.id} value={account.id}>{account.accountName} · {money(account.balanceSatang)}</option>)}</select></label>
            <label>บัญชีปลายทาง<select value={toAccountId} onChange={(event) => setToAccountId(event.target.value)} required><option value="">เลือกบัญชีปลายทาง</option>{activeAccounts.filter((account) => account.id !== fromAccountId).map((account) => <option key={account.id} value={account.id}>{account.accountName}</option>)}</select></label>
            <label>จำนวนเงิน (บาท)<input type="number" min="0.01" max="1000000000" step="0.01" value={transferAmount} onChange={(event) => setTransferAmount(event.target.value)} required /></label>
            <label className="finance-wide">รายละเอียด<input value={transferMemo} onChange={(event) => setTransferMemo(event.target.value)} maxLength={180} minLength={2} required /></label>
            {transferInsufficient && <div className="form-error finance-wide">จำนวนเงินโอนมากกว่ายอดคงเหลือที่แสดงในบัญชีต้นทาง โปรดตรวจสอบก่อนบันทึก</div>}
            <div className="finance-form-actions"><button className="primary-button" type="submit" disabled={saving || !fromAccountId || !toAccountId || fromAccountId === toAccountId || transferInsufficient}>{saving ? "กำลังบันทึก..." : "บันทึกการโอน"}</button></div>
          </form>}
        </section>
        <section className="panel"><div className="panel-heading"><div><h3>รายการบัญชีคู่ล่าสุด</h3><p>รายการบัญชีคู่ที่บันทึกอัตโนมัติจากธุรกรรมและรายการเปิดยอด/โอนเงิน</p></div></div>
          {data.journalEntries.length === 0 ? <div className="table-empty">ยังไม่มีรายการบัญชีคู่</div> : <div className="staff-table-wrap"><table className="staff-table finance-table"><thead><tr><th>เลขที่รายการ / วันที่</th><th>ประเภท</th><th>รายละเอียด</th><th>เดบิต</th><th>เครดิต</th><th>ผู้บันทึก</th></tr></thead><tbody>{data.journalEntries.map((entry) => <tr key={entry.id}><td><strong>{entry.entryNumber}</strong><small>{entry.entryDate}</small></td><td>{entry.originType === "sale" ? "ขายสินค้า" : entry.originType === "sales_return" ? "คืนสินค้า" : entry.originType === "goods_receipt" ? "รับสินค้า" : entry.originType === "expense" ? "ค่าใช้จ่าย" : entry.originType === "expense_void" ? "ยกเลิกค่าใช้จ่าย" : entry.originType === "supplier_payment" ? "ชำระ Supplier" : entry.originType === "supplier_payment_void" ? "ยกเลิกชำระ Supplier" : entry.originType === "opening_balance_import" ? "ยอดยกมาจากธุรกรรมเดิม" : entry.sourceType === "opening_balance" ? "ยอดยกมา" : entry.sourceType === "account_transfer" ? "โอนภายใน" : entry.sourceType}</td><td>{entry.memo}</td><td>{money(entry.totalDebitSatang)}</td><td>{money(entry.totalCreditSatang)}</td><td>{entry.createdBy}</td></tr>)}</tbody></table></div>}
        </section>
      </>}
      {tab === "reconcile" && <>
        <section className="panel"><div className="panel-heading"><div><h3>บันทึกยอดกระทบยอด</h3><p>เปรียบเทียบยอดตาม Bank Statement / การนับเงินสด กับยอดตามบัญชีในระบบ ณ วันที่เลือก</p></div></div>
          {activeAccounts.length === 0 ? <div className="table-empty">กรุณาสร้างบัญชีเงินสดหรือธนาคารก่อน</div> : <form className="finance-form accounting-form" onSubmit={submitReconciliation}>
            <label>บัญชี<select value={reconcileAccountId} onChange={(event) => setReconcileAccountId(event.target.value)} required><option value="">เลือกบัญชี</option>{activeAccounts.map((account) => <option key={account.id} value={account.id}>{account.accountName}</option>)}</select></label>
            <label>วันที่ Statement<input type="date" value={statementDate} onChange={(event) => setStatementDate(event.target.value)} required /></label>
            <label>ยอดตาม Statement (บาท)<input type="number" min="0" max="1000000000" step="0.01" value={statementBalance} onChange={(event) => setStatementBalance(event.target.value)} required /></label>
            <label className="finance-wide">หมายเหตุ / ผลต่างที่ต้องตรวจ<input value={reconcileNote} onChange={(event) => setReconcileNote(event.target.value)} maxLength={180} placeholder="เช่น ค่าธรรมเนียมธนาคารหรือรายการรอตรวจสอบ" /></label>
            <div className="finance-form-actions"><button className="primary-button" type="submit" disabled={saving || !reconcileAccountId}>{saving ? "กำลังบันทึก..." : "บันทึกผลกระทบยอด"}</button></div>
          </form>}
        </section>
        <section className="panel"><div className="panel-heading"><div><h3>ประวัติการกระทบยอด</h3><p>สถานะตรงกัน หรือมีผลต่างที่ต้องตรวจสอบ</p></div></div>
          {data.reconciliations.length === 0 ? <div className="table-empty">ยังไม่มีประวัติการกระทบยอด</div> : <div className="staff-table-wrap"><table className="staff-table finance-table"><thead><tr><th>วันที่</th><th>บัญชี</th><th>ยอด Statement</th><th>ยอดตามระบบ</th><th>ผลต่าง</th><th>สถานะ</th><th>ผู้บันทึก</th></tr></thead><tbody>{data.reconciliations.map((row) => <tr key={row.id}><td>{row.statementDate}</td><td><strong>{row.accountName}</strong><small>{row.note || ""}</small></td><td>{money(row.statementBalanceSatang)}</td><td>{money(row.bookBalanceSatang)}</td><td className={Number(row.differenceSatang) === 0 ? "finance-positive" : "text-danger"}>{money(row.differenceSatang)}</td><td><span className={`staff-status ${row.status === "matched" ? "is-active" : "is-inactive"}`}>{row.status === "matched" ? "ตรงกัน" : "รอตรวจสอบ"}</span></td><td>{row.createdBy}</td></tr>)}</tbody></table></div>}
        </section>
      </>}
      {tab === "ledger" && <section className="panel">
        <div className="panel-heading"><div><h3>บัญชีแยกประเภททั่วไป (General Ledger)</h3><p>แสดงรายการเดบิต / เครดิตที่ Post แล้ว พร้อมยอดยกมาก่อนงวดและยอดคงเหลือสะสม</p></div></div>
        <div className="finance-form accounting-form">
          <label>บัญชี<select value={ledgerAccountCode} onChange={(event) => { setLedgerAccountCode(event.target.value); setLedgerData(null); }}>
            {data.chartOfAccounts.filter((account) => Number(account.allowPosting) === 1).map((account) => <option key={account.id} value={account.accountCode}>{account.accountCode} · {account.accountName}</option>)}
          </select></label>
          <div className="finance-form-actions"><button type="button" className="primary-button" onClick={() => void loadGeneralLedger()} disabled={ledgerLoading || !ledgerAccountCode}>{ledgerLoading ? "กำลังโหลด..." : "ค้นหาบัญชีแยกประเภท"}</button></div>
        </div>
        {ledgerError && <div className="form-error" role="alert">{ledgerError}</div>}
        {!ledgerData && !ledgerLoading && !ledgerError && <div className="table-empty">เลือกบัญชีแล้วกดค้นหาเพื่อดูรายการ</div>}
        {ledgerLoading && <div className="table-empty">กำลังโหลดบัญชีแยกประเภท...</div>}
        {ledgerData && <>
          <div className="stats-grid accounting-kpis">
            <Stat title="ยอดยกมาก่อนงวด" value={money(ledgerData.openingBalanceSatang)} note={`${ledgerData.account.accountCode} · ${ledgerData.account.accountName}`} icon="↗" />
            <Stat title="เดบิตในงวด" value={money(ledgerData.totalDebitSatang)} note={`${ledgerData.rows.length} บรรทัดบัญชี`} icon="↓" />
            <Stat title="เครดิตในงวด" value={money(ledgerData.totalCreditSatang)} note={`${ledgerData.fromDate} ถึง ${ledgerData.toDate}`} icon="↑" />
            <Stat title="ยอดคงเหลือปลายงวด" value={money(ledgerData.closingBalanceSatang)} note={ledgerData.account.normalBalance === "debit" ? "ยอดปกติเดบิต" : "ยอดปกติเครดิต"} icon="฿" />
          </div>
          {ledgerData.rows.length === 0 ? <div className="table-empty">ไม่มีรายการบัญชีในช่วงวันที่เลือก</div> : <div className="staff-table-wrap"><table className="staff-table finance-table"><thead><tr><th>วันที่ / เลขที่ JE</th><th>แหล่งที่มา</th><th>รายละเอียด</th><th>เดบิต</th><th>เครดิต</th><th>ยอดคงเหลือ</th></tr></thead><tbody>{ledgerData.rows.map((row) => <tr key={`${row.journalEntryId}-${row.lineNumber}`}><td><strong>{row.entryNumber}</strong><small>{row.entryDate}</small></td><td>{row.originType || "รายการเดิม"}</td><td>{row.description || row.memo}</td><td>{row.debitSatang ? money(row.debitSatang) : "—"}</td><td>{row.creditSatang ? money(row.creditSatang) : "—"}</td><td><strong>{money(row.runningBalanceSatang)}</strong></td></tr>)}</tbody></table></div>}
        </>}
      </section>}
      {tab === "reports" && <>
        <section className="panel"><div className="panel-heading"><div><h3>รายงานกำไรขาดทุนเบื้องต้น (P&L)</h3><p>ตั้งแต่ {data.fromDate} ถึง {data.toDate} · ไม่รวม VAT ขาย</p></div></div>
          <div className="accounting-pl-list">
            <div><span>รายได้จากการขายก่อนหักคืน (ไม่รวม VAT)</span><strong>{money(data.summary.grossRevenueSatang)}</strong></div>
            <div><span>หัก: คืนสินค้า (ไม่รวม VAT)</span><strong>{money(data.summary.refundExVatSatang)}</strong></div>
            <div className="accounting-pl-total"><span>รายได้สุทธิ</span><strong>{money(data.summary.netRevenueExVatSatang)}</strong></div>
            <div><span>หัก: ต้นทุนขาย (COGS ตาม WAC)</span><strong>{money(data.summary.cogsSatang)}</strong></div>
            <div className="accounting-pl-total"><span>กำไรขั้นต้น</span><strong>{money(data.summary.grossProfitSatang)}</strong></div>
            <div><span>หัก: ค่าใช้จ่ายดำเนินงาน</span><strong>{money(data.summary.operatingExpenseSatang)}</strong></div>
            <div className="accounting-pl-net"><span>กำไรสุทธิประมาณการ</span><strong className={data.summary.netProfitSatang < 0 ? "text-danger" : "finance-positive"}>{money(data.summary.netProfitSatang)}</strong></div>
          </div>
          <p className="finance-footnote">การจ่าย Supplier ไม่หักซ้ำในกำไรขาดทุน เพราะต้นทุนสินค้าถูกนับใน COGS ตาม WAC แล้ว รายงานนี้ยังไม่ใช่งบการเงินตามมาตรฐานบัญชีและยังไม่คำนวณภาษีเงินได้</p>
        </section>
        <section className="panel"><div className="panel-heading"><div><h3>เจ้าหนี้การค้าแยกตาม Supplier</h3><p>คำนวณจากมูลค่ารับสินค้าจริงใน Goods Receipt ที่อนุมัติ หักยอดชำระที่จัดสรรให้ PO</p></div></div>
          {data.supplierPayables.length === 0 ? <div className="table-empty">ยังไม่มีเจ้าหนี้จาก PO ที่รับสินค้าแล้ว</div> : <div className="staff-table-wrap"><table className="staff-table finance-table"><thead><tr><th>Supplier</th><th>รับสินค้า</th><th>ชำระจัดสรรแล้ว</th><th>ยอดเจ้าหนี้คงเหลือ</th><th>เงินจ่ายล่วงหน้า</th></tr></thead><tbody>{data.supplierPayables.map((row) => <tr key={row.supplierId}><td><strong>{row.supplierName}</strong><small>{row.supplierCode || ""}</small></td><td>{money(row.receivedSatang)}</td><td>{money(row.allocatedPaidSatang)}</td><td><strong>{money(row.payableSatang)}</strong></td><td>{money(row.advanceSatang)}</td></tr>)}</tbody></table></div>}
        </section>
        <section className="panel"><div className="panel-heading"><div><h3>ผังบัญชี (Chart of Accounts)</h3><p>ผังบัญชีมาตรฐานเบื้องต้นสำหรับร้านค้า · บัญชีระบบยังไม่เปิดแก้ไข</p></div></div>
          <div className="staff-table-wrap"><table className="staff-table finance-table"><thead><tr><th>รหัสบัญชี</th><th>ชื่อบัญชี</th><th>ประเภท</th><th>ยอดปกติ</th><th>บันทึกรายการ</th></tr></thead><tbody>{data.chartOfAccounts.map((row) => <tr key={row.id}><td>{row.accountCode}</td><td>{row.accountName}</td><td>{row.accountType}</td><td>{row.normalBalance === "debit" ? "เดบิต" : "เครดิต"}</td><td>{Number(row.allowPosting) === 1 ? "ได้" : "บัญชีหัวข้อ"}</td></tr>)}</tbody></table></div>
        </section>
        <div className="notice-box"><strong>ขอบเขตบัญชี Phase 2.1</strong><span>ระบบสร้างสมุดรายวันบัญชีคู่จากธุรกรรมใหม่ที่เกิดตั้งแต่วันเริ่มใช้ระบบบัญชีอัตโนมัติ ได้แก่ POS, คืนสินค้า, รับสินค้า, ค่าใช้จ่าย และชำระ Supplier ส่วนธุรกรรมก่อนวันเริ่มใช้ระบบสรุปเป็นยอดยกมาต้นงวด ไม่ย้อนสร้าง Journal รายรายการอัตโนมัติ</span></div>
      </>}
    </>}
    <p className="finance-footnote">หมายเหตุ: วันที่เริ่มต้นยอดยกมาเป็นวันแรกที่ระบบจะนำธุรกรรมจากช่องทางที่ผูกไว้เข้าคำนวณยอดบัญชี การโอนภายในไม่ถือเป็นรายได้หรือค่าใช้จ่าย และการกระทบยอดเป็นการเปรียบเทียบยอดรวม ยังไม่จับคู่รายการ Statement ทีละบรรทัด</p>
    <p className="dashboard-generated">ข้อมูลล่าสุด {data ? new Date(data.generatedAt).toLocaleString("th-TH") : "—"} · รายงาน {fromDate} ถึง {toDate}</p>
  </div>;
}


function StaffManagement() {
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadUsers() {
    setLoadingUsers(true); setError("");
    try { const result = await apiRequest<{ users: ManagedUser[] }>("/api/users"); setUsers(result.users); }
    catch (err) { setError(err instanceof Error ? err.message : "โหลดรายชื่อไม่สำเร็จ"); }
    finally { setLoadingUsers(false); }
  }
  useEffect(() => { void loadUsers(); }, []);

  async function createStaff(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      await apiRequest("/api/users", { method: "POST", body: JSON.stringify({ username: form.get("username"), displayName: form.get("displayName"), password: form.get("password") }) });
      formElement.reset(); setNotice("สร้างบัญชี Staff สำเร็จ"); await loadUsers();
    } catch (err) { setError(err instanceof Error ? err.message : "สร้างบัญชีไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  async function toggleActive(person: ManagedUser) {
    const next = person.isActive !== 1;
    const message = next ? `เปิดใช้งานบัญชี ${person.username} หรือไม่?` : `ระงับบัญชี ${person.username} และออกจากระบบทุกอุปกรณ์หรือไม่?`;
    if (!window.confirm(message)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await apiRequest(`/api/users/${encodeURIComponent(person.id)}`, { method: "PATCH", body: JSON.stringify({ isActive: next }) });
      setNotice(next ? "เปิดใช้งานบัญชีแล้ว" : "ระงับบัญชีและยกเลิก Session แล้ว"); await loadUsers();
    } catch (err) { setError(err instanceof Error ? err.message : "เปลี่ยนสถานะไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  return <div className="staff-layout">
    <section className="panel staff-panel"><div className="panel-heading"><div><h3>เพิ่มบัญชีพนักงาน</h3><p>สร้าง Username และ Password สำหรับ Staff</p></div><span className="staff-role-chip">Owner Only</span></div>
      <form className="staff-form" onSubmit={createStaff}>
        <label>ชื่อที่แสดง<input name="displayName" minLength={2} maxLength={80} placeholder="เช่น พนักงานหน้าร้าน" required /></label>
        <label>Username<input name="username" minLength={4} maxLength={32} pattern="[A-Za-z0-9._-]{4,32}" placeholder="เช่น staff01" required /></label>
        <label>Password<input name="password" type="password" minLength={12} maxLength={128} autoComplete="new-password" placeholder="อย่างน้อย 12 ตัวอักษร" required /></label>
        <button className="primary-button" type="submit" disabled={busy}>{busy ? "กำลังบันทึก..." : "＋ สร้างบัญชี Staff"}</button>
      </form>
      <p className="staff-hint">Password ต้องยาว 12–128 ตัวอักษร ระบบจะ Hash ก่อนบันทึก</p>
    </section>
    <section className="panel staff-panel"><div className="panel-heading"><div><h3>บัญชีผู้ใช้งาน</h3><p>Owner และ Staff ที่ลงทะเบียนในระบบ</p></div><button className="select-button" onClick={() => void loadUsers()} disabled={loadingUsers || busy}>↻ รีเฟรช</button></div>
      {error && <div className="form-error" role="alert">{error}</div>}{notice && <div className="staff-success" role="status">{notice}</div>}
      {loadingUsers ? <div className="table-empty">กำลังโหลดรายชื่อ...</div> : <div className="staff-table-wrap"><table className="staff-table"><thead><tr><th>ผู้ใช้งาน</th><th>สิทธิ์</th><th>สถานะ</th><th>จัดการ</th></tr></thead><tbody>{users.map(person => <tr key={person.id}><td><strong>{person.displayName}</strong><small>{person.username}</small></td><td>{person.role === "owner" ? "Owner" : "Staff"}</td><td><span className={`staff-status ${person.isActive === 1 ? "is-active" : "is-inactive"}`}>{person.isActive === 1 ? "ใช้งาน" : "ระงับ"}</span></td><td>{person.role === "staff" ? <button className="text-action" disabled={busy} onClick={() => void toggleActive(person)}>{person.isActive === 1 ? "ระงับบัญชี" : "เปิดใช้งาน"}</button> : <span className="staff-hint">บัญชีหลัก</span>}</td></tr>)}</tbody></table></div>}
    </section>
  </div>;
}


type Category = { id: string; name: string; isActive: number; activeProductCount: number };

function CategoryManagement({ user }: { user: User }) {
  const [categories, setCategories] = useState<Category[]>([]);
  const [search, setSearch] = useState("");
  const [loadingCategories, setLoadingCategories] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<Category | null>(null);

  async function loadCategories() {
    setLoadingCategories(true);
    setError("");
    try {
      const result = await apiRequest<{ categories: Category[] }>("/api/categories");
      setCategories(result.categories);
    } catch (err) {
      setError(err instanceof Error ? err.message : "โหลดหมวดหมู่ไม่สำเร็จ");
    } finally {
      setLoadingCategories(false);
    }
  }
  useEffect(() => { void loadCategories(); }, []);

  async function saveCategory(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const name = String(form.get("name") ?? "").trim();
    if (name.length < 2) { setError("ชื่อหมวดหมู่ต้องมีอย่างน้อย 2 ตัวอักษร"); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      if (editing) {
        await apiRequest(`/api/categories/${encodeURIComponent(editing.id)}`, {
          method: "PATCH", body: JSON.stringify({ name }),
        });
        setNotice("แก้ไขชื่อหมวดหมู่สำเร็จ");
        setEditing(null);
      } else {
        await apiRequest("/api/categories", { method: "POST", body: JSON.stringify({ name }) });
        setNotice("เพิ่มหมวดหมู่สำเร็จ");
        formElement.reset();
      }
      await loadCategories();
    } catch (err) {
      setError(err instanceof Error ? err.message : "บันทึกหมวดหมู่ไม่สำเร็จ");
    } finally { setBusy(false); }
  }

  async function toggleCategory(category: Category) {
    const next = category.isActive !== 1;
    const message = next
      ? `เปิดใช้งานหมวดหมู่ "${category.name}" หรือไม่?`
      : `ปิดใช้งานหมวดหมู่ "${category.name}" หรือไม่?`;
    if (!window.confirm(message)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await apiRequest(`/api/categories/${encodeURIComponent(category.id)}`, {
        method: "PATCH", body: JSON.stringify({ isActive: next }),
      });
      setNotice(next ? "เปิดใช้งานหมวดหมู่แล้ว" : "ปิดใช้งานหมวดหมู่แล้ว");
      await loadCategories();
    } catch (err) {
      setError(err instanceof Error ? err.message : "เปลี่ยนสถานะไม่สำเร็จ");
    } finally { setBusy(false); }
  }

  const filtered = categories.filter((item) => item.name.toLocaleLowerCase("th").includes(search.trim().toLocaleLowerCase("th")));
  const activeCount = categories.filter((item) => item.isActive === 1).length;

  return <div className="category-layout">
    {user.role === "owner" && <section className="panel category-panel">
      <div className="panel-heading"><div><h3>{editing ? "แก้ไขหมวดหมู่" : "เพิ่มหมวดหมู่ใหม่"}</h3><p>{editing ? "แก้ไขชื่อหมวดหมู่สินค้า" : "สร้างหมวดหมู่เพื่อจัดกลุ่มสินค้าในร้าน"}</p></div><span className="staff-role-chip">Owner Only</span></div>
      <form className="category-form" onSubmit={saveCategory}>
        <label>ชื่อหมวดหมู่<input key={editing?.id ?? "new"} name="name" defaultValue={editing?.name ?? ""} minLength={2} maxLength={80} placeholder="เช่น เครื่องดื่ม" required /></label>
        <button className="primary-button" type="submit" disabled={busy}>{busy ? "กำลังบันทึก..." : editing ? "บันทึกการแก้ไข" : "＋ เพิ่มหมวดหมู่"}</button>
        {editing && <button className="select-button" type="button" disabled={busy} onClick={() => setEditing(null)}>ยกเลิก</button>}
      </form>
    </section>}
    <section className="panel category-panel">
      <div className="panel-heading category-heading"><div><h3>รายการหมวดหมู่สินค้า</h3><p>ทั้งหมด {categories.length} หมวดหมู่ · เปิดใช้งาน {activeCount} หมวดหมู่</p></div><button className="select-button" onClick={() => void loadCategories()} disabled={loadingCategories || busy}>↻ รีเฟรช</button></div>
      {error && <div className="form-error" role="alert">{error}</div>}
      {notice && <div className="staff-success" role="status">{notice}</div>}
      <div className="category-search"><input aria-label="ค้นหาหมวดหมู่" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ค้นหาชื่อหมวดหมู่..." /></div>
      {loadingCategories ? <div className="table-empty">กำลังโหลดหมวดหมู่...</div> : filtered.length === 0 ? <div className="table-empty"><div className="empty-icon">▤</div><strong>{search ? "ไม่พบหมวดหมู่ที่ค้นหา" : "ยังไม่มีหมวดหมู่สินค้า"}</strong><span>{search ? "ลองค้นหาด้วยคำอื่น" : "เพิ่มหมวดหมู่แรกเพื่อเริ่มจัดกลุ่มสินค้า"}</span></div> :
        <div className="staff-table-wrap"><table className="staff-table category-table"><thead><tr><th>ชื่อหมวดหมู่</th><th>สินค้าที่เปิดใช้งาน</th><th>สถานะ</th>{user.role === "owner" && <th>จัดการ</th>}</tr></thead><tbody>
          {filtered.map((category) => <tr key={category.id}>
            <td><strong>{category.name}</strong></td>
            <td>{category.activeProductCount}</td>
            <td><span className={`staff-status ${category.isActive === 1 ? "is-active" : "is-inactive"}`}>{category.isActive === 1 ? "เปิดใช้งาน" : "ปิดใช้งาน"}</span></td>
            {user.role === "owner" && <td className="category-actions"><button className="text-action" disabled={busy} onClick={() => { setEditing(category); setError(""); setNotice(""); }}>แก้ไข</button><button className="text-action" disabled={busy || (category.isActive === 1 && category.activeProductCount > 0)} title={category.isActive === 1 && category.activeProductCount > 0 ? "ยังมีสินค้าเปิดใช้งานอยู่" : ""} onClick={() => void toggleCategory(category)}>{category.isActive === 1 ? "ปิดใช้งาน" : "เปิดใช้งาน"}</button></td>}
          </tr>)}
        </tbody></table></div>}
      {user.role === "owner" && <p className="staff-hint category-note">ไม่สามารถปิดหมวดหมู่ที่ยังมีสินค้าเปิดใช้งานอยู่ได้ ต้องย้ายหรือปิดสินค้าเหล่านั้นก่อน</p>}
    </section>
  </div>;
}


type Product = {
  id: string; productCode: string; name: string; description: string | null;
  categoryId: string | null; categoryName: string | null; unitId: string | null;
  unitName: string | null; sellingPriceSatang: number; vatPriceMode: "inclusive" | "exclusive" | "exempt";
  minimumStock: number; expiryAlertDays: number; isActive: number; barcodes: string[];
};
type ProductCategory = { id: string; name: string; isActive: number; activeProductCount: number };

function ProductManagement({ user }: { user: User }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<Product | null>(null);

  async function loadData() {
    setLoading(true); setError("");
    try {
      const [productResult, categoryResult] = await Promise.all([
        apiRequest<{ products: Product[] }>("/api/products"),
        apiRequest<{ categories: ProductCategory[] }>("/api/categories"),
      ]);
      setProducts(productResult.products);
      setCategories(categoryResult.categories);
    } catch (err) { setError(err instanceof Error ? err.message : "โหลดข้อมูลสินค้าไม่สำเร็จ"); }
    finally { setLoading(false); }
  }
  useEffect(() => { void loadData(); }, []);

  async function saveProduct(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const rawPrice = String(form.get("sellingPrice") ?? "").trim();
    const price = Number(rawPrice);
    const barcodes = String(form.get("barcodes") ?? "").split(/[\n,;]+/).map((value) => value.trim()).filter(Boolean);
    if (!Number.isFinite(price) || price < 0 || !/^\d+(\.\d{1,2})?$/.test(rawPrice)) { setError("กรุณากรอกราคาขายเป็นตัวเลขไม่ติดลบ และทศนิยมไม่เกิน 2 ตำแหน่ง"); return; }
    if (new Set(barcodes).size !== barcodes.length) { setError("Barcode มีค่าซ้ำกัน กรุณาตรวจสอบอีกครั้ง"); return; }
    const payload = {
      productCode: form.get("productCode"), name: form.get("name"), description: form.get("description"),
      categoryId: form.get("categoryId") || null, unitId: "unit-piece", sellingPriceSatang: Math.round(price * 100),
      vatPriceMode: form.get("vatPriceMode"), minimumStock: Number(form.get("minimumStock")),
      expiryAlertDays: Number(form.get("expiryAlertDays")), barcodes,
    };
    setBusy(true); setError(""); setNotice("");
    try {
      if (editing) {
        await apiRequest(`/api/products/${encodeURIComponent(editing.id)}`, { method: "PATCH", body: JSON.stringify(payload) });
        setNotice("บันทึกการแก้ไขสินค้าเรียบร้อย"); setEditing(null);
      } else {
        await apiRequest("/api/products", { method: "POST", body: JSON.stringify(payload) });
        setNotice("เพิ่มสินค้าเรียบร้อย"); formElement.reset();
      }
      await loadData();
    } catch (err) { setError(err instanceof Error ? err.message : "บันทึกสินค้าไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  async function toggleProduct(product: Product) {
    const next = product.isActive !== 1;
    if (!window.confirm(`${next ? "เปิดใช้งาน" : "ปิดใช้งาน"}สินค้า “${product.name}” หรือไม่?`)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await apiRequest(`/api/products/${encodeURIComponent(product.id)}`, { method: "PATCH", body: JSON.stringify({ isActive: next }) });
      setNotice(next ? "เปิดใช้งานสินค้าแล้ว" : "ปิดใช้งานสินค้าแล้ว"); await loadData();
    } catch (err) { setError(err instanceof Error ? err.message : "เปลี่ยนสถานะสินค้าไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  const normalizedSearch = search.trim().toLocaleLowerCase("th");
  const filtered = products.filter((item) => {
    const matchesSearch = !normalizedSearch || [item.name, item.productCode, ...(item.barcodes ?? [])].some((value) => String(value ?? "").toLocaleLowerCase("th").includes(normalizedSearch));
    const matchesCategory = !categoryFilter || item.categoryId === categoryFilter;
    const matchesStatus = statusFilter === "all" || item.isActive === Number(statusFilter);
    return matchesSearch && matchesCategory && matchesStatus;
  });
  const money = (satang: number) => `฿${(satang / 100).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return <div className="product-layout">
    {user.role === "owner" && <section className="panel product-panel">
      <div className="panel-heading"><div><h3>{editing ? "แก้ไขข้อมูลสินค้า" : "เพิ่มสินค้าใหม่"}</h3><p>กรอกข้อมูลสินค้าเพื่อใช้ในระบบขายและคลังสินค้า</p></div><span className="staff-role-chip">Owner Only</span></div>
      <form className="product-form" onSubmit={saveProduct} key={editing?.id ?? "new-product"}>
        <label>รหัสสินค้า (SKU)<input name="productCode" defaultValue={editing?.productCode ?? ""} minLength={2} maxLength={40} pattern="[A-Za-z0-9._-]{2,40}" placeholder="เช่น DRINK-001" required /></label>
        <label>ชื่อสินค้า<input name="name" defaultValue={editing?.name ?? ""} minLength={2} maxLength={160} placeholder="เช่น น้ำดื่ม 600 มล." required /></label>
        <label>หมวดหมู่<select name="categoryId" defaultValue={editing?.categoryId ?? ""}><option value="">ไม่ระบุหมวดหมู่</option>{categories.filter((category) => category.isActive === 1 || category.id === editing?.categoryId).map((category) => <option value={category.id} key={category.id}>{category.name}{category.isActive === 0 ? " (ปิดใช้งาน)" : ""}</option>)}</select></label>
        <label>หน่วยนับ<input value="ชิ้น" readOnly aria-readonly="true" /></label>
        <label>ราคาขาย (บาท)<input name="sellingPrice" type="number" min="0" step="0.01" defaultValue={editing ? (editing.sellingPriceSatang / 100).toFixed(2) : "0.00"} required /></label>
        <label>รูปแบบ VAT<select name="vatPriceMode" defaultValue={editing?.vatPriceMode ?? "inclusive"}><option value="inclusive">รวม VAT แล้ว</option><option value="exclusive">ยังไม่รวม VAT</option><option value="exempt">ยกเว้น VAT</option></select></label>
        <label>Minimum Stock (ชิ้น)<input name="minimumStock" type="number" min="0" step="1" defaultValue={editing?.minimumStock ?? 0} required /></label>
        <label>แจ้งเตือนก่อนหมดอายุ (วัน)<input name="expiryAlertDays" type="number" min="0" step="1" defaultValue={editing?.expiryAlertDays ?? 30} required /></label>
        <label className="product-wide">Barcode (หลายรายการคั่นด้วยบรรทัดใหม่หรือ ,)<textarea name="barcodes" rows={2} defaultValue={editing?.barcodes?.join("\n") ?? ""} placeholder="8850000000001\n8850000000002" /></label>
        <label className="product-wide">รายละเอียดเพิ่มเติม<textarea name="description" rows={2} maxLength={1000} defaultValue={editing?.description ?? ""} placeholder="รายละเอียดสินค้า (ไม่บังคับ)" /></label>
        <div className="product-form-actions"><button className="primary-button" type="submit" disabled={busy}>{busy ? "กำลังบันทึก..." : editing ? "บันทึกการแก้ไข" : "＋ เพิ่มสินค้า"}</button>{editing && <button className="select-button" type="button" disabled={busy} onClick={() => setEditing(null)}>ยกเลิก</button>}</div>
      </form>
      <p className="staff-hint">ราคาขายบันทึกเป็นหน่วยสตางค์ · ต้นทุนจะเชื่อมจากการรับสินค้าและล็อตในขั้นตอนคลังสินค้า</p>
    </section>}
    <section className="panel product-panel">
      <div className="panel-heading"><div><h3>รายการสินค้า</h3><p>ทั้งหมด {products.length} รายการ · แสดง {filtered.length} รายการ</p></div><button className="select-button" onClick={() => void loadData()} disabled={loading || busy}>↻ รีเฟรช</button></div>
      {error && <div className="form-error" role="alert">{error}</div>}{notice && <div className="staff-success" role="status">{notice}</div>}
      <div className="product-filters"><input aria-label="ค้นหาสินค้า SKU หรือ Barcode" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ค้นหาชื่อสินค้า, SKU หรือ Barcode..." /><select aria-label="กรองหมวดหมู่" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}><option value="">ทุกหมวดหมู่</option>{categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}</select><select aria-label="กรองสถานะสินค้า" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">ทุกสถานะ</option><option value="1">เปิดใช้งาน</option><option value="0">ปิดใช้งาน</option></select></div>
      {loading ? <div className="table-empty">กำลังโหลดสินค้า...</div> : filtered.length === 0 ? <div className="table-empty"><div className="empty-icon">◫</div><strong>{products.length === 0 ? "ยังไม่มีสินค้าในระบบ" : "ไม่พบสินค้าที่ค้นหา"}</strong><span>{user.role === "owner" ? "เพิ่มสินค้าแรกเพื่อเริ่มต้นใช้งาน" : "ลองค้นหาด้วยชื่อสินค้า SKU หรือ Barcode อื่น"}</span></div> :
        <div className="staff-table-wrap"><table className="staff-table product-table"><thead><tr><th>สินค้า / SKU</th><th>หมวดหมู่</th><th>Barcode</th><th>ราคาขาย</th><th>Minimum Stock</th><th>สถานะ</th>{user.role === "owner" && <th>จัดการ</th>}</tr></thead><tbody>{filtered.map((product) => <tr key={product.id}>
          <td><strong>{product.name}</strong><small>{product.productCode}</small></td><td>{product.categoryName || "—"}</td><td>{product.barcodes?.length ? product.barcodes.join(", ") : "—"}</td><td>{money(product.sellingPriceSatang)}</td><td>{product.minimumStock} ชิ้น</td><td><span className={`staff-status ${product.isActive === 1 ? "is-active" : "is-inactive"}`}>{product.isActive === 1 ? "เปิดใช้งาน" : "ปิดใช้งาน"}</span></td>
          {user.role === "owner" && <td className="category-actions"><button className="text-action" disabled={busy} onClick={() => { setEditing(product); setError(""); setNotice(""); }}>แก้ไข</button><button className="text-action" disabled={busy} onClick={() => void toggleProduct(product)}>{product.isActive === 1 ? "ปิดใช้งาน" : "เปิดใช้งาน"}</button></td>}
        </tr>)}</tbody></table></div>}
      <p className="staff-hint category-note">ระบบค้นหาได้จากชื่อสินค้า SKU และ Barcode · แจ้งเตือนสินค้าใกล้หมดอายุจะนำไปใช้ร่วมกับข้อมูลล็อตในขั้นตอนคลังสินค้า</p>
    </section>
  </div>;
}


type InventoryItem = {
  productId: string; productCode: string; productName: string; minimumStock: number;
  unitName: string | null; quantityOnHand: number; activeLotCount: number;
  weightedAverageCostSatang: number | null; nearestExpiryDate: string | null;
};
type InventoryMovement = {
  id: string; productCode: string; productName: string; lotNumber: string | null;
  movementType: string; quantity: number; sourceType: string; sourceId: string;
  note: string | null; createdAt: string; performedBy: string | null;
};

function InventoryManagement() {
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [summary, setSummary] = useState({ productCount: 0, totalQuantity: 0, outOfStockCount: 0, lowStockCount: 0, productsWithExpiry: 0 });
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadInventory() {
    setLoading(true); setError("");
    try {
      const [inventory, movementData] = await Promise.all([
        apiRequest<{ summary: typeof summary; items: InventoryItem[] }>("/api/inventory"),
        apiRequest<{ movements: InventoryMovement[] }>("/api/inventory/movements?limit=50"),
      ]);
      setSummary(inventory.summary); setItems(inventory.items); setMovements(movementData.movements);
    } catch (err) { setError(err instanceof Error ? err.message : "โหลดข้อมูลคลังสินค้าไม่สำเร็จ"); }
    finally { setLoading(false); }
  }
  useEffect(() => { void loadInventory(); }, []);

  const filtered = items.filter((item) => `${item.productName} ${item.productCode}`.toLocaleLowerCase("th").includes(search.trim().toLocaleLowerCase("th")));
  const money = (satang: number | null) => satang === null ? "—" : `฿${(satang / 100).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const movementLabels: Record<string, string> = { opening: "ยอดยกมา", purchase_in: "รับสินค้าเข้า", sale_out: "ขายสินค้า", sale_return_in: "รับคืนสินค้า", damage_out: "ตัดสินค้าเสียหาย", expired_out: "ตัดสินค้าหมดอายุ", lost_out: "ตัดสินค้าสูญหาย", adjustment_in: "ปรับเพิ่ม", adjustment_out: "ปรับลด" };

  return <div className="inventory-layout">
    <section className="stats-grid inventory-stats">
      <Stat title="สินค้าในระบบ" value={String(summary.productCount)} note="เฉพาะสินค้าที่เปิดใช้งาน" icon="◫" />
      <Stat title="จำนวนคงเหลือรวม" value={`${summary.totalQuantity.toLocaleString("th-TH")} ชิ้น`} note="รวมจาก Lot ที่มีคงเหลือ" icon="▦" />
      <Stat title="สินค้าใกล้หมด / หมด" value={`${summary.lowStockCount} / ${summary.outOfStockCount}`} note="เทียบกับ Minimum Stock" icon="!" />
      <Stat title="สินค้าที่มีวันหมดอายุ" value={String(summary.productsWithExpiry)} note="มี Lot พร้อมวันหมดอายุ" icon="◷" />
    </section>
    {error && <div className="form-error" role="alert">{error}</div>}
    <section className="panel product-panel">
      <div className="panel-heading"><div><h3>ยอดคงเหลือสินค้า</h3><p>คำนวณจากผลรวมจำนวนคงเหลือในแต่ละ Lot</p></div><button className="select-button" onClick={() => void loadInventory()} disabled={loading}>↻ รีเฟรช</button></div>
      <div className="inventory-search"><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ค้นหาชื่อสินค้าหรือ SKU..." aria-label="ค้นหาสินค้าในคลัง" /></div>
      {loading ? <div className="table-empty">กำลังโหลดข้อมูลคลังสินค้า...</div> : filtered.length === 0 ? <div className="table-empty">ไม่พบข้อมูลสินค้า</div> : <div className="staff-table-wrap"><table className="staff-table inventory-table"><thead><tr><th>สินค้า / SKU</th><th>คงเหลือ</th><th>จำนวน Lot</th><th>ต้นทุนเฉลี่ยถ่วงน้ำหนัก</th><th>หมดอายุใกล้สุด</th><th>สถานะสต็อก</th></tr></thead><tbody>{filtered.map((item) => {
        const low = item.quantityOnHand <= item.minimumStock;
        const empty = item.quantityOnHand === 0;
        return <tr key={item.productId}><td><strong>{item.productName}</strong><small>{item.productCode}</small></td><td><strong>{item.quantityOnHand.toLocaleString("th-TH")} {item.unitName || "ชิ้น"}</strong></td><td>{item.activeLotCount}</td><td>{money(item.weightedAverageCostSatang)}</td><td>{item.nearestExpiryDate || "—"}</td><td><span className={`staff-status ${empty || low ? "is-inactive" : "is-active"}`}>{empty ? "สินค้าหมด" : low ? "ต่ำกว่าขั้นต่ำ" : "ปกติ"}</span></td></tr>;
      })}</tbody></table></div>}
      <p className="staff-hint category-note">ยอดคงเหลืออ้างอิงจาก Inventory Lot · ต้นทุนเฉลี่ยเป็น Moving Weighted Average ที่บันทึกถาวรเมื่อ Owner อนุมัติรับสินค้า</p>
    </section>
    <section className="panel product-panel">
      <div className="panel-heading"><div><h3>ประวัติการเคลื่อนไหวสต็อก</h3><p>แสดงรายการล่าสุดไม่เกิน 50 รายการ</p></div></div>
      {loading ? <div className="table-empty">กำลังโหลดประวัติ...</div> : movements.length === 0 ? <div className="table-empty">ยังไม่มีประวัติการเคลื่อนไหวสินค้า</div> : <div className="staff-table-wrap"><table className="staff-table inventory-table"><thead><tr><th>วันที่ / เวลา</th><th>สินค้า</th><th>Lot</th><th>ประเภท</th><th>จำนวน</th><th>ผู้ทำรายการ</th></tr></thead><tbody>{movements.map((movement) => <tr key={movement.id}><td>{new Date(movement.createdAt).toLocaleString("th-TH")}</td><td><strong>{movement.productName}</strong><small>{movement.productCode}</small></td><td>{movement.lotNumber || "—"}</td><td>{movementLabels[movement.movementType] || movement.movementType}</td><td>{movement.quantity}</td><td>{movement.performedBy || "—"}</td></tr>)}</tbody></table></div>}
    </section>
  </div>;
}


type InventoryReportProduct = {
  productId: string; productCode: string; productName: string; categoryName: string; unitName: string;
  minimumStock: number; quantityOnHand: number; activeLotCount: number; nearestExpiryDate: string | null;
  averageCostSatang: number | null; inventoryValueSatang: number;
};
type InventoryReportMovement = {
  id: string; productCode: string; productName: string; lotNumber: string | null; movementType: string;
  quantity: number; sourceType: string; sourceId: string; note: string | null; createdAt: string; performedBy: string | null;
};
type InventoryReportData = {
  periodDays: number; generatedAt: string;
  summary: { productCount: number; totalQuantity: number; totalInventoryValueSatang: number; lowStockCount: number; outOfStockCount: number; expiredLotCount: number; expiringLotCount: number; trackedLotCount: number };
  categoryValues: Array<{ categoryName: string; productCount: number; quantityOnHand: number; inventoryValueSatang: number }>;
  products: InventoryReportProduct[]; lowStockProducts: InventoryReportProduct[]; outOfStockProducts: InventoryReportProduct[];
  expiryLots: Array<{ lotId: string; productCode: string; productName: string; lotNumber: string; remainingQty: number; expiryDate: string; daysToExpiry: number; expiryStatus: "expired" | "expiring" }>;
  movements: InventoryReportMovement[];
};

function csvCell(value: unknown): string {
  let text = value == null ? "" : String(value);
  if (/^[=+@\-\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
function downloadCsv(filename: string, rows: unknown[][]) {
  const csv = "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = filename; anchor.click();
  URL.revokeObjectURL(url);
}

function InventoryReports() {
  const [report, setReport] = useState<InventoryReportData | null>(null);
  const [days, setDays] = useState("30");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");

  async function loadReport() {
    setLoading(true); setError("");
    try { setReport(await apiRequest<InventoryReportData>(`/api/inventory/reports?days=${days}`)); }
    catch (err) { setError(err instanceof Error ? err.message : "โหลดรายงานไม่สำเร็จ"); }
    finally { setLoading(false); }
  }
  useEffect(() => { void loadReport(); }, [days]);

  const money = (satang: number | null | undefined) => satang == null ? "—" : `฿${(satang / 100).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const movementLabels: Record<string, string> = { opening: "ยอดยกมา", purchase_in: "รับสินค้าเข้า", sale_out: "ขายสินค้า", sale_return_in: "รับคืนสินค้า", damage_out: "ตัดสินค้าเสียหาย", expired_out: "ตัดสินค้าหมดอายุ", lost_out: "ตัดสินค้าสูญหาย", adjustment_in: "ปรับเพิ่ม", adjustment_out: "ปรับลด" };
  const filteredProducts = (report?.products ?? []).filter((item) => `${item.productName} ${item.productCode} ${item.categoryName}`.toLocaleLowerCase("th").includes(search.trim().toLocaleLowerCase("th")));
  const maxCategoryValue = Math.max(1, ...(report?.categoryValues ?? []).map((item) => item.inventoryValueSatang));
  const exportProducts = () => {
    if (!report) return;
    downloadCsv(`inventory-report-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["หมวดหมู่", "รหัสสินค้า", "ชื่อสินค้า", "คงเหลือ", "หน่วย", "Minimum Stock", "ต้นทุนเฉลี่ย/หน่วย (บาท)", "มูลค่าสต็อก (บาท)", "จำนวน Lot", "วันหมดอายุใกล้สุด"],
      ...report.products.map((item) => [item.categoryName, item.productCode, item.productName, item.quantityOnHand, item.unitName, item.minimumStock, item.averageCostSatang == null ? "" : (item.averageCostSatang / 100).toFixed(2), (item.inventoryValueSatang / 100).toFixed(2), item.activeLotCount, item.nearestExpiryDate ?? ""]),
    ]);
  };
  const exportMovements = () => {
    if (!report) return;
    downloadCsv(`stock-movements-${days}days-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["วันที่/เวลา", "รหัสสินค้า", "สินค้า", "Lot", "ประเภท", "จำนวน", "เอกสารอ้างอิง", "ผู้ทำรายการ", "หมายเหตุ"],
      ...report.movements.map((item) => [new Date(item.createdAt).toLocaleString("th-TH"), item.productCode, item.productName, item.lotNumber ?? "", movementLabels[item.movementType] ?? item.movementType, item.quantity, item.sourceId, item.performedBy ?? "", item.note ?? ""]),
    ]);
  };

  return <div className="inventory-layout report-layout">
    <section className="report-toolbar panel">
      <div><strong>รายงานคลังสินค้า</strong><p>ข้อมูลจาก Inventory Lot และ Moving Weighted Average · รายงานนี้ไม่แก้ไขยอดสต็อก</p></div>
      <div className="report-toolbar-actions">
        <label>ช่วงเวลาประวัติ<select value={days} onChange={(event) => setDays(event.target.value)}><option value="7">7 วัน</option><option value="30">30 วัน</option><option value="90">90 วัน</option><option value="365">365 วัน</option></select></label>
        <button className="select-button" onClick={() => void loadReport()} disabled={loading}>↻ รีเฟรช</button>
      </div>
    </section>
    {error && <div className="form-error" role="alert">{error}</div>}
    {loading && !report ? <div className="panel table-empty">กำลังรวบรวมข้อมูลรายงาน...</div> : report && <>
      <section className="stats-grid inventory-stats">
        <Stat title="มูลค่าสต็อกตาม WAC" value={money(report.summary.totalInventoryValueSatang)} note="ใช้ต้นทุนเฉลี่ยความละเอียดเต็ม" icon="฿" />
        <Stat title="จำนวนคงเหลือรวม" value={`${report.summary.totalQuantity.toLocaleString("th-TH")} ชิ้น`} note={`${report.summary.productCount} รายการสินค้าที่เปิดใช้งาน`} icon="▦" />
        <Stat title="สินค้าใกล้หมด / หมด" value={`${report.summary.lowStockCount} / ${report.summary.outOfStockCount}`} note="เทียบกับ Minimum Stock" icon="!" />
        <Stat title="Lot ใกล้หมดอายุ / หมดอายุ" value={`${report.summary.expiringLotCount} / ${report.summary.expiredLotCount}`} note={`จาก ${report.summary.trackedLotCount} Lot ที่มีวันหมดอายุ`} icon="◷" />
      </section>
      <section className="panel product-panel">
        <div className="panel-heading"><div><h3>มูลค่าสต็อกแยกตามหมวดหมู่</h3><p>คำนวณจากจำนวนคงเหลือ × ต้นทุนเฉลี่ย WAC ของแต่ละสินค้า</p></div></div>
        {report.categoryValues.length === 0 ? <div className="table-empty">ยังไม่มีข้อมูลมูลค่าสต็อก</div> : <div className="category-value-list">{report.categoryValues.map((item) => <div className="category-value-row" key={item.categoryName}><div className="category-value-meta"><strong>{item.categoryName}</strong><span>{item.productCount} สินค้า · {item.quantityOnHand.toLocaleString("th-TH")} ชิ้น</span><b>{money(item.inventoryValueSatang)}</b></div><div className="category-value-track"><i style={{ width: `${Math.max(1, item.inventoryValueSatang / maxCategoryValue * 100)}%` }} /></div></div>)}</div>}
      </section>
      <section className="panel product-panel">
        <div className="panel-heading"><div><h3>รายงานมูลค่าสต็อกรายสินค้า</h3><p>แสดงต้นทุนเฉลี่ยและมูลค่าคงเหลือของสินค้าทั้งหมด</p></div><button className="primary-button" onClick={exportProducts}>↓ ส่งออก Excel (CSV)</button></div>
        <div className="report-search"><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ค้นหาสินค้า, SKU หรือหมวดหมู่..." /></div>
        <div className="staff-table-wrap"><table className="staff-table inventory-table report-table"><thead><tr><th>สินค้า / SKU</th><th>หมวดหมู่</th><th>คงเหลือ</th><th>ขั้นต่ำ</th><th>ต้นทุนเฉลี่ย</th><th>มูลค่าสต็อก</th></tr></thead><tbody>{filteredProducts.map((item) => <tr key={item.productId}><td><strong>{item.productName}</strong><small>{item.productCode}</small></td><td>{item.categoryName}</td><td>{item.quantityOnHand.toLocaleString("th-TH")} {item.unitName}</td><td>{item.minimumStock}</td><td>{money(item.averageCostSatang)}</td><td><strong>{money(item.inventoryValueSatang)}</strong></td></tr>)}</tbody></table>{filteredProducts.length === 0 && <div className="table-empty">ไม่พบข้อมูลสินค้า</div>}</div>
      </section>
      <section className="report-two-column">
        <div className="panel product-panel"><div className="panel-heading"><div><h3>สินค้าใกล้หมด Stock</h3><p>คงเหลือมากกว่า 0 แต่ไม่เกิน Minimum Stock</p></div></div>{report.lowStockProducts.length === 0 ? <div className="table-empty">ไม่มีสินค้าต่ำกว่าระดับขั้นต่ำ</div> : <div className="staff-table-wrap"><table className="staff-table"><thead><tr><th>สินค้า</th><th>คงเหลือ</th><th>ขั้นต่ำ</th></tr></thead><tbody>{report.lowStockProducts.map((item) => <tr key={item.productId}><td><strong>{item.productName}</strong><small>{item.productCode}</small></td><td>{item.quantityOnHand}</td><td>{item.minimumStock}</td></tr>)}</tbody></table></div>}</div>
        <div className="panel product-panel"><div className="panel-heading"><div><h3>สินค้าหมดสต็อก</h3><p>สินค้าที่ไม่มียอดคงเหลือใน Lot</p></div></div>{report.outOfStockProducts.length === 0 ? <div className="table-empty">ไม่มีสินค้าหมดสต็อก</div> : <div className="staff-table-wrap"><table className="staff-table"><thead><tr><th>สินค้า</th><th>รหัสสินค้า</th><th>ขั้นต่ำ</th></tr></thead><tbody>{report.outOfStockProducts.map((item) => <tr key={item.productId}><td><strong>{item.productName}</strong></td><td>{item.productCode}</td><td>{item.minimumStock}</td></tr>)}</tbody></table></div>}</div>
      </section>
      <section className="panel product-panel"><div className="panel-heading"><div><h3>รายงาน Lot ใกล้หมดอายุและหมดอายุแล้ว</h3><p>เรียงตามวันหมดอายุจากใกล้ที่สุด · แสดงไม่เกิน 100 Lot</p></div></div>{report.expiryLots.length === 0 ? <div className="table-empty">ไม่มี Lot ที่ใกล้หมดอายุหรือหมดอายุแล้ว</div> : <div className="staff-table-wrap"><table className="staff-table inventory-table"><thead><tr><th>สินค้า</th><th>Lot</th><th>คงเหลือ</th><th>วันหมดอายุ</th><th>สถานะ</th></tr></thead><tbody>{report.expiryLots.map((item) => <tr key={item.lotId}><td><strong>{item.productName}</strong><small>{item.productCode}</small></td><td>{item.lotNumber}</td><td>{item.remainingQty}</td><td>{item.expiryDate}</td><td><span className={`staff-status ${item.expiryStatus === "expired" ? "is-inactive" : "is-warning"}`}>{item.expiryStatus === "expired" ? "หมดอายุแล้ว" : `ใกล้หมดอายุ (${item.daysToExpiry} วัน)`}</span></td></tr>)}</tbody></table></div>}</section>
      <section className="panel product-panel"><div className="panel-heading"><div><h3>ประวัติความเคลื่อนไหวสต็อก</h3><p>รายการล่าสุดในช่วง {days} วันที่ผ่านมา · ไม่เกิน 100 รายการ</p></div><button className="select-button" onClick={exportMovements} disabled={report.movements.length === 0}>↓ ส่งออก CSV</button></div>{report.movements.length === 0 ? <div className="table-empty">ยังไม่มีประวัติในช่วงเวลาที่เลือก</div> : <div className="staff-table-wrap"><table className="staff-table inventory-table"><thead><tr><th>วันที่ / เวลา</th><th>สินค้า</th><th>Lot</th><th>ประเภท</th><th>จำนวน</th><th>ผู้ทำรายการ</th></tr></thead><tbody>{report.movements.map((item) => <tr key={item.id}><td>{new Date(item.createdAt).toLocaleString("th-TH")}</td><td><strong>{item.productName}</strong><small>{item.productCode}</small></td><td>{item.lotNumber || "—"}</td><td>{movementLabels[item.movementType] ?? item.movementType}</td><td>{item.quantity}</td><td>{item.performedBy || "—"}</td></tr>)}</tbody></table></div>}</section>
      <p className="staff-hint">สร้างรายงานเมื่อ {new Date(report.generatedAt).toLocaleString("th-TH")} · มูลค่าสต็อกใช้ต้นทุนความละเอียดเต็มและปัดเศษเป็นสตางค์ต่อสินค้า · การส่งออกเป็น CSV แบบ UTF-8 ที่เปิดด้วย Microsoft Excel ได้</p>
    </>}
  </div>;
}

type CostItem = {
  productId: string; productCode: string; productName: string; quantityOnHand: number;
  averageCostSatang: number | null; inventoryValueSatang: number | null; lastUpdatedAt: string | null;
};
type CostHistoryItem = {
  id: string; sourceType: string; sourceId: string; quantityBefore: number;
  averageCostBeforeSatang: number | null; receivedQuantity: number; receivedValueSatang: number;
  quantityAfter: number; averageCostAfterSatang: number; createdAt: string; performedBy: string | null;
};

function WeightedAverageCostManagement() {
  const [items, setItems] = useState<CostItem[]>([]);
  const [history, setHistory] = useState<CostHistoryItem[]>([]);
  const [selected, setSelected] = useState<CostItem | null>(null);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [error, setError] = useState("");

  async function loadCosts() {
    setLoading(true); setError("");
    try {
      const data = await apiRequest<{ items: CostItem[] }>(`/api/inventory/costs?search=${encodeURIComponent(search)}`);
      setItems(data.items);
      if (selected) {
        const updated = data.items.find((item) => item.productId === selected.productId);
        if (updated) setSelected(updated);
      }
    } catch (err) { setError(err instanceof Error ? err.message : "โหลดข้อมูลต้นทุนไม่สำเร็จ"); }
    finally { setLoading(false); }
  }
  async function openHistory(item: CostItem) {
    setSelected(item); setHistoryLoading(true); setHistory([]); setError("");
    try {
      const data = await apiRequest<{ history: CostHistoryItem[] }>(`/api/inventory/costs/${encodeURIComponent(item.productId)}/history`);
      setHistory(data.history);
    } catch (err) { setError(err instanceof Error ? err.message : "โหลดประวัติต้นทุนไม่สำเร็จ"); }
    finally { setHistoryLoading(false); }
  }
  useEffect(() => { void loadCosts(); }, []);
  const money = (satang: number | null) => satang === null ? "—" : `฿${(satang / 100).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const filtered = items.filter((item) => `${item.productName} ${item.productCode}`.toLocaleLowerCase("th").includes(search.trim().toLocaleLowerCase("th")));
  const totalValue = items.reduce((sum, item) => sum + Number(item.inventoryValueSatang ?? 0), 0);
  const costedProducts = items.filter((item) => item.averageCostSatang !== null).length;
  return <div className="inventory-layout">
    <section className="stats-grid inventory-stats">
      <Stat title="สินค้าที่มีต้นทุนแล้ว" value={String(costedProducts)} note="มีประวัติรับสินค้าและต้นทุน" icon="฿" />
      <Stat title="มูลค่าสต็อกตาม WAC" value={money(totalValue)} note="คงเหลือ × ต้นทุนเฉลี่ยปัจจุบัน" icon="▦" />
      <Stat title="รายการสินค้า" value={String(items.length)} note="เฉพาะสินค้าที่เปิดใช้งาน" icon="◫" />
      <Stat title="วิธีคำนวณ" value="Moving WAC" note="คำนวณใหม่เมื่อ Owner อนุมัติรับเข้า" icon="∑" />
    </section>
    {error && <div className="form-error" role="alert">{error}</div>}
    <section className="panel product-panel">
      <div className="panel-heading"><div><h3>ต้นทุนเฉลี่ยถ่วงน้ำหนักรายสินค้า</h3><p>ต้นทุนจะเปลี่ยนเมื่อ Owner อนุมัติใบรับสินค้าเท่านั้น</p></div><button className="select-button" onClick={() => void loadCosts()} disabled={loading}>↻ รีเฟรช</button></div>
      <div className="inventory-search"><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ค้นหาชื่อสินค้าหรือ SKU..." aria-label="ค้นหาต้นทุนสินค้า" /><button className="select-button" onClick={() => void loadCosts()} disabled={loading}>ค้นหา</button></div>
      {loading ? <div className="table-empty">กำลังโหลดข้อมูลต้นทุน...</div> : filtered.length === 0 ? <div className="table-empty">ไม่พบข้อมูลสินค้า</div> : <div className="staff-table-wrap"><table className="staff-table inventory-table"><thead><tr><th>สินค้า / SKU</th><th>คงเหลือ</th><th>ต้นทุนเฉลี่ย / หน่วย</th><th>มูลค่าสต็อก</th><th>ปรับปรุงล่าสุด</th><th>ประวัติ</th></tr></thead><tbody>{filtered.map((item) => <tr key={item.productId}><td><strong>{item.productName}</strong><small>{item.productCode}</small></td><td>{Number(item.quantityOnHand).toLocaleString("th-TH")} ชิ้น</td><td><strong>{money(item.averageCostSatang)}</strong></td><td>{money(item.inventoryValueSatang)}</td><td>{item.lastUpdatedAt ? new Date(item.lastUpdatedAt).toLocaleString("th-TH") : "—"}</td><td><button className="select-button" onClick={() => void openHistory(item)}>ดูประวัติ</button></td></tr>)}</tbody></table></div>}
      <p className="staff-hint category-note">สูตร Moving Weighted Average: (มูลค่าสต็อกเดิม + มูลค่ารับเข้า) ÷ (จำนวนเดิม + จำนวนรับเข้า) · เก็บต้นทุนละเอียด 1/10,000 สตางค์ และปัดเศษเฉพาะการแสดงผล</p>
    </section>
    {selected && <section className="panel product-panel">
      <div className="panel-heading"><div><h3>ประวัติต้นทุน: {selected.productName}</h3><p>{selected.productCode} · แสดงไม่เกิน 100 รายการล่าสุด</p></div><button className="select-button" onClick={() => { setSelected(null); setHistory([]); }}>ปิด</button></div>
      {historyLoading ? <div className="table-empty">กำลังโหลดประวัติต้นทุน...</div> : history.length === 0 ? <div className="table-empty">ยังไม่มีประวัติต้นทุนสำหรับสินค้านี้</div> : <div className="staff-table-wrap"><table className="staff-table inventory-table"><thead><tr><th>วันที่</th><th>เอกสารอ้างอิง</th><th>จำนวนเดิม</th><th>ต้นทุนเดิม</th><th>รับเพิ่ม</th><th>มูลค่ารับเข้า</th><th>จำนวนหลังรับ</th><th>ต้นทุนใหม่</th><th>ผู้อนุมัติ</th></tr></thead><tbody>{history.map((row) => <tr key={row.id}><td>{new Date(row.createdAt).toLocaleString("th-TH")}</td><td>{row.sourceId.slice(0, 8)}</td><td>{row.quantityBefore}</td><td>{money(row.averageCostBeforeSatang)}</td><td>{row.receivedQuantity}</td><td>{money(row.receivedValueSatang)}</td><td>{row.quantityAfter}</td><td><strong>{money(row.averageCostAfterSatang)}</strong></td><td>{row.performedBy || "—"}</td></tr>)}</tbody></table></div>}
    </section>}
  </div>;
}

type InventoryLot = {
  id: string; productId: string; productCode: string; productName: string; lotNumber: string;
  receivedDate: string; expiryDate: string | null; receivedQty: number; remainingQty: number;
  unitCostSatang: number; expiryAlertDays: number; expiryStatus: "expired" | "expiring" | "valid" | "no_expiry" | "depleted";
  daysToExpiry: number | null;
};
type FefoAllocation = { lotId: string; lotNumber: string; expiryDate: string | null; receivedDate: string; availableQty: number; allocateQty: number };
type FefoProduct = { id: string; productCode: string; name: string };

function LotExpiryManagement() {
  const [lots, setLots] = useState<InventoryLot[]>([]);
  const [summary, setSummary] = useState({ lotCount: 0, expiredCount: 0, expiringCount: 0, noExpiryCount: 0, depletedCount: 0 });
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [products, setProducts] = useState<FefoProduct[]>([]);
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [allocations, setAllocations] = useState<FefoAllocation[]>([]);
  const [fefoResult, setFefoResult] = useState<{ requestedQty: number; plannedQty: number; unfulfilledQty: number; canFulfill: boolean; note: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function loadLots() {
    setLoading(true); setError("");
    try {
      const [lotData, productData] = await Promise.all([
        apiRequest<{ summary: typeof summary; lots: InventoryLot[] }>(`/api/inventory/lots?status=${encodeURIComponent(filter)}&search=${encodeURIComponent(search)}`),
        apiRequest<{ items: Array<{ productId: string; productCode: string; productName: string }> }>("/api/inventory"),
      ]);
      setLots(lotData.lots); setSummary(lotData.summary);
      const activeProducts = productData.items.map((item) => ({ id: item.productId, productCode: item.productCode, name: item.productName }));
      setProducts(activeProducts);
      if (!productId && activeProducts.length) setProductId(activeProducts[0].id);
    } catch (err) { setError(err instanceof Error ? err.message : "โหลดข้อมูล Lot ไม่สำเร็จ"); }
    finally { setLoading(false); }
  }
  useEffect(() => { void loadLots(); }, [filter]);

  async function previewFefo() {
    if (!productId) { setError("กรุณาเลือกสินค้า"); return; }
    setBusy(true); setError(""); setFefoResult(null); setAllocations([]);
    try {
      const data = await apiRequest<{ requestedQty: number; plannedQty: number; unfulfilledQty: number; canFulfill: boolean; allocations: FefoAllocation[]; note: string }>(`/api/inventory/fefo/${encodeURIComponent(productId)}?quantity=${encodeURIComponent(quantity)}`);
      setFefoResult(data); setAllocations(data.allocations);
    } catch (err) { setError(err instanceof Error ? err.message : "คำนวณ FEFO ไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  const statusLabel: Record<InventoryLot["expiryStatus"], string> = { expired: "หมดอายุแล้ว · ห้ามขาย", expiring: "ใกล้หมดอายุ", valid: "ปกติ", no_expiry: "ไม่ระบุวันหมดอายุ", depleted: "หมด Lot" };
  const statusClass: Record<InventoryLot["expiryStatus"], string> = { expired: "is-inactive", expiring: "is-warning", valid: "is-active", no_expiry: "is-neutral", depleted: "is-neutral" };
  const money = (satang: number) => `฿${(satang / 100).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return <div className="lot-layout">
    <section className="stats-grid inventory-stats">
      <Stat title="Lot ที่แสดง" value={String(summary.lotCount)} note="ตามตัวกรองปัจจุบัน" icon="▦" />
      <Stat title="Lot หมดอายุแล้ว" value={String(summary.expiredCount)} note="มีคงเหลือและต้องแยกออกจากการขาย" icon="!" />
      <Stat title="Lot ใกล้หมดอายุ" value={String(summary.expiringCount)} note="ตามจำนวนวันแจ้งเตือนของสินค้า" icon="◷" />
      <Stat title="Lot หมด / ไม่ระบุวัน" value={`${summary.depletedCount} / ${summary.noExpiryCount}`} note="ตรวจสอบข้อมูล Lot เพิ่มเติม" icon="▤" />
    </section>
    {error && <div className="form-error" role="alert">{error}</div>}
    <section className="panel product-panel">
      <div className="panel-heading"><div><h3>รายการ Lot และวันหมดอายุ</h3><p>เรียง Lot ที่หมดอายุและใกล้หมดอายุไว้ก่อน เพื่อให้ตรวจสอบได้ง่าย</p></div><button className="select-button" onClick={() => void loadLots()} disabled={loading}>↻ รีเฟรช</button></div>
      <div className="lot-filters"><input value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void loadLots(); }} placeholder="ค้นหาสินค้า, SKU หรือ Lot..." /><select value={filter} onChange={(e) => setFilter(e.target.value)}><option value="all">ทุกสถานะ</option><option value="expired">หมดอายุแล้ว</option><option value="expiring">ใกล้หมดอายุ</option><option value="valid">ปกติ</option><option value="no_expiry">ไม่ระบุวันหมดอายุ</option><option value="depleted">Lot หมดแล้ว</option></select><button className="select-button" onClick={() => void loadLots()} disabled={loading}>ค้นหา</button></div>
      {loading ? <div className="table-empty">กำลังโหลดข้อมูล Lot...</div> : lots.length === 0 ? <div className="table-empty">ไม่พบ Lot ตามเงื่อนไขที่เลือก</div> : <div className="staff-table-wrap"><table className="staff-table lot-table"><thead><tr><th>สินค้า / SKU</th><th>Lot Number</th><th>รับเข้า</th><th>หมดอายุ</th><th>รับเข้า / คงเหลือ</th><th>ต้นทุน/ชิ้น</th><th>สถานะ</th></tr></thead><tbody>{lots.map((lot) => <tr key={lot.id}><td><strong>{lot.productName}</strong><small>{lot.productCode}</small></td><td>{lot.lotNumber}</td><td>{lot.receivedDate}</td><td>{lot.expiryDate || "ไม่ระบุ"}{lot.daysToExpiry !== null && lot.remainingQty > 0 && <small>{lot.daysToExpiry < 0 ? `หมดอายุ ${Math.abs(lot.daysToExpiry)} วัน` : lot.daysToExpiry === 0 ? "หมดอายุวันนี้" : `อีก ${lot.daysToExpiry} วัน`}</small>}</td><td><strong>{lot.receivedQty.toLocaleString("th-TH")} / {lot.remainingQty.toLocaleString("th-TH")} ชิ้น</strong></td><td>{money(lot.unitCostSatang)}</td><td><span className={`staff-status ${statusClass[lot.expiryStatus]}`}>{statusLabel[lot.expiryStatus]}</span></td></tr>)}</tbody></table></div>}
      <p className="staff-hint category-note">Lot ที่หมดอายุแล้วจะไม่ถูกนำไปจัดสรรในแผน FEFO · หน้านี้เป็นการติดตาม Lot เท่านั้น ยังไม่มีการปรับยอดคงเหลือ</p>
    </section>
    <section className="panel product-panel">
      <div className="panel-heading"><div><h3>ทดลองจัดสรรตาม FEFO</h3><p>First Expired, First Out — เลือก Lot ที่หมดอายุก่อนตามลำดับ โดยไม่ตัดสต็อกจริง</p></div></div>
      <div className="fefo-form"><label>สินค้า<select value={productId} onChange={(e) => { setProductId(e.target.value); setFefoResult(null); }}><option value="">เลือกสินค้า</option>{products.map((product) => <option key={product.id} value={product.id}>{product.name} ({product.productCode})</option>)}</select></label><label>จำนวนที่ต้องการ (ชิ้น)<input type="number" min="1" step="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} /></label><button className="primary-button" onClick={() => void previewFefo()} disabled={busy || !productId}>{busy ? "กำลังคำนวณ..." : "คำนวณลำดับ FEFO"}</button></div>
      {fefoResult && <div className="fefo-result"><div className={fefoResult.canFulfill ? "staff-success" : "form-error"}>{fefoResult.canFulfill ? `จัดสรรได้ครบ ${fefoResult.plannedQty} ชิ้น` : `สต็อกที่จัดสรรได้ ${fefoResult.plannedQty} ชิ้น · ขาด ${fefoResult.unfulfilledQty} ชิ้น`}</div>{allocations.length > 0 && <div className="staff-table-wrap"><table className="staff-table lot-table"><thead><tr><th>ลำดับ</th><th>Lot</th><th>วันหมดอายุ</th><th>คงเหลือ</th><th>แผนจัดสรร</th></tr></thead><tbody>{allocations.map((item, index) => <tr key={item.lotId}><td>{index + 1}</td><td>{item.lotNumber}</td><td>{item.expiryDate || "ไม่ระบุ"}</td><td>{item.availableQty}</td><td><strong>{item.allocateQty}</strong></td></tr>)}</tbody></table></div>}<p className="staff-hint">{fefoResult.note}</p></div>}
    </section>
  </div>;
}

type PurchaseSupplier = {
  id: string; supplierCode: string | null; name: string; phone: string | null;
  email?: string | null; address?: string | null; taxId?: string | null; notes?: string | null;
  isActive: number; createdAt?: string;
};
type PurchaseOrderRow = {
  id: string; poNumber: string; supplierId: string; supplierName: string; status: string;
  subtotalSatang: number; vatSatang: number; totalSatang: number; expectedDate: string | null;
  createdAt: string; note: string | null; itemCount: number; orderedQuantity: number; receivedQuantity: number;
};
type PurchaseOrderLine = {
  id: string; productId: string; productCode: string; productName: string; orderedQty: number;
  cancelledQty: number; unitCostSatang: number; receivedQty: number; reservedQty: number; remainingQty: number;
};
type PurchaseOrderDetail = { purchaseOrder: PurchaseOrderRow & { createdByName: string }; items: PurchaseOrderLine[] };
type PurchaseLineInput = { productId: string; orderedQty: string; unitCost: string };

function PurchasingManagement({ user }: { user: User }) {
  const [suppliers, setSuppliers] = useState<PurchaseSupplier[]>([]);
  const [products, setProducts] = useState<StockProduct[]>([]);
  const [orders, setOrders] = useState<PurchaseOrderRow[]>([]);
  const [supplierEditing, setSupplierEditing] = useState<PurchaseSupplier | null>(null);
  const [supplierName, setSupplierName] = useState("");
  const [supplierCode, setSupplierCode] = useState("");
  const [supplierPhone, setSupplierPhone] = useState("");
  const [supplierEmail, setSupplierEmail] = useState("");
  const [supplierAddress, setSupplierAddress] = useState("");
  const [supplierTaxId, setSupplierTaxId] = useState("");
  const [supplierNotes, setSupplierNotes] = useState("");
  const [poEditing, setPoEditing] = useState<string | null>(null);
  const [poSupplierId, setPoSupplierId] = useState("");
  const [expectedDate, setExpectedDate] = useState("");
  const [poNote, setPoNote] = useState("");
  const [poLines, setPoLines] = useState<PurchaseLineInput[]>([{ productId: "", orderedQty: "1", unitCost: "0.00" }]);
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [detail, setDetail] = useState<PurchaseOrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const isOwner = user.role === "owner";
  const money = (satang: number) => `฿${(Number(satang || 0) / 100).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const statusLabels: Record<string, string> = {
    draft: "ฉบับร่าง", ordered: "ส่งสั่งซื้อแล้ว", partially_received: "รับบางส่วน",
    received: "รับครบแล้ว", closed: "ปิด PO", cancelled: "ยกเลิก",
  };

  async function loadData() {
    setLoading(true); setError("");
    try {
      const [supplierData, productData, poData] = await Promise.all([
        apiRequest<{ suppliers: PurchaseSupplier[] }>(`/api/suppliers${isOwner ? "?includeInactive=1" : ""}`),
        apiRequest<{ products: StockProduct[] }>("/api/products?active=1"),
        apiRequest<{ purchaseOrders: PurchaseOrderRow[] }>("/api/purchase-orders"),
      ]);
      setSuppliers(supplierData.suppliers); setProducts(productData.products); setOrders(poData.purchaseOrders);
      if (!poSupplierId && supplierData.suppliers.find((item) => item.isActive === 1)) setPoSupplierId(supplierData.suppliers.find((item) => item.isActive === 1)!.id);
    } catch (err) { setError(err instanceof Error ? err.message : "โหลดข้อมูลจัดซื้อไม่สำเร็จ"); }
    finally { setLoading(false); }
  }
  useEffect(() => { void loadData(); }, []);

  function resetSupplierForm() {
    setSupplierEditing(null); setSupplierName(""); setSupplierCode(""); setSupplierPhone("");
    setSupplierEmail(""); setSupplierAddress(""); setSupplierTaxId(""); setSupplierNotes("");
  }
  function editSupplier(item: PurchaseSupplier) {
    setSupplierEditing(item); setSupplierName(item.name); setSupplierCode(item.supplierCode ?? "");
    setSupplierPhone(item.phone ?? ""); setSupplierEmail(item.email ?? ""); setSupplierAddress(item.address ?? "");
    setSupplierTaxId(item.taxId ?? ""); setSupplierNotes(item.notes ?? "");
  }
  async function saveSupplier(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!isOwner) return;
    setBusy(true); setError(""); setNotice("");
    const payload = { name: supplierName, supplierCode, phone: supplierPhone, email: supplierEmail, address: supplierAddress, taxId: supplierTaxId, notes: supplierNotes };
    try {
      if (supplierEditing) await apiRequest(`/api/suppliers/${encodeURIComponent(supplierEditing.id)}`, { method: "PATCH", body: JSON.stringify(payload) });
      else await apiRequest("/api/suppliers", { method: "POST", body: JSON.stringify(payload) });
      setNotice(supplierEditing ? "แก้ไขข้อมูลผู้จำหน่ายสำเร็จ" : "เพิ่มผู้จำหน่ายสำเร็จ"); resetSupplierForm(); await loadData();
    } catch (err) { setError(err instanceof Error ? err.message : "บันทึกผู้จำหน่ายไม่สำเร็จ"); }
    finally { setBusy(false); }
  }
  async function toggleSupplier(item: PurchaseSupplier) {
    const next = item.isActive !== 1;
    if (!window.confirm(next ? `เปิดใช้งาน ${item.name} หรือไม่?` : `ปิดใช้งาน ${item.name} หรือไม่?`)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await apiRequest(`/api/suppliers/${encodeURIComponent(item.id)}`, { method: "PATCH", body: JSON.stringify({ isActive: next }) });
      setNotice(next ? "เปิดใช้งานผู้จำหน่ายแล้ว" : "ปิดใช้งานผู้จำหน่ายแล้ว"); await loadData();
    } catch (err) { setError(err instanceof Error ? err.message : "เปลี่ยนสถานะผู้จำหน่ายไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  function resetPoForm() {
    setPoEditing(null); setPoNote(""); setExpectedDate("");
    setPoLines([{ productId: "", orderedQty: "1", unitCost: "0.00" }]);
    if (suppliers.find((item) => item.isActive === 1)) setPoSupplierId(suppliers.find((item) => item.isActive === 1)!.id);
  }
  function updatePoLine(index: number, key: keyof PurchaseLineInput, value: string) {
    setPoLines((current) => current.map((line, i) => i === index ? { ...line, [key]: value } : line));
  }
  function addPoLine() { setPoLines((current) => [...current, { productId: "", orderedQty: "1", unitCost: "0.00" }]); }
  function removePoLine(index: number) { setPoLines((current) => current.length > 1 ? current.filter((_, i) => i !== index) : current); }
  async function startEditPo(id: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      const data = await apiRequest<PurchaseOrderDetail>(`/api/purchase-orders/${encodeURIComponent(id)}`);
      if (data.purchaseOrder.status !== "draft") throw new Error("แก้ไขได้เฉพาะ PO สถานะฉบับร่าง");
      setPoEditing(id); setPoSupplierId(data.purchaseOrder.supplierId); setExpectedDate(data.purchaseOrder.expectedDate ?? "");
      setPoNote(data.purchaseOrder.note ?? "");
      setPoLines(data.items.map((line) => ({ productId: line.productId, orderedQty: String(line.orderedQty), unitCost: (line.unitCostSatang / 100).toFixed(2) })));
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) { setError(err instanceof Error ? err.message : "โหลด PO ไม่สำเร็จ"); }
    finally { setBusy(false); }
  }
  async function savePo(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!isOwner) return;
    setBusy(true); setError(""); setNotice("");
    const items = poLines.map((line) => ({ productId: line.productId, orderedQty: Number(line.orderedQty), unitCostSatang: Math.round(Number(line.unitCost) * 100) }));
    if (!poSupplierId || items.some((line) => !line.productId || !Number.isSafeInteger(line.orderedQty) || line.orderedQty < 1 || !Number.isSafeInteger(line.unitCostSatang) || line.unitCostSatang < 0)) {
      setError("กรุณาเลือกผู้จำหน่าย สินค้า จำนวนสั่ง และต้นทุนให้ครบทุกบรรทัด"); setBusy(false); return;
    }
    try {
      const url = poEditing ? `/api/purchase-orders/${encodeURIComponent(poEditing)}` : "/api/purchase-orders";
      await apiRequest(url, { method: poEditing ? "PATCH" : "POST", body: JSON.stringify({ supplierId: poSupplierId, expectedDate: expectedDate || null, note: poNote, items }) });
      setNotice(poEditing ? "แก้ไขใบสั่งซื้อฉบับร่างสำเร็จ" : "สร้างใบสั่งซื้อฉบับร่างสำเร็จ"); resetPoForm(); await loadData();
    } catch (err) { setError(err instanceof Error ? err.message : "บันทึกใบสั่งซื้อไม่สำเร็จ"); }
    finally { setBusy(false); }
  }
  async function openDetail(id: string) {
    setBusy(true); setError("");
    try { setDetail(await apiRequest<PurchaseOrderDetail>(`/api/purchase-orders/${encodeURIComponent(id)}`)); }
    catch (err) { setError(err instanceof Error ? err.message : "โหลดรายละเอียด PO ไม่สำเร็จ"); }
    finally { setBusy(false); }
  }
  async function poAction(item: PurchaseOrderRow, action: "order" | "cancel" | "close") {
    let body = "{}";
    if (action === "order" && !window.confirm(`ยืนยันส่งสั่งซื้อ ${item.poNumber} ไปยังผู้จำหน่ายหรือไม่?`)) return;
    if (action === "cancel") { const reason = window.prompt("กรุณาระบุเหตุผลการยกเลิก PO"); if (!reason || reason.trim().length < 3) return; body = JSON.stringify({ reason }); }
    if (action === "close" && !window.confirm(`ยืนยันปิดใบสั่งซื้อ ${item.poNumber}? จะไม่สามารถรับสินค้าเพิ่มจาก PO นี้ได้`)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await apiRequest(`/api/purchase-orders/${encodeURIComponent(item.id)}/${action}`, { method: "POST", body });
      setNotice(action === "order" ? "ส่งสั่งซื้อเรียบร้อย" : action === "cancel" ? "ยกเลิก PO แล้ว" : "ปิด PO แล้ว");
      if (detail?.purchaseOrder.id === item.id) await openDetail(item.id);
      await loadData();
    } catch (err) { setError(err instanceof Error ? err.message : "ดำเนินการกับ PO ไม่สำเร็จ"); }
    finally { setBusy(false); }
  }
  const visibleOrders = orders.filter((item) => (statusFilter === "all" || item.status === statusFilter) && `${item.poNumber} ${item.supplierName}`.toLocaleLowerCase("th").includes(search.trim().toLocaleLowerCase("th")));
  const draftTotalSatang = poLines.reduce((sum, line) => sum + Math.max(0, Number(line.orderedQty) || 0) * Math.max(0, Math.round((Number(line.unitCost) || 0) * 100)), 0);
  return <div className="purchasing-layout">
    {error && <div className="form-error" role="alert">{error}</div>}{notice && <div className="staff-success" role="status">{notice}</div>}
    <section className="panel product-panel">
      <div className="panel-heading"><div><h3>ข้อมูลผู้จำหน่าย (Supplier)</h3><p>จัดเก็บข้อมูลติดต่อและสถานะผู้จำหน่ายเพื่อใช้กับใบสั่งซื้อและใบรับสินค้า</p></div><span className="staff-role-chip">{suppliers.filter((item) => item.isActive === 1).length} รายที่ใช้งาน</span></div>
      {isOwner && <form className="purchasing-supplier-form" onSubmit={saveSupplier}>
        <label>ชื่อผู้จำหน่าย<input value={supplierName} onChange={(e) => setSupplierName(e.target.value)} minLength={2} maxLength={160} required placeholder="ชื่อบริษัท / ร้านค้า" /></label>
        <label>รหัส Supplier<input value={supplierCode} onChange={(e) => setSupplierCode(e.target.value)} maxLength={40} placeholder="SUP001" /></label>
        <label>เบอร์โทรศัพท์<input value={supplierPhone} onChange={(e) => setSupplierPhone(e.target.value)} maxLength={40} placeholder="เบอร์ติดต่อ" /></label>
        <label>อีเมล<input type="email" value={supplierEmail} onChange={(e) => setSupplierEmail(e.target.value)} maxLength={160} placeholder="supplier@example.com" /></label>
        <label>เลขประจำตัวผู้เสียภาษี<input value={supplierTaxId} onChange={(e) => setSupplierTaxId(e.target.value)} maxLength={20} placeholder="ถ้ามี" /></label>
        <label className="purchasing-wide">ที่อยู่<input value={supplierAddress} onChange={(e) => setSupplierAddress(e.target.value)} maxLength={500} placeholder="ที่อยู่ผู้จำหน่าย (ไม่บังคับ)" /></label>
        <label className="purchasing-wide">หมายเหตุ<input value={supplierNotes} onChange={(e) => setSupplierNotes(e.target.value)} maxLength={500} placeholder="เงื่อนไขการชำระเงิน / ข้อมูลเพิ่มเติม" /></label>
        <div className="purchasing-form-actions"><button className="primary-button" disabled={busy}>{supplierEditing ? "บันทึกการแก้ไข Supplier" : "＋ เพิ่ม Supplier"}</button>{supplierEditing && <button type="button" className="select-button" onClick={resetSupplierForm} disabled={busy}>ยกเลิก</button>}</div>
      </form>}
      {loading ? <div className="table-empty">กำลังโหลดผู้จำหน่าย...</div> : suppliers.length === 0 ? <div className="table-empty">ยังไม่มีข้อมูลผู้จำหน่าย</div> : <div className="staff-table-wrap"><table className="staff-table purchasing-table"><thead><tr><th>รหัส / ผู้จำหน่าย</th><th>เบอร์โทร</th><th>อีเมล</th><th>สถานะ</th>{isOwner && <th>จัดการ</th>}</tr></thead><tbody>{suppliers.map((item) => <tr key={item.id}><td><strong>{item.name}</strong><small>{item.supplierCode || "ไม่มีรหัส"}</small></td><td>{item.phone || "—"}</td><td>{item.email || "—"}</td><td><span className={`staff-status ${item.isActive === 1 ? "is-active" : "is-inactive"}`}>{item.isActive === 1 ? "ใช้งาน" : "ปิดใช้งาน"}</span></td>{isOwner && <td><div className="stockin-actions-inline"><button type="button" className="text-action" onClick={() => editSupplier(item)} disabled={busy}>แก้ไข</button><button type="button" className="text-action" onClick={() => void toggleSupplier(item)} disabled={busy}>{item.isActive === 1 ? "ปิดใช้งาน" : "เปิดใช้งาน"}</button></div></td>}</tr>)}</tbody></table></div>}
    </section>

    {isOwner && <section className="panel product-panel">
      <div className="panel-heading"><div><h3>{poEditing ? "แก้ไขใบสั่งซื้อ (Draft)" : "สร้างใบสั่งซื้อ (Purchase Order)"}</h3><p>กำหนดผู้จำหน่าย สินค้า จำนวนสั่ง ต้นทุนต่อหน่วย และวันที่คาดว่าจะได้รับ</p></div><span className="staff-role-chip">Owner Only</span></div>
      <form className="purchasing-po-form" onSubmit={savePo}>
        <label>ผู้จำหน่าย<select value={poSupplierId} onChange={(e) => setPoSupplierId(e.target.value)} required><option value="">เลือกผู้จำหน่าย</option>{suppliers.filter((item) => item.isActive === 1).map((item) => <option key={item.id} value={item.id}>{item.supplierCode ? `${item.supplierCode} · ` : ""}{item.name}</option>)}</select></label>
        <label>วันที่คาดว่าจะได้รับ<input type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} /></label>
        <label className="purchasing-wide">หมายเหตุ / เงื่อนไข<input value={poNote} onChange={(e) => setPoNote(e.target.value)} maxLength={500} placeholder="เช่น เงื่อนไขส่งของ / เครดิต" /></label>
        <div className="purchasing-lines"><div className="stockin-lines-head"><strong>รายการสินค้าใน PO</strong><button type="button" className="text-action" onClick={addPoLine}>＋ เพิ่มสินค้า</button></div>
          {poLines.map((line, index) => <div className="purchasing-line" key={index}>
            <label>สินค้า<select value={line.productId} onChange={(e) => updatePoLine(index, "productId", e.target.value)} required><option value="">เลือกสินค้า</option>{products.map((item) => <option key={item.id} value={item.id}>{item.productCode} · {item.name}</option>)}</select></label>
            <label>จำนวนสั่ง (ชิ้น)<input type="number" min="1" max="100000" step="1" value={line.orderedQty} onChange={(e) => updatePoLine(index, "orderedQty", e.target.value)} required /></label>
            <label>ต้นทุน/ชิ้น (บาท)<input type="number" min="0" step="0.01" value={line.unitCost} onChange={(e) => updatePoLine(index, "unitCost", e.target.value)} required /></label>
            <button type="button" className="text-action" onClick={() => removePoLine(index)} disabled={poLines.length === 1}>ลบ</button>
          </div>)}
        </div>
        <div className="purchasing-total"><span>มูลค่ารวมตามต้นทุนที่ตกลง (ยังไม่แยก VAT)</span><strong>{money(draftTotalSatang)}</strong></div>
        <div className="purchasing-form-actions"><button className="primary-button" disabled={busy || !suppliers.some((item) => item.isActive === 1) || !products.length}>{busy ? "กำลังบันทึก..." : poEditing ? "บันทึก PO ฉบับร่าง" : "＋ บันทึก PO เป็น Draft"}</button>{poEditing && <button type="button" className="select-button" disabled={busy} onClick={resetPoForm}>ยกเลิกการแก้ไข</button>}</div>
      </form>
    </section>}

    <section className="panel product-panel">
      <div className="panel-heading"><div><h3>รายการใบสั่งซื้อ</h3><p>ติดตามจำนวนสั่ง จำนวนรับที่อนุมัติแล้ว และสถานะของ PO</p></div><button className="select-button" onClick={() => void loadData()} disabled={loading || busy}>↻ รีเฟรช</button></div>
      <div className="purchasing-filters"><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ค้นหาเลขที่ PO หรือผู้จำหน่าย..."/><select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="all">ทุกสถานะ</option><option value="draft">ฉบับร่าง</option><option value="ordered">ส่งสั่งซื้อแล้ว</option><option value="partially_received">รับบางส่วน</option><option value="received">รับครบแล้ว</option><option value="closed">ปิด PO</option><option value="cancelled">ยกเลิก</option></select></div>
      {loading ? <div className="table-empty">กำลังโหลดใบสั่งซื้อ...</div> : visibleOrders.length === 0 ? <div className="table-empty">ไม่พบใบสั่งซื้อ</div> : <div className="staff-table-wrap"><table className="staff-table purchasing-table"><thead><tr><th>เลขที่ PO / วันที่</th><th>ผู้จำหน่าย</th><th>รายการ</th><th>จำนวนสั่ง / รับแล้ว</th><th>มูลค่า</th><th>สถานะ</th><th>การดำเนินการ</th></tr></thead><tbody>{visibleOrders.map((item) => <tr key={item.id}>
        <td><strong>{item.poNumber}</strong><small>{new Date(item.createdAt).toLocaleDateString("th-TH")}{item.expectedDate ? ` · คาดรับ ${item.expectedDate}` : ""}</small></td>
        <td>{item.supplierName}</td><td>{item.itemCount} รายการ</td><td>{item.orderedQuantity} / {item.receivedQuantity} ชิ้น</td><td><strong>{money(item.totalSatang)}</strong></td>
        <td><span className={`staff-status ${["received","closed"].includes(item.status) ? "is-active" : item.status === "cancelled" ? "is-inactive" : "is-warning"}`}>{statusLabels[item.status] || item.status}</span></td>
        <td><div className="stockin-actions-inline"><button type="button" className="text-action" onClick={() => void openDetail(item.id)} disabled={busy}>รายละเอียด</button>{isOwner && item.status === "draft" && <><button type="button" className="text-action" onClick={() => void startEditPo(item.id)} disabled={busy}>แก้ไข</button><button type="button" className="text-action" onClick={() => void poAction(item, "order")} disabled={busy}>ส่งสั่งซื้อ</button></>}{isOwner && ["ordered","partially_received"].includes(item.status) && <button type="button" className="text-action" onClick={() => void poAction(item, "cancel")} disabled={busy}>ยกเลิก</button>}{isOwner && ["ordered","partially_received","received"].includes(item.status) && <button type="button" className="text-action" onClick={() => void poAction(item, "close")} disabled={busy}>ปิด PO</button>}</div></td>
      </tr>)}</tbody></table></div>}
    </section>
    {detail && <section className="panel product-panel">
      <div className="panel-heading"><div><h3>รายละเอียด PO: {detail.purchaseOrder.poNumber}</h3><p>{detail.purchaseOrder.supplierName} · สร้างโดย {detail.purchaseOrder.createdByName} · สถานะ {statusLabels[detail.purchaseOrder.status] || detail.purchaseOrder.status}</p></div><button className="select-button" onClick={() => setDetail(null)}>ปิดรายละเอียด</button></div>
      <div className="staff-table-wrap"><table className="staff-table purchasing-table"><thead><tr><th>สินค้า / SKU</th><th>จำนวนสั่ง</th><th>รับแล้ว</th><th>รอรับในใบรับสินค้า</th><th>คงเหลือที่รับได้</th><th>ต้นทุน/ชิ้น</th></tr></thead><tbody>{detail.items.map((line) => <tr key={line.id}><td><strong>{line.productName}</strong><small>{line.productCode}</small></td><td>{line.orderedQty}</td><td>{line.receivedQty}</td><td>{line.reservedQty}</td><td><strong>{line.remainingQty}</strong></td><td>{money(line.unitCostSatang)}</td></tr>)}</tbody></table></div>
      <div className="purchasing-detail-total"><span>มูลค่า PO (ไม่แยก VAT)</span><strong>{money(detail.purchaseOrder.totalSatang)}</strong></div>
      <p className="staff-hint">เมื่อรับสินค้าผ่านเมนู “รับสินค้าเข้า” และ Owner อนุมัติใบรับแล้ว ระบบจะอัปเดตจำนวนรับและสถานะ PO โดยอัตโนมัติ</p>
    </section>}
  </div>;
}

type StockProduct = { id: string; productCode: string; name: string; unitName: string | null; isActive: number };
type Supplier = { id: string; supplierCode: string | null; name: string; phone: string | null; isActive: number };
type Receipt = { id: string; receiptNumber: string; status: string; receivedAt: string; supplierName: string; purchaseOrderId?: string | null; purchaseOrderNumber?: string | null; createdByName: string | null; itemCount: number; totalQuantity: number };
type ReceiptLine = { productId: string; purchaseOrderItemId: string | null; remainingQty?: number; lotNumber: string; quantity: string; unitCost: string; expiryDate: string };

function StockInManagement({ user }: { user: User }) {
  const [products, setProducts] = useState<StockProduct[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [purchaseOrderId, setPurchaseOrderId] = useState("");
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrderRow[]>([]);
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<ReceiptLine[]>([{ productId: "", purchaseOrderItemId: null, lotNumber: "", quantity: "1", unitCost: "0.00", expiryDate: "" }]);
  const [supplierName, setSupplierName] = useState("");
  const [supplierCode, setSupplierCode] = useState("");
  const [supplierPhone, setSupplierPhone] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadData() {
    setLoading(true); setError("");
    try {
      const [p, s, r, po] = await Promise.all([
        apiRequest<{ products: StockProduct[] }>("/api/products?active=1"),
        apiRequest<{ suppliers: Supplier[] }>("/api/suppliers"),
        apiRequest<{ receipts: Receipt[] }>("/api/goods-receipts"),
        apiRequest<{ purchaseOrders: PurchaseOrderRow[] }>("/api/purchase-orders"),
      ]);
      setProducts(p.products); setSuppliers(s.suppliers); setReceipts(r.receipts);
      setPurchaseOrders(po.purchaseOrders.filter((item) => ["ordered", "partially_received"].includes(item.status)));
      if (!supplierId && s.suppliers.length) setSupplierId(s.suppliers[0].id);
    } catch (err) { setError(err instanceof Error ? err.message : "โหลดข้อมูลรับสินค้าไม่สำเร็จ"); }
    finally { setLoading(false); }
  }
  useEffect(() => { void loadData(); }, []);

  function updateLine(index: number, key: "productId" | "lotNumber" | "quantity" | "unitCost" | "expiryDate", value: string) {
    setLines((current) => current.map((line, i) => i === index ? { ...line, [key]: value } : line));
  }
  function addLine() { if (purchaseOrderId) return; setLines((current) => [...current, { productId: "", purchaseOrderItemId: null, lotNumber: "", quantity: "1", unitCost: "0.00", expiryDate: "" }]); }
  function removeLine(index: number) { if (purchaseOrderId) return; setLines((current) => current.length > 1 ? current.filter((_, i) => i !== index) : current); }

  async function selectPurchaseOrder(id: string) {
    setPurchaseOrderId(id); setError(""); setNotice("");
    if (!id) {
      setLines([{ productId: "", purchaseOrderItemId: null, lotNumber: "", quantity: "1", unitCost: "0.00", expiryDate: "" }]);
      return;
    }
    setBusy(true);
    try {
      const data = await apiRequest<{ purchaseOrder: PurchaseOrderRow; items: PurchaseOrderLine[] }>(`/api/purchase-orders/${encodeURIComponent(id)}`);
      if (!["ordered", "partially_received"].includes(data.purchaseOrder.status)) throw new Error("PO นี้ไม่อยู่ในสถานะที่รับสินค้าได้");
      const available = data.items.filter((item) => item.remainingQty > 0);
      if (!available.length) throw new Error("PO นี้ไม่มีจำนวนคงเหลือที่รับได้แล้ว");
      setSupplierId(data.purchaseOrder.supplierId);
      setLines(available.map((item) => ({
        productId: item.productId, purchaseOrderItemId: item.id, remainingQty: item.remainingQty,
        lotNumber: "", quantity: String(item.remainingQty), unitCost: (item.unitCostSatang / 100).toFixed(2), expiryDate: "",
      })));
      setNotice(`โหลดรายการจาก ${data.purchaseOrder.poNumber} แล้ว · ปรับจำนวนรับได้ไม่เกินจำนวนคงเหลือของ PO`);
    } catch (err) {
      setPurchaseOrderId(""); setLines([{ productId: "", purchaseOrderItemId: null, lotNumber: "", quantity: "1", unitCost: "0.00", expiryDate: "" }]);
      setError(err instanceof Error ? err.message : "โหลด PO ไม่สำเร็จ");
    } finally { setBusy(false); }
  }

  async function createSupplier(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const result = await apiRequest<{ supplier: Supplier }>("/api/suppliers", { method: "POST", body: JSON.stringify({ name: supplierName, supplierCode, phone: supplierPhone }) });
      setSupplierName(""); setSupplierCode(""); setSupplierPhone(""); setNotice("เพิ่มผู้จำหน่ายสำเร็จ");
      await loadData(); setSupplierId(result.supplier.id);
    } catch (err) { setError(err instanceof Error ? err.message : "เพิ่มผู้จำหน่ายไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  async function createReceipt(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    if (!supplierId) { setError("กรุณาเพิ่มและเลือกผู้จำหน่ายก่อน"); setBusy(false); return; }
    const items = lines.map((line) => ({ productId: line.productId, purchaseOrderItemId: line.purchaseOrderItemId, lotNumber: line.lotNumber.trim(), quantity: Number(line.quantity), unitCostSatang: Math.round(Number(line.unitCost) * 100), expiryDate: line.expiryDate || null }));
    if (items.some((item, index) => !item.productId || !item.lotNumber || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || !Number.isFinite(item.unitCostSatang) || item.unitCostSatang < 0 || (purchaseOrderId && item.quantity > Number(lines[index].remainingQty ?? 0)))) {
      setError("กรุณาตรวจสอบสินค้า Lot จำนวน และต้นทุนต่อหน่วยทุกบรรทัด"); setBusy(false); return;
    }
    try {
      const result = await apiRequest<{ receipt: { id: string; receiptNumber: string } }>("/api/goods-receipts", { method: "POST", body: JSON.stringify({ supplierId, purchaseOrderId: purchaseOrderId || null, note, items }) });
      setNote(""); setPurchaseOrderId(""); setLines([{ productId: "", purchaseOrderItemId: null, lotNumber: "", quantity: "1", unitCost: "0.00", expiryDate: "" }]);
      setNotice(`สร้างใบรับสินค้า ${result.receipt.receiptNumber} เป็น Draft แล้ว`); await loadData();
    } catch (err) { setError(err instanceof Error ? err.message : "สร้างใบรับสินค้าไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  async function receiptAction(id: string, action: "submit" | "approve" | "reject") {
    let body: string | undefined;
    if (action === "reject") { const reason = window.prompt("กรุณาระบุเหตุผลที่ปฏิเสธใบรับสินค้า"); if (!reason) return; body = JSON.stringify({ reason }); }
    if (action === "approve" && !window.confirm("ยืนยันอนุมัติ? ระบบจะเพิ่มจำนวนสินค้าเข้าสต็อกจริงและสร้าง Lot/Stock Movement")) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await apiRequest(`/api/goods-receipts/${id}/${action}`, { method: "POST", body: body ?? "{}" });
      setNotice(action === "submit" ? "ส่งใบรับสินค้าให้ Owner ตรวจสอบแล้ว" : action === "approve" ? "อนุมัติใบรับสินค้าและเพิ่มสต็อกสำเร็จ" : "ปฏิเสธใบรับสินค้าแล้ว");
      await loadData();
    } catch (err) { setError(err instanceof Error ? err.message : "ดำเนินการไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  const statusLabel: Record<string, string> = { draft: "Draft · ฉบับร่าง", submitted: "รอ Owner อนุมัติ", approved: "อนุมัติแล้ว", rejected: "ปฏิเสธ", cancelled: "ยกเลิก" };
  return <div className="stockin-layout">
    {error && <div className="form-error" role="alert">{error}</div>}{notice && <div className="staff-success" role="status">{notice}</div>}
    {user.role === "owner" && <section className="panel product-panel"><div className="panel-heading"><div><h3>จัดการผู้จำหน่าย</h3><p>เพิ่มผู้จำหน่ายเพื่อใช้ในใบรับสินค้า</p></div></div>
      <form className="stockin-supplier-form" onSubmit={createSupplier}><label>ชื่อผู้จำหน่าย<input value={supplierName} onChange={(e) => setSupplierName(e.target.value)} minLength={2} maxLength={160} required placeholder="เช่น บริษัท ตัวอย่าง จำกัด" /></label><label>รหัสผู้จำหน่าย<input value={supplierCode} onChange={(e) => setSupplierCode(e.target.value)} maxLength={40} placeholder="เช่น SUP001" /></label><label>เบอร์โทรศัพท์<input value={supplierPhone} onChange={(e) => setSupplierPhone(e.target.value)} maxLength={40} placeholder="เบอร์โทรศัพท์" /></label><button className="primary-button" disabled={busy}>＋ เพิ่มผู้จำหน่าย</button></form>
    </section>}
    <section className="panel product-panel"><div className="panel-heading"><div><h3>สร้างใบรับสินค้าเข้า</h3><p>สร้างใบรับสินค้าแบบ Quick Stock In หรืออ้างอิง PO · บันทึกเป็น Draft ก่อนส่งให้ Owner ตรวจสอบ · ยังไม่เพิ่มสต็อกจริง</p></div></div>
      <form onSubmit={createReceipt} className="stockin-form">
        <label>อ้างอิงใบสั่งซื้อ (PO)<select value={purchaseOrderId} onChange={(e) => void selectPurchaseOrder(e.target.value)}><option value="">รับสินค้าแบบไม่อ้างอิง PO (Quick Stock In)</option>{purchaseOrders.map((po) => <option key={po.id} value={po.id}>{po.poNumber} · {po.supplierName} · {po.status === "partially_received" ? "รับบางส่วน" : "รอรับ"}</option>)}</select></label>
        <label>ผู้จำหน่าย<select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} required disabled={Boolean(purchaseOrderId)}><option value="">เลือกผู้จำหน่าย</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.supplierCode ? `${s.supplierCode} · ` : ""}{s.name}</option>)}</select></label>
        <label className="stockin-note">หมายเหตุ<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="หมายเหตุเพิ่มเติม (ถ้ามี)" /></label>
        <div className="stockin-lines"><div className="stockin-lines-head"><strong>รายการสินค้า {purchaseOrderId ? "(อ้างอิง PO)" : ""}</strong>{!purchaseOrderId && <button type="button" className="text-action" onClick={addLine}>＋ เพิ่มรายการ</button>}</div>
          {lines.map((line, index) => <div className="stockin-line" key={index}>
            <label>สินค้า<select value={line.productId} onChange={(e) => updateLine(index, "productId", e.target.value)} required disabled={Boolean(purchaseOrderId)}><option value="">เลือกสินค้า</option>{products.map((p) => <option key={p.id} value={p.id}>{p.productCode} · {p.name}</option>)}</select>{line.remainingQty !== undefined && <small>จำนวนที่รับได้อีก {line.remainingQty} ชิ้น</small>}</label>
            <label>Lot Number<input value={line.lotNumber} onChange={(e) => updateLine(index, "lotNumber", e.target.value)} maxLength={80} required placeholder="ระบุ Lot" /></label>
            <label>จำนวนรับ (ชิ้น)<input type="number" min="1" step="1" value={line.quantity} onChange={(e) => updateLine(index, "quantity", e.target.value)} required /></label>
            <label>ต้นทุน/ชิ้น (บาท)<input type="number" min="0" step="0.01" value={line.unitCost} onChange={(e) => updateLine(index, "unitCost", e.target.value)} required readOnly={Boolean(purchaseOrderId)} /></label>
            <label>วันหมดอายุ<input type="date" value={line.expiryDate} onChange={(e) => updateLine(index, "expiryDate", e.target.value)} /></label>
            <button type="button" className="text-action" onClick={() => removeLine(index)} disabled={Boolean(purchaseOrderId) || lines.length === 1} aria-label="ลบรายการ">ลบ</button>
          </div>)}
        </div>
        <div className="stockin-actions"><button className="primary-button" disabled={busy || !suppliers.length || !products.length}>บันทึกใบรับสินค้าเป็น Draft</button><span className="staff-hint">{!suppliers.length ? "ยังไม่มีผู้จำหน่าย กรุณาให้ Owner เพิ่มผู้จำหน่ายก่อน" : !products.length ? "ยังไม่มีสินค้าที่เปิดใช้งาน" : "หลังบันทึกแล้วจึงกดส่งให้ Owner อนุมัติได้"}</span></div>
      </form>
    </section>
    <section className="panel product-panel"><div className="panel-heading"><div><h3>รายการใบรับสินค้า</h3><p>ตรวจสอบสถานะและดำเนินการตามสิทธิ์</p></div><button className="select-button" onClick={() => void loadData()} disabled={loading || busy}>↻ รีเฟรช</button></div>
      {loading ? <div className="table-empty">กำลังโหลดใบรับสินค้า...</div> : receipts.length === 0 ? <div className="table-empty">ยังไม่มีใบรับสินค้า</div> : <div className="staff-table-wrap"><table className="staff-table stockin-table"><thead><tr><th>เลขที่ใบรับ</th><th>PO อ้างอิง</th><th>ผู้จำหน่าย</th><th>วันที่</th><th>รายการ / จำนวน</th><th>สถานะ</th><th>การดำเนินการ</th></tr></thead><tbody>{receipts.map((r) => <tr key={r.id}><td><strong>{r.receiptNumber}</strong><small>{r.createdByName || "—"}</small></td><td>{r.purchaseOrderNumber || "Quick Stock In"}</td><td>{r.supplierName}</td><td>{new Date(r.receivedAt).toLocaleString("th-TH")}</td><td>{r.itemCount} รายการ / {r.totalQuantity} ชิ้น</td><td><span className={`staff-status ${r.status === "approved" ? "is-active" : r.status === "rejected" ? "is-inactive" : ""}`}>{statusLabel[r.status] || r.status}</span></td><td><div className="stockin-actions-inline">{r.status === "draft" && <button className="text-action" disabled={busy} onClick={() => void receiptAction(r.id, "submit")}>ส่งอนุมัติ</button>}{r.status === "submitted" && user.role === "owner" && <><button className="text-action" disabled={busy} onClick={() => void receiptAction(r.id, "approve")}>อนุมัติ</button><button className="text-action" disabled={busy} onClick={() => void receiptAction(r.id, "reject")}>ปฏิเสธ</button></>}</div></td></tr>)}</tbody></table></div>}
    </section>
  </div>;
}


type PosProduct = {
  id: string; productCode: string; name: string; sellingPriceSatang: number;
  vatPriceMode: "inclusive" | "exclusive" | "exempt"; minimumStock: number;
  unitName: string; availableQty: number; barcodes: string[];
};
type PosCartLine = PosProduct & { quantity: number; scannedBarcode: string | null };
type PosReceiptItem = {
  productId: string; productCode: string; productName: string; barcode?: string | null;
  lotNumber?: string | null; quantity: number; unitPriceSatang: number;
  discountSatang: number; vatSatang: number; lineTotalSatang: number;
  vatPriceMode?: string; vatPriceModeSnapshot?: string;
};
type PosReceipt = {
  id: string; receiptNumber: string; createdAt: string; cashierName: string;
  subtotalSatang: number; discountSatang: number; vatSatang: number; totalSatang: number;
  vatRateBasisPoints: number; paymentMethod: string; cashReceivedSatang: number;
  changeSatang: number; referenceNote?: string | null; status?: string; items: PosReceiptItem[];
};
type PosSaleListItem = {
  id: string; receiptNumber: string; subtotalSatang: number; discountSatang: number;
  vatSatang: number; totalSatang: number; status: string; createdAt: string;
  cashierName: string; paymentMethod: string | null; productCount: number; totalQuantity: number;
};

function allocatePreviewAmount(total: number, weights: number[]): number[] {
  const sum = weights.reduce((value, item) => value + item, 0);
  if (!sum || !total) return weights.map(() => 0);
  const exact = weights.map((weight) => total * weight / sum);
  const result = exact.map(Math.floor);
  let left = total - result.reduce((value, item) => value + item, 0);
  const order = exact.map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (let index = 0; index < left; index += 1) result[order[index].index] += 1;
  return result;
}

function PointOfSale({ user }: { user: User }) {
  const [search, setSearch] = useState("");
  const [products, setProducts] = useState<PosProduct[]>([]);
  const [cart, setCart] = useState<PosCartLine[]>([]);
  const [discountInput, setDiscountInput] = useState("0.00");
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "bank_transfer" | "qr_manual">("cash");
  const [cashReceivedInput, setCashReceivedInput] = useState("");
  const [referenceNote, setReferenceNote] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [receipt, setReceipt] = useState<PosReceipt | null>(null);
  const [clientRequestId, setClientRequestId] = useState<string | null>(null);

  const money = (satang: number) => `฿${(satang / 100).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  async function searchProducts(query = search) {
    setLoading(true); setError(""); setNotice("");
    try {
      const result = await apiRequest<{ products: PosProduct[] }>(`/api/pos/products?search=${encodeURIComponent(query.trim())}`);
      setProducts(result.products);
      const clean = query.trim().toLocaleLowerCase("th");
      const exact = result.products.find((item) => item.productCode.toLocaleLowerCase("th") === clean || item.barcodes.some((barcode) => barcode.toLocaleLowerCase("th") === clean));
      if (clean && exact) {
        addProduct(exact, exact.barcodes.find((barcode) => barcode.toLocaleLowerCase("th") === clean) ?? null);
        setSearch(""); setProducts([]);
      }
    } catch (err) { setError(err instanceof Error ? err.message : "ค้นหาสินค้าไม่สำเร็จ"); }
    finally { setLoading(false); }
  }
  useEffect(() => { void searchProducts(""); }, []);

  function addProduct(product: PosProduct, scannedBarcode: string | null = null) {
    setError(""); setNotice("");
    if (product.availableQty <= 0) { setError(`สินค้า ${product.name} ไม่มีสต็อกที่พร้อมขาย`); return; }
    setCart((current) => {
      const existing = current.find((item) => item.id === product.id);
      if (existing) {
        if (existing.quantity >= product.availableQty) { setError(`สินค้า ${product.name} มีสต็อกพร้อมขาย ${product.availableQty} ชิ้น`); return current; }
        return current.map((item) => item.id === product.id ? { ...item, quantity: item.quantity + 1, scannedBarcode: scannedBarcode ?? item.scannedBarcode } : item);
      }
      return [...current, { ...product, quantity: 1, scannedBarcode }];
    });
    setClientRequestId(null);
  }
  function setQuantity(productId: string, value: number) {
    if (!Number.isSafeInteger(value) || value < 1) {
      setCart((current) => current.filter((item) => item.id !== productId));
    } else {
      setCart((current) => current.map((item) => item.id === productId ? { ...item, quantity: Math.min(value, item.availableQty) } : item));
      const target = cart.find((item) => item.id === productId);
      if (target && value > target.availableQty) setError(`จำนวนเกินสต็อกพร้อมขาย (${target.availableQty} ชิ้น)`);
    }
    setClientRequestId(null);
  }

  const subtotalSatang = cart.reduce((sum, item) => sum + item.sellingPriceSatang * item.quantity, 0);
  const discountParsed = Number(discountInput);
  const discountSatang = Number.isFinite(discountParsed) && discountParsed >= 0 ? Math.round(discountParsed * 100) : 0;
  const safeDiscountSatang = Math.min(discountSatang, subtotalSatang);
  const discountShares = allocatePreviewAmount(safeDiscountSatang, cart.map((item) => item.sellingPriceSatang * item.quantity));
  const linePreviews = cart.map((item, index) => {
    const gross = item.sellingPriceSatang * item.quantity;
    const afterDiscount = gross - (discountShares[index] ?? 0);
    const vat = item.vatPriceMode === "inclusive" ? Math.round(afterDiscount * 700 / 10700)
      : item.vatPriceMode === "exclusive" ? Math.round(afterDiscount * 700 / 10000) : 0;
    return { ...item, discountSatang: discountShares[index] ?? 0, vatSatang: vat,
      totalSatang: item.vatPriceMode === "exclusive" ? afterDiscount + vat : afterDiscount };
  });
  const vatSatang = linePreviews.reduce((sum, item) => sum + item.vatSatang, 0);
  const totalSatang = linePreviews.reduce((sum, item) => sum + item.totalSatang, 0);
  const cashReceivedSatang = Math.max(0, Math.round((Number(cashReceivedInput) || 0) * 100));
  const changeSatang = paymentMethod === "cash" ? Math.max(0, cashReceivedSatang - totalSatang) : 0;

  async function checkout() {
    setError(""); setNotice("");
    if (!cart.length) { setError("กรุณาเพิ่มสินค้าลงตะกร้าก่อน"); return; }
    if (discountParsed < 0 || !Number.isFinite(discountParsed) || discountSatang > subtotalSatang) { setError("ส่วนลดไม่ถูกต้องหรือมากกว่ายอดสินค้า"); return; }
    if (paymentMethod === "cash" && cashReceivedSatang < totalSatang) { setError("กรุณาระบุจำนวนเงินสดที่รับให้ไม่น้อยกว่ายอดสุทธิ"); return; }
    if (!window.confirm(`ยืนยันการขายยอด ${money(totalSatang)} ด้วยวิธี${paymentMethod === "cash" ? "เงินสด" : paymentMethod === "bank_transfer" ? "โอนเงิน" : "QR"} หรือไม่?`)) return;
    setBusy(true);
    const requestId = clientRequestId ?? crypto.randomUUID();
    setClientRequestId(requestId);
    try {
      const result = await apiRequest<{ success: boolean; duplicate?: boolean; sale: PosReceipt }>("/api/sales", {
        method: "POST",
        body: JSON.stringify({
          clientRequestId: requestId,
          items: cart.map((item) => ({ productId: item.id, quantity: item.quantity, barcode: item.scannedBarcode })),
          discountSatang: safeDiscountSatang, paymentMethod,
          cashReceivedSatang: paymentMethod === "cash" ? cashReceivedSatang : 0,
          referenceNote: referenceNote.trim(),
        }),
      });
      const sale = result.sale;
      setReceipt({ ...sale, items: sale.items ?? [] });
      setCart([]); setProducts([]); setSearch(""); setDiscountInput("0.00"); setCashReceivedInput(""); setReferenceNote("");
      setClientRequestId(null);
      setNotice(result.duplicate ? `รายการนี้บันทึกแล้ว เลขที่ใบเสร็จ ${sale.receiptNumber}` : `บันทึกการขายสำเร็จ เลขที่ใบเสร็จ ${sale.receiptNumber}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "บันทึกการขายไม่สำเร็จ หากไม่แน่ใจว่ารายการถูกบันทึกแล้วหรือไม่ ให้ตรวจสอบประวัติการขายก่อนทำรายการซ้ำ");
    } finally { setBusy(false); }
  }

  return <div className="pos-layout">
    <section className="pos-workspace">
      <div className="panel pos-search-panel">
        <div className="panel-heading"><div><h3>ค้นหา / สแกนสินค้า</h3><p>รองรับชื่อสินค้า, SKU และ Barcode · กด Enter หลังสแกน Barcode</p></div><span className="staff-role-chip">{user.role === "owner" ? "Owner" : "Staff"}</span></div>
        <form className="pos-search-form" onSubmit={(event) => { event.preventDefault(); void searchProducts(); }}>
          <input autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder="สแกน Barcode หรือพิมพ์ชื่อสินค้า / SKU..." aria-label="ค้นหาหรือสแกน Barcode" />
          <button className="primary-button" type="submit" disabled={loading}>{loading ? "กำลังค้นหา..." : "ค้นหา"}</button>
        </form>
        {error && <div className="form-error" role="alert">{error}</div>}
        {notice && <div className="staff-success" role="status">{notice}</div>}
        {loading ? <div className="table-empty">กำลังโหลดสินค้า...</div> : <div className="pos-product-grid">
          {products.map((product) => <button type="button" className="pos-product-card" key={product.id} disabled={product.availableQty <= 0} onClick={() => addProduct(product)}>
            <strong>{product.name}</strong><small>{product.productCode}</small><span>{money(product.sellingPriceSatang)} / {product.unitName}</span>
            <em>{product.availableQty > 0 ? `พร้อมขาย ${product.availableQty} ชิ้น` : "สินค้าหมด"}</em>
          </button>)}
          {!products.length && <div className="pos-empty-products">{search ? "ไม่พบสินค้า หรือสแกน Barcode เพื่อเพิ่มสินค้า" : "พิมพ์คำค้นหาหรือสแกน Barcode เพื่อเริ่มขาย"}</div>}
        </div>}
      </div>
      <div className="panel pos-cart-panel">
        <div className="panel-heading"><div><h3>ตะกร้าสินค้า</h3><p>{cart.length} รายการ · รวม {cart.reduce((sum, item) => sum + item.quantity, 0)} ชิ้น</p></div><button className="select-button" type="button" disabled={!cart.length || busy} onClick={() => { setCart([]); setClientRequestId(null); }}>ล้างตะกร้า</button></div>
        {!cart.length ? <div className="table-empty"><div className="empty-icon">▣</div><strong>ยังไม่มีสินค้าในตะกร้า</strong><span>เลือกสินค้าจากรายการด้านบนหรือสแกน Barcode</span></div> : <div className="staff-table-wrap"><table className="staff-table pos-cart-table"><thead><tr><th>สินค้า</th><th>ราคา/ชิ้น</th><th>จำนวน</th><th>รวม</th><th></th></tr></thead><tbody>
          {cart.map((item) => <tr key={item.id}><td><strong>{item.name}</strong><small>{item.productCode}</small></td><td>{money(item.sellingPriceSatang)}</td><td><input className="pos-qty-input" type="number" min="1" max={item.availableQty} step="1" value={item.quantity} onChange={(event) => setQuantity(item.id, Number(event.target.value))}/><small>มี {item.availableQty} ชิ้น</small></td><td><strong>{money(item.sellingPriceSatang * item.quantity)}</strong></td><td><button type="button" className="text-action" onClick={() => setQuantity(item.id, 0)}>ลบ</button></td></tr>)}
        </tbody></table></div>}
      </div>
    </section>
    <aside className="panel pos-payment-panel">
      <div className="panel-heading"><div><h3>สรุปยอดขาย</h3><p>คำนวณจากราคาสินค้าและ VAT ที่ตั้งไว้</p></div></div>
      <div className="pos-total-row"><span>ยอดสินค้า</span><strong>{money(subtotalSatang)}</strong></div>
      <label className="pos-field">ส่วนลดท้ายบิล (บาท)<input type="number" min="0" step="0.01" value={discountInput} onChange={(event) => { setDiscountInput(event.target.value); setClientRequestId(null); }}/></label>
      <div className="pos-total-row"><span>ส่วนลด</span><strong>{money(safeDiscountSatang)}</strong></div>
      <div className="pos-total-row"><span>VAT (อัตรา 7% ตามรูปแบบสินค้า)</span><strong>{money(vatSatang)}</strong></div>
      <div className="pos-grand-total"><span>ยอดสุทธิ</span><strong>{money(totalSatang)}</strong></div>
      <label className="pos-field">วิธีชำระเงิน<select value={paymentMethod} onChange={(event) => { setPaymentMethod(event.target.value as "cash" | "bank_transfer" | "qr_manual"); setClientRequestId(null); }}><option value="cash">เงินสด</option><option value="bank_transfer">โอนเงิน</option><option value="qr_manual">QR / พร้อมเพย์ (ตรวจสอบด้วยตนเอง)</option></select></label>
      {paymentMethod === "cash" ? <><label className="pos-field">รับเงินมา (บาท)<input type="number" min="0" step="0.01" value={cashReceivedInput} onChange={(event) => { setCashReceivedInput(event.target.value); setClientRequestId(null); }} placeholder="ระบุจำนวนเงินที่รับ"/></label><div className="pos-change-row"><span>เงินทอน</span><strong>{money(changeSatang)}</strong></div></> : <label className="pos-field">หมายเหตุ / เลขอ้างอิง<input value={referenceNote} onChange={(event) => { setReferenceNote(event.target.value); setClientRequestId(null); }} placeholder="เช่น เลขอ้างอิงการโอน (ไม่บังคับ)"/></label>}
      <button type="button" className="primary-button pos-checkout-button" disabled={busy || !cart.length || totalSatang <= 0 || (paymentMethod === "cash" && cashReceivedSatang < totalSatang)} onClick={() => void checkout()}>{busy ? "กำลังบันทึกการขาย..." : "ยืนยันการขายและรับชำระเงิน"}</button>
      <p className="pos-footnote">ตัดสต็อกตาม FEFO โดยระบบ · ห้ามขายเกินสต็อก · ใบเสร็จนี้ยังไม่ใช่ใบกำกับภาษี</p>
    </aside>
    {receipt && <ReceiptDialog receipt={receipt} onClose={() => setReceipt(null)}/>}
  </div>;
}

function ReceiptDialog({ receipt, onClose }: { receipt: PosReceipt; onClose: () => void }) {
  return <div className="receipt-overlay no-print" role="dialog" aria-modal="true" aria-label="ใบเสร็จรับเงิน">
    <div className="receipt-dialog">
      <div className="receipt-dialog-actions"><strong>บันทึกการขายสำเร็จ</strong><div><button type="button" className="select-button" onClick={() => window.print()}>พิมพ์ใบเสร็จ</button><button type="button" className="select-button" onClick={onClose}>ปิด</button></div></div>
      <ReceiptPrint receipt={receipt}/>
    </div>
  </div>;
}

function ReceiptPrint({ receipt }: { receipt: PosReceipt }) {
  const money = (satang: number) => `฿${(satang / 100).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const paymentLabel = receipt.paymentMethod === "cash" ? "เงินสด" : receipt.paymentMethod === "bank_transfer" ? "โอนเงิน" : "QR / พร้อมเพย์";
  return <div className="receipt-print-area">
    <div className="receipt-center"><strong>GROCERY MANAGER</strong><div>ใบเสร็จรับเงิน / RECEIPT</div><small>เอกสารรับเงินจากการขายสินค้า</small></div>
    <div className="receipt-meta"><span>เลขที่: {receipt.receiptNumber}</span><span>วันที่: {new Date(receipt.createdAt).toLocaleString("th-TH")}</span><span>พนักงาน: {receipt.cashierName}</span></div>
    <table className="receipt-lines"><thead><tr><th>รายการ</th><th>จำนวน</th><th>ราคา</th><th>รวม</th></tr></thead><tbody>{receipt.items.map((item, index) => <tr key={`${item.productId}-${item.lotNumber ?? index}-${index}`}><td>{item.productName}<small>{item.productCode}</small></td><td>{item.quantity}</td><td>{money(item.unitPriceSatang)}</td><td>{money(item.lineTotalSatang)}</td></tr>)}</tbody></table>
    <div className="receipt-totals"><div><span>ยอดสินค้า</span><strong>{money(receipt.subtotalSatang)}</strong></div><div><span>ส่วนลด</span><strong>{money(receipt.discountSatang)}</strong></div><div><span>VAT {receipt.vatRateBasisPoints / 100}%</span><strong>{money(receipt.vatSatang)}</strong></div><div className="receipt-grand"><span>ยอดสุทธิ</span><strong>{money(receipt.totalSatang)}</strong></div><div><span>ชำระโดย</span><strong>{paymentLabel}</strong></div>{receipt.paymentMethod === "cash" && <><div><span>รับเงิน</span><strong>{money(receipt.cashReceivedSatang)}</strong></div><div><span>เงินทอน</span><strong>{money(receipt.changeSatang)}</strong></div></>}</div>
    <div className="receipt-center receipt-thanks"><strong>ขอบคุณที่ใช้บริการ</strong><small>ใบเสร็จรับเงินนี้ไม่ใช่ใบกำกับภาษี</small></div>
  </div>;
}

type ReturnableSaleItem = {
  saleItemId: string;
  productId: string;
  productCode: string;
  productName: string;
  soldQuantity: number;
  returnedQuantity: number;
  pendingQuantity: number;
  returnableQuantity: number;
  unitPriceSatang: number;
  lineTotalSatang: number;
  originalLotNumber: string | null;
  originalExpiryDate: string | null;
};
type SalesReturnRow = {
  id: string;
  saleId: string;
  receiptNumber: string;
  refundMethod: "cash" | "bank_transfer";
  refundTotalSatang: number;
  reason: string;
  status: "submitted" | "approved" | "rejected";
  refundReference: string | null;
  createdAt: string;
  processedByName: string;
  approvedByName: string | null;
  approvedAt: string | null;
  rejectionReason: string | null;
  itemCount: number;
  totalQuantity: number;
};
type SalesReturnDetailItem = {
  id: string;
  saleItemId: string;
  quantity: number;
  conditionStatus: "resellable" | "damaged";
  refundAmountSatang: number;
  restockLotId: string | null;
  restockLotNumber: string | null;
  productName: string;
  productCode: string;
};
type SalesReturnDetail = {
  id: string;
  saleId: string;
  receiptNumber: string;
  refundMethod: "cash" | "bank_transfer";
  refundTotalSatang: number;
  reason: string;
  status: "submitted" | "approved" | "rejected";
  refundReference: string | null;
  createdAt: string;
  approvedAt: string | null;
  rejectionReason: string | null;
  processedByName: string;
  approvedByName: string | null;
};

function SalesHistory({ user }: { user: User }) {
  const [days, setDays] = useState("30");
  const [sales, setSales] = useState<PosSaleListItem[]>([]);
  const [returns, setReturns] = useState<SalesReturnRow[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [receipt, setReceipt] = useState<PosReceipt | null>(null);
  const [returnTarget, setReturnTarget] = useState<{ sale: PosSaleListItem; items: ReturnableSaleItem[] } | null>(null);
  const [returnDetail, setReturnDetail] = useState<{ record: SalesReturnDetail; items: SalesReturnDetailItem[] } | null>(null);
  const [returnQty, setReturnQty] = useState<Record<string, string>>({});
  const [returnCondition, setReturnCondition] = useState<Record<string, "resellable" | "damaged">>({});
  const [returnReason, setReturnReason] = useState("ลูกค้าขอคืนสินค้า");
  const [refundMethod, setRefundMethod] = useState<"cash" | "bank_transfer">("cash");
  const [refundReference, setRefundReference] = useState("");
  const [returnBusy, setReturnBusy] = useState(false);
  const money = (satang: number) => `฿${(satang / 100).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const paymentLabel = (method: string | null) => method === "cash" ? "เงินสด" : method === "bank_transfer" ? "โอนเงิน" : method === "qr_manual" ? "QR / พร้อมเพย์" : "—";
  const saleStatus: Record<string, string> = { completed: "ขายสำเร็จ", partially_returned: "คืนบางส่วน", returned: "คืนครบแล้ว", voided: "ยกเลิก" };
  const returnStatus: Record<string, string> = { submitted: "รอ Owner ตรวจสอบ", approved: "อนุมัติ / คืนเงินแล้ว", rejected: "ปฏิเสธ" };

  async function loadData() {
    setLoading(true); setError("");
    try {
      const [saleResult, returnResult] = await Promise.all([
        apiRequest<{ sales: PosSaleListItem[] }>(`/api/sales?days=${days}&limit=200`),
        apiRequest<{ returns: SalesReturnRow[] }>(`/api/sales-returns?days=${days}&limit=200`),
      ]);
      setSales(saleResult.sales); setReturns(returnResult.returns);
    } catch (err) { setError(err instanceof Error ? err.message : "โหลดประวัติการขาย/คืนสินค้าไม่สำเร็จ"); }
    finally { setLoading(false); }
  }
  useEffect(() => { void loadData(); }, [days]);

  async function openReceipt(id: string) {
    setError(""); setNotice("");
    try {
      const result = await apiRequest<{ sale: PosReceipt; items: PosReceiptItem[] }>(`/api/sales/${id}`);
      setReceipt({ ...result.sale, items: result.items });
    } catch (err) { setError(err instanceof Error ? err.message : "โหลดใบเสร็จไม่สำเร็จ"); }
  }

  async function startReturn(sale: PosSaleListItem) {
    setError(""); setNotice(""); setReturnTarget(null);
    try {
      const result = await apiRequest<{ sale: { id: string; receiptNumber: string; status: string }; items: ReturnableSaleItem[] }>(`/api/sales/${sale.id}/returnable-items`);
      setReturnTarget({ sale, items: result.items });
      setReturnQty({}); setReturnCondition({}); setReturnReason("ลูกค้าขอคืนสินค้า");
      setRefundMethod("cash"); setRefundReference("");
    } catch (err) { setError(err instanceof Error ? err.message : "โหลดรายการสินค้าที่คืนได้ไม่สำเร็จ"); }
  }

  async function submitReturn() {
    if (!returnTarget) return;
    const selected = returnTarget.items.map((item) => ({
      saleItemId: item.saleItemId,
      quantity: Number(returnQty[item.saleItemId] ?? 0),
      conditionStatus: returnCondition[item.saleItemId] ?? "resellable",
    })).filter((item) => Number.isInteger(item.quantity) && item.quantity > 0);
    if (!selected.length) { setError("กรุณาระบุจำนวนสินค้าที่ต้องการคืนอย่างน้อย 1 รายการ"); return; }
    if (returnReason.trim().length < 3) { setError("กรุณาระบุเหตุผลการคืนสินค้า"); return; }
    setReturnBusy(true); setError(""); setNotice("");
    try {
      await apiRequest(`/api/sales/${returnTarget.sale.id}/returns`, {
        method: "POST",
        body: JSON.stringify({
          clientRequestId: crypto.randomUUID(), refundMethod, refundReference,
          reason: returnReason.trim(), items: selected,
        }),
      });
      setNotice("ส่งคำขอคืนสินค้าแล้ว · สต็อกและการคืนเงินจะเปลี่ยนแปลงเมื่อ Owner อนุมัติ");
      setReturnTarget(null); await loadData();
    } catch (err) { setError(err instanceof Error ? err.message : "ส่งคำขอคืนสินค้าไม่สำเร็จ"); }
    finally { setReturnBusy(false); }
  }

  async function openReturnDetail(id: string) {
    setError(""); setReturnDetail(null);
    try {
      const result = await apiRequest<{ returnRecord: SalesReturnDetail; items: SalesReturnDetailItem[] }>(`/api/sales-returns/${id}`);
      setReturnDetail({ record: result.returnRecord, items: result.items });
    } catch (err) { setError(err instanceof Error ? err.message : "โหลดรายละเอียดการคืนสินค้าไม่สำเร็จ"); }
  }

  async function approveReturn(item: SalesReturnRow) {
    if (!window.confirm(`ยืนยันอนุมัติคืนสินค้า ${item.receiptNumber} ยอดคืนเงินจะแสดงหลังอนุมัติ และสินค้าสภาพดีจะเพิ่มเป็น Lot ใหม่`)) return;
    setReturnBusy(true); setError(""); setNotice("");
    try {
      const result = await apiRequest<{ refundTotalSatang: number }>(`/api/sales-returns/${item.id}/approve`, { method: "POST", body: "{}" });
      setNotice(`อนุมัติคืนสินค้าแล้ว · ยอดคืนเงิน ${money(result.refundTotalSatang)}`); setReturnDetail(null); await loadData();
    } catch (err) { setError(err instanceof Error ? err.message : "อนุมัติคืนสินค้าไม่สำเร็จ"); }
    finally { setReturnBusy(false); }
  }

  async function rejectReturn(item: SalesReturnRow) {
    const reason = window.prompt("กรุณาระบุเหตุผลที่ปฏิเสธคำขอคืนสินค้า");
    if (!reason || reason.trim().length < 3) return;
    setReturnBusy(true); setError(""); setNotice("");
    try {
      await apiRequest(`/api/sales-returns/${item.id}/reject`, { method: "POST", body: JSON.stringify({ reason: reason.trim() }) });
      setNotice("ปฏิเสธคำขอคืนสินค้าแล้ว · จำนวนสินค้าถูกปลดจากรายการจองคืน"); setReturnDetail(null); await loadData();
    } catch (err) { setError(err instanceof Error ? err.message : "ปฏิเสธคำขอคืนสินค้าไม่สำเร็จ"); }
    finally { setReturnBusy(false); }
  }

  const filteredSales = sales.filter((sale) => {
    const matchesSearch = !search.trim() || `${sale.receiptNumber} ${sale.cashierName}`.toLocaleLowerCase("th").includes(search.trim().toLocaleLowerCase("th"));
    return matchesSearch && (statusFilter === "all" || sale.status === statusFilter);
  });
  return <div className="inventory-layout pos-history-layout">
    <section className="panel product-panel">
      <div className="panel-heading"><div><h3>ประวัติการขาย</h3><p>ค้นหาใบเสร็จ ตรวจสอบสถานะ และเริ่มทำรายการคืนสินค้า</p></div><div className="report-toolbar-actions"><label>ช่วงเวลา<select value={days} onChange={(event) => setDays(event.target.value)}><option value="7">7 วัน</option><option value="30">30 วัน</option><option value="90">90 วัน</option><option value="365">365 วัน</option></select></label><button className="select-button" type="button" onClick={() => void loadData()} disabled={loading || returnBusy}>↻ รีเฟรช</button></div></div>
      <div className="pos-history-filters"><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ค้นหาเลขที่ใบเสร็จหรือชื่อพนักงาน..." aria-label="ค้นหาประวัติการขาย"/><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="กรองสถานะการขาย"><option value="all">ทุกสถานะ</option><option value="completed">ขายสำเร็จ</option><option value="partially_returned">คืนบางส่วน</option><option value="returned">คืนครบแล้ว</option><option value="voided">ยกเลิก</option></select></div>
      {error && <div className="form-error" role="alert">{error}</div>}{notice && <div className="staff-success" role="status">{notice}</div>}
      {loading ? <div className="table-empty">กำลังโหลดประวัติการขาย...</div> : !filteredSales.length ? <div className="table-empty"><div className="empty-icon">▧</div><strong>ไม่พบประวัติการขาย</strong><span>ปรับช่วงเวลา คำค้นหา หรือสถานะที่เลือก</span></div> : <div className="staff-table-wrap"><table className="staff-table pos-history-table"><thead><tr><th>วันที่ / ใบเสร็จ</th><th>พนักงาน</th><th>จำนวนสินค้า</th><th>ชำระโดย</th><th>ยอดสุทธิ</th><th>สถานะ</th><th>การดำเนินการ</th></tr></thead><tbody>{filteredSales.map((sale) => <tr key={sale.id}><td><strong>{sale.receiptNumber}</strong><small>{new Date(sale.createdAt).toLocaleString("th-TH")}</small></td><td>{sale.cashierName}</td><td>{sale.totalQuantity} ชิ้น ({sale.productCount} รายการ)</td><td>{paymentLabel(sale.paymentMethod)}</td><td><strong>{money(sale.totalSatang)}</strong></td><td><span className={`staff-status ${sale.status === "completed" ? "is-active" : sale.status === "voided" ? "is-inactive" : ""}`}>{saleStatus[sale.status] || sale.status}</span></td><td><div className="stockin-actions-inline"><button type="button" className="text-action" onClick={() => void openReceipt(sale.id)}>ใบเสร็จ</button>{(sale.status === "completed" || sale.status === "partially_returned") && <button type="button" className="text-action" onClick={() => void startReturn(sale)}>คืนสินค้า</button>}</div></td></tr>)}</tbody></table></div>}
    </section>

    {returnTarget && <section className="panel product-panel return-create-panel">
      <div className="panel-heading"><div><h3>ตรวจสอบและส่งคำขอคืนสินค้า</h3><p>ใบเสร็จ {returnTarget.sale.receiptNumber} · ระบุจำนวนและสภาพสินค้าทุกบรรทัดที่ต้องการคืน</p></div><button className="select-button" onClick={() => setReturnTarget(null)} type="button">ปิด</button></div>
      <div className="return-inspection-note">Staff บันทึกผลตรวจสภาพและส่งคำขอได้ · Owner ต้องอนุมัติก่อนคืนเงินหรือเพิ่มสินค้าสภาพดีเข้าสต็อก</div>
      <div className="staff-table-wrap"><table className="staff-table return-table"><thead><tr><th>สินค้า / Lot เดิม</th><th>ขาย</th><th>คืนแล้ว</th><th>รอตรวจ</th><th>คืนได้อีก</th><th>จำนวนที่จะคืน</th><th>ผลตรวจสภาพ</th></tr></thead><tbody>{returnTarget.items.map((item) => <tr key={item.saleItemId}><td><strong>{item.productName}</strong><small>{item.productCode} · Lot {item.originalLotNumber || "—"}</small>{item.originalExpiryDate && <small>หมดอายุ {item.originalExpiryDate}</small>}</td><td>{item.soldQuantity}</td><td>{item.returnedQuantity}</td><td>{item.pendingQuantity}</td><td><strong>{item.returnableQuantity}</strong></td><td><input aria-label={`จำนวนคืน ${item.productName}`} type="number" min="0" max={item.returnableQuantity} step="1" value={returnQty[item.saleItemId] ?? "0"} disabled={item.returnableQuantity <= 0} onChange={(event) => setReturnQty((old) => ({ ...old, [item.saleItemId]: event.target.value }))}/></td><td><select aria-label={`สภาพ ${item.productName}`} value={returnCondition[item.saleItemId] ?? "resellable"} onChange={(event) => setReturnCondition((old) => ({ ...old, [item.saleItemId]: event.target.value as "resellable" | "damaged" }))}><option value="resellable">สภาพดี ขายต่อได้</option><option value="damaged">ชำรุด / ขายต่อไม่ได้</option></select></td></tr>)}</tbody></table></div>
      <div className="return-form-grid"><label>เหตุผลการคืนสินค้า<input value={returnReason} onChange={(event) => setReturnReason(event.target.value)} maxLength={500} placeholder="เช่น สินค้าผิดรายการ / ลูกค้าเปลี่ยนใจ"/></label><label>วิธีคืนเงิน<select value={refundMethod} onChange={(event) => setRefundMethod(event.target.value as "cash" | "bank_transfer")}><option value="cash">คืนเงินสด</option><option value="bank_transfer">โอนเงินคืน</option></select></label><label>เลขอ้างอิงการโอน (ไม่บังคับ)<input value={refundReference} onChange={(event) => setRefundReference(event.target.value)} maxLength={160} placeholder="เลขอ้างอิง / หมายเหตุ"/></label></div>
      <div className="return-form-actions"><button className="primary-button" type="button" onClick={() => void submitReturn()} disabled={returnBusy}>{returnBusy ? "กำลังส่งคำขอ..." : "ส่งคำขอคืนสินค้าให้ Owner"}</button><button className="select-button" type="button" onClick={() => setReturnTarget(null)} disabled={returnBusy}>ยกเลิก</button></div>
    </section>}

    <section className="panel product-panel return-history-panel">
      <div className="panel-heading"><div><h3>ประวัติการคืนสินค้า / รายการรออนุมัติ</h3><p>คืนเงินและปรับสต็อกเมื่อ Owner อนุมัติเท่านั้น</p></div><span className="staff-role-chip">{returns.filter((item) => item.status === "submitted").length} รายการรอตรวจ</span></div>
      {!returns.length ? <div className="table-empty">ยังไม่มีประวัติการคืนสินค้า</div> : <div className="staff-table-wrap"><table className="staff-table return-table"><thead><tr><th>วันที่ / ใบเสร็จ</th><th>ผู้ทำรายการ</th><th>รายการ / จำนวน</th><th>เหตุผล</th><th>วิธีคืนเงิน</th><th>ยอดคืนเงิน</th><th>สถานะ</th><th>รายละเอียด</th></tr></thead><tbody>{returns.map((item) => <tr key={item.id}><td><strong>{item.receiptNumber}</strong><small>{new Date(item.createdAt).toLocaleString("th-TH")}</small></td><td>{item.processedByName}</td><td>{item.itemCount} รายการ / {item.totalQuantity} ชิ้น</td><td>{item.reason}{item.rejectionReason && <small>เหตุผลปฏิเสธ: {item.rejectionReason}</small>}</td><td>{item.refundMethod === "cash" ? "เงินสด" : "โอนเงิน"}{item.refundReference && <small>{item.refundReference}</small>}</td><td><strong>{item.status === "approved" ? money(item.refundTotalSatang) : item.status === "submitted" ? "รออนุมัติ" : "—"}</strong></td><td><span className={`staff-status ${item.status === "approved" ? "is-active" : item.status === "rejected" ? "is-inactive" : ""}`}>{returnStatus[item.status]}</span>{item.status === "approved" && item.approvedByName && <small>โดย {item.approvedByName}</small>}</td><td><button type="button" className="text-action" disabled={returnBusy} onClick={() => void openReturnDetail(item.id)}>{item.status === "submitted" && user.role === "owner" ? "ตรวจสอบ / อนุมัติ" : "ดูรายละเอียด"}</button></td></tr>)}</tbody></table></div>}
    </section>

    {returnDetail && <section className="panel product-panel return-detail-panel">
      <div className="panel-heading"><div><h3>ตรวจสอบคำขอคืนสินค้า</h3><p>ใบเสร็จ {returnDetail.record.receiptNumber} · ผู้ทำรายการ {returnDetail.record.processedByName}</p></div><button type="button" className="select-button" onClick={() => setReturnDetail(null)}>ปิดรายละเอียด</button></div>
      <div className="return-detail-meta"><span>เหตุผล: <strong>{returnDetail.record.reason}</strong></span><span>วิธีคืนเงิน: <strong>{returnDetail.record.refundMethod === "cash" ? "เงินสด" : "โอนเงิน"}</strong></span>{returnDetail.record.refundReference && <span>เลขอ้างอิง: <strong>{returnDetail.record.refundReference}</strong></span>}<span>สถานะ: <strong>{returnStatus[returnDetail.record.status]}</strong></span></div>
      <div className="staff-table-wrap"><table className="staff-table return-table"><thead><tr><th>สินค้า / SKU</th><th>จำนวนคืน</th><th>ผลตรวจสภาพ</th><th>ยอดคืนเงิน</th><th>Lot รับคืน</th></tr></thead><tbody>{returnDetail.items.map((item) => <tr key={item.id}><td><strong>{item.productName}</strong><small>{item.productCode}</small></td><td>{item.quantity} ชิ้น</td><td><span className={`staff-status ${item.conditionStatus === "resellable" ? "is-active" : "is-inactive"}`}>{item.conditionStatus === "resellable" ? "สภาพดี · ขายต่อได้" : "ชำรุด · ไม่เพิ่มสต็อก"}</span></td><td>{returnDetail.record.status === "approved" ? money(item.refundAmountSatang) : "คำนวณเมื่ออนุมัติ"}</td><td>{item.restockLotNumber || (item.conditionStatus === "damaged" && returnDetail.record.status === "approved" ? "ไม่เพิ่ม Lot" : "รออนุมัติ")}</td></tr>)}</tbody></table></div>
      {returnDetail.record.status === "submitted" && user.role === "owner" && <div className="return-form-actions"><button type="button" className="primary-button" disabled={returnBusy} onClick={() => { const item = returns.find((row) => row.id === returnDetail.record.id); if (item) void approveReturn(item); }}>อนุมัติคืนเงินและปรับสต็อก</button><button type="button" className="select-button" disabled={returnBusy} onClick={() => { const item = returns.find((row) => row.id === returnDetail.record.id); if (item) void rejectReturn(item); }}>ปฏิเสธคำขอ</button></div>}
      {returnDetail.record.rejectionReason && <div className="form-error">เหตุผลที่ปฏิเสธ: {returnDetail.record.rejectionReason}</div>}
    </section>}

    {receipt && <div className="receipt-overlay no-print" role="dialog" aria-modal="true"><div className="receipt-dialog"><div className="receipt-dialog-actions"><strong>ใบเสร็จ {receipt.receiptNumber}</strong><div><button type="button" className="select-button" onClick={() => window.print()}>พิมพ์ใบเสร็จ</button><button type="button" className="select-button" onClick={() => setReceipt(null)}>ปิด</button></div></div><ReceiptPrint receipt={receipt}/></div></div>}
  </div>;
}

type PurchasingReportSupplier = {
  supplierId: string; supplierCode: string | null; supplierName: string;
  purchaseOrderCount: number; orderedValueSatang: number; orderedQuantity: number;
  approvedReceiptCount: number; receivedQuantity: number; receivedValueSatang: number;
  averageLeadDays: number | null;
};
type PurchasingPriceComparison = {
  productId: string; productCode: string; productName: string; supplierId: string; supplierName: string;
  receiptCount: number; receivedQuantity: number; receivedValueSatang: number;
  weightedAverageUnitCostSatang: number; minimumUnitCostSatang: number; maximumUnitCostSatang: number;
  latestUnitCostSatang: number | null;
};
type PurchasingReportPO = {
  id: string; poNumber: string; supplierName: string; status: string; createdAt: string; expectedDate: string | null;
  orderedQuantity: number; cancelledQuantity: number; receivedQuantity: number; orderedValueSatang: number;
};
type PurchasingReportData = {
  periodDays: number; generatedAt: string;
  summary: { purchaseOrderCount: number; orderedValueSatang: number; openPurchaseOrderCount: number;
    approvedReceiptCount: number; receivedQuantity: number; receivedValueSatang: number;
    supplierCount: number; averageLeadDays: number | null };
  suppliers: PurchasingReportSupplier[]; priceComparisons: PurchasingPriceComparison[];
  purchaseOrders: PurchasingReportPO[];
  supplierOptions: Array<{ supplierId: string; supplierCode: string | null; supplierName: string }>;
};

function PurchasingReports() {
  const [report, setReport] = useState<PurchasingReportData | null>(null);
  const [days, setDays] = useState("30");
  const [supplierId, setSupplierId] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [priceSearch, setPriceSearch] = useState("");
  const reportRequestId = useRef(0);

  async function loadReport() {
    const requestId = ++reportRequestId.current;
    setLoading(!report);
    setRefreshing(true);
    setError("");
    try {
      const query = new URLSearchParams({ days });
      if (supplierId) query.set("supplierId", supplierId);
      const nextReport = await apiRequest<PurchasingReportData>(
        `/api/purchasing/reports?${query.toString()}`,
        { cache: "no-store" },
      );
      if (requestId === reportRequestId.current) setReport(nextReport);
    } catch (err) {
      if (requestId === reportRequestId.current) {
        setError(err instanceof Error ? err.message : "โหลดรายงานจัดซื้อไม่สำเร็จ");
      }
    } finally {
      if (requestId === reportRequestId.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }
  useEffect(() => {
    void loadReport();
    return () => { reportRequestId.current += 1; };
  }, [days, supplierId]);

  const money = (satang: number | null | undefined) => satang == null ? "—" : `฿${(satang / 100).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const statusLabels: Record<string, string> = { draft: "ฉบับร่าง", ordered: "ส่งสั่งซื้อแล้ว", partially_received: "รับบางส่วน", received: "รับครบแล้ว", closed: "ปิด PO", cancelled: "ยกเลิก" };
  const filteredPrices = (report?.priceComparisons ?? []).filter((item) => `${item.productName} ${item.productCode} ${item.supplierName}`.toLocaleLowerCase("th").includes(priceSearch.trim().toLocaleLowerCase("th")));

  function exportSuppliers() {
    if (!report) return;
    downloadCsv(`supplier-performance-${days}days-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["รหัส Supplier", "ผู้จำหน่าย", "จำนวน PO", "มูลค่า PO หลังหักจำนวนยกเลิก (บาท)", "จำนวนใบรับที่อนุมัติ", "จำนวนรับจริง (ชิ้น)", "มูลค่ารับจริง (บาท)", "ระยะเวลารับเฉลี่ย (วัน)"],
      ...report.suppliers.map((item) => [item.supplierCode ?? "", item.supplierName, item.purchaseOrderCount, (item.orderedValueSatang / 100).toFixed(2), item.approvedReceiptCount, item.receivedQuantity, (item.receivedValueSatang / 100).toFixed(2), item.averageLeadDays == null ? "" : item.averageLeadDays.toFixed(1)]),
    ]);
  }
  function exportPrices() {
    if (!report) return;
    downloadCsv(`supplier-product-cost-comparison-${days}days-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["SKU", "สินค้า", "Supplier", "จำนวนรับ (ชิ้น)", "จำนวนใบรับ", "ต้นทุนเฉลี่ยถ่วงน้ำหนัก/หน่วย (บาท)", "ต้นทุนต่ำสุด/หน่วย (บาท)", "ต้นทุนสูงสุด/หน่วย (บาท)", "ต้นทุนล่าสุด/หน่วย (บาท)", "มูลค่ารับจริง (บาท)"],
      ...filteredPrices.map((item) => [item.productCode, item.productName, item.supplierName, item.receivedQuantity, item.receiptCount, (item.weightedAverageUnitCostSatang / 100).toFixed(2), (item.minimumUnitCostSatang / 100).toFixed(2), (item.maximumUnitCostSatang / 100).toFixed(2), item.latestUnitCostSatang == null ? "" : (item.latestUnitCostSatang / 100).toFixed(2), (item.receivedValueSatang / 100).toFixed(2)]),
    ]);
  }
  function exportPOs() {
    if (!report) return;
    downloadCsv(`purchase-orders-${days}days-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["เลขที่ PO", "Supplier", "วันที่สร้าง", "วันที่คาดว่าจะได้รับ", "สถานะ", "จำนวนสั่ง", "จำนวนยกเลิก", "จำนวนรับจริง", "ค้างรับ", "มูลค่า PO (บาท)"],
      ...report.purchaseOrders.map((item) => [item.poNumber, item.supplierName, new Date(item.createdAt).toLocaleString("th-TH"), item.expectedDate ?? "", statusLabels[item.status] ?? item.status, item.orderedQuantity, item.cancelledQuantity, item.receivedQuantity, Math.max(0, item.orderedQuantity - item.cancelledQuantity - item.receivedQuantity), (item.orderedValueSatang / 100).toFixed(2)]),
    ]);
  }

  return <div className="purchasing-report-layout">
    <section className="report-toolbar panel">
      <div><strong>รายงานการจัดซื้อและวิเคราะห์ต้นทุน Supplier</strong><p>วิเคราะห์ยอด PO, การรับสินค้าจริง และต้นทุนต่อสินค้าแยกตามผู้จำหน่าย · อ่านข้อมูลอย่างเดียว</p></div>
      <div className="report-toolbar-actions">
        <label>ช่วงเวลา<select value={days} onChange={(event) => setDays(event.target.value)}><option value="7">7 วัน</option><option value="30">30 วัน</option><option value="90">90 วัน</option><option value="365">365 วัน</option></select></label>
        <label>ผู้จำหน่าย<select value={supplierId} onChange={(event) => setSupplierId(event.target.value)}><option value="">ทุก Supplier</option>{(report?.supplierOptions ?? []).map((item) => <option key={item.supplierId} value={item.supplierId}>{item.supplierCode ? `${item.supplierCode} · ` : ""}{item.supplierName}</option>)}</select></label>
        <button className="select-button" type="button" onClick={() => void loadReport()} disabled={refreshing} aria-label="รีเฟรชรายงานจัดซื้อ">{refreshing ? "กำลังรีเฟรช..." : "↻ รีเฟรช"}</button>
      </div>
    </section>
    {report && <div className="purchasing-report-refresh-status" role="status" aria-live="polite">{refreshing ? "กำลังดึงข้อมูลล่าสุดจากฐานข้อมูล..." : `รายงานช่วง ${report.periodDays} วันล่าสุด · อัปเดตเมื่อ ${new Date(report.generatedAt).toLocaleString("th-TH")}`}</div>}
    {error && <div className="form-error" role="alert">{error}</div>}
    {loading && !report ? <div className="panel table-empty">กำลังรวบรวมรายงานจัดซื้อ...</div> : report && <>
      <section className="stats-grid inventory-stats purchasing-report-stats">
        <Stat title="มูลค่ารับสินค้าจริง" value={money(report.summary.receivedValueSatang)} note="คำนวณจาก GR ที่ Owner อนุมัติแล้ว" icon="฿" />
        <Stat title="จำนวนสินค้าที่รับ" value={`${report.summary.receivedQuantity.toLocaleString("th-TH")} ชิ้น`} note={`${report.summary.approvedReceiptCount} ใบรับสินค้าที่อนุมัติ`} icon="▦" />
        <Stat title="ใบสั่งซื้อ" value={report.summary.purchaseOrderCount.toLocaleString("th-TH")} note={`มูลค่าตาม PO ${money(report.summary.orderedValueSatang)}`} icon="▤" />
        <Stat title="PO ที่ยังเปิด" value={report.summary.openPurchaseOrderCount.toLocaleString("th-TH")} note={`รับจาก ${report.summary.supplierCount} Supplier`} icon="⇧" />
      </section>
      <section className="panel product-panel">
        <div className="panel-heading"><div><h3>ประสิทธิภาพผู้จำหน่าย</h3><p>เปรียบเทียบมูลค่าที่สั่งซื้อกับมูลค่าสินค้าที่รับจริงในช่วงเวลาที่เลือก</p></div><button className="primary-button" type="button" onClick={exportSuppliers}>↓ ส่งออก CSV</button></div>
        {report.suppliers.length === 0 ? <div className="table-empty">ไม่มีข้อมูลจัดซื้อหรือรับสินค้าในช่วงเวลานี้</div> : <div className="staff-table-wrap"><table className="staff-table purchasing-report-table"><thead><tr><th>Supplier</th><th>จำนวน PO</th><th>มูลค่า PO</th><th>ใบรับอนุมัติ</th><th>จำนวนรับจริง</th><th>มูลค่ารับจริง</th><th>ระยะเวลารับเฉลี่ย</th></tr></thead><tbody>{report.suppliers.map((item) => <tr key={item.supplierId}><td><strong>{item.supplierName}</strong><small>{item.supplierCode || "ไม่มีรหัส"}</small></td><td>{item.purchaseOrderCount}</td><td>{money(item.orderedValueSatang)}</td><td>{item.approvedReceiptCount}</td><td>{item.receivedQuantity.toLocaleString("th-TH")} ชิ้น</td><td><strong>{money(item.receivedValueSatang)}</strong></td><td>{item.averageLeadDays == null ? "—" : `${item.averageLeadDays.toLocaleString("th-TH", { maximumFractionDigits: 1 })} วัน`}</td></tr>)}</tbody></table></div>}
      </section>
      <section className="panel product-panel">
        <div className="panel-heading"><div><h3>เปรียบเทียบต้นทุนซื้อแยกตามสินค้าและ Supplier</h3><p>ต้นทุนเฉลี่ยถ่วงน้ำหนัก = มูลค่ารับรวม ÷ จำนวนรับรวม · ใช้เฉพาะใบรับที่อนุมัติแล้ว</p></div><button className="primary-button" type="button" onClick={exportPrices}>↓ ส่งออก Excel (CSV)</button></div>
        <div className="report-search"><input value={priceSearch} onChange={(event) => setPriceSearch(event.target.value)} placeholder="ค้นหาสินค้า, SKU หรือ Supplier..." /></div>
        {filteredPrices.length === 0 ? <div className="table-empty">ไม่พบข้อมูลต้นทุนซื้อในช่วงเวลานี้</div> : <div className="staff-table-wrap"><table className="staff-table purchasing-report-table"><thead><tr><th>สินค้า / SKU</th><th>Supplier</th><th>จำนวนรับ</th><th>ต้นทุนเฉลี่ย/หน่วย</th><th>ต่ำสุด/หน่วย</th><th>สูงสุด/หน่วย</th><th>ล่าสุด/หน่วย</th></tr></thead><tbody>{filteredPrices.map((item) => <tr key={`${item.productId}:${item.supplierId}`}><td><strong>{item.productName}</strong><small>{item.productCode}</small></td><td>{item.supplierName}</td><td>{item.receivedQuantity.toLocaleString("th-TH")} ชิ้น<small>{item.receiptCount} ใบรับ</small></td><td><strong>{money(item.weightedAverageUnitCostSatang)}</strong></td><td>{money(item.minimumUnitCostSatang)}</td><td>{money(item.maximumUnitCostSatang)}</td><td>{money(item.latestUnitCostSatang)}</td></tr>)}</tbody></table></div>}
      </section>
      <section className="panel product-panel">
        <div className="panel-heading"><div><h3>รายละเอียด Purchase Order</h3><p>แสดงไม่เกิน 100 ใบสั่งซื้อ · จำนวนรับนับเฉพาะ Goods Receipt ที่อนุมัติแล้ว</p></div><button className="select-button" type="button" onClick={exportPOs}>↓ ส่งออก CSV</button></div>
        {report.purchaseOrders.length === 0 ? <div className="table-empty">ไม่มี PO ที่ส่งสั่งซื้อในช่วงเวลานี้</div> : <div className="staff-table-wrap"><table className="staff-table purchasing-report-table"><thead><tr><th>เลขที่ PO / วันที่</th><th>Supplier</th><th>สถานะ</th><th>สั่ง</th><th>ยกเลิก</th><th>รับแล้ว</th><th>ค้างรับ</th><th>มูลค่า PO</th></tr></thead><tbody>{report.purchaseOrders.map((item) => <tr key={item.id}><td><strong>{item.poNumber}</strong><small>{new Date(item.createdAt).toLocaleDateString("th-TH")}{item.expectedDate ? ` · คาดรับ ${item.expectedDate}` : ""}</small></td><td>{item.supplierName}</td><td><span className={`staff-status ${["received","closed"].includes(item.status) ? "is-active" : item.status === "cancelled" ? "is-inactive" : "is-warning"}`}>{statusLabels[item.status] || item.status}</span></td><td>{item.orderedQuantity}</td><td>{item.cancelledQuantity}</td><td>{item.receivedQuantity}</td><td><strong>{Math.max(0, item.orderedQuantity - item.cancelledQuantity - item.receivedQuantity)}</strong></td><td>{money(item.orderedValueSatang)}</td></tr>)}</tbody></table></div>}
      </section>
      <p className="staff-hint purchasing-report-footnote">สร้างรายงานเมื่อ {new Date(report.generatedAt).toLocaleString("th-TH")} · มูลค่ารับจริงคำนวณจากจำนวนรับ × ต้นทุน/หน่วยของใบรับสินค้าที่อนุมัติแล้ว ไม่ใช่มูลค่า PO ที่ยังไม่ได้รับ</p>
    </>}
  </div>;
}

function Stat({ title, value, note, icon }: { title: string; value: string; note: string; icon: string }) {
  return <article className="stat-card"><div className="stat-top"><span>{title}</span><span className="stat-icon">{icon}</span></div><strong className="stat-value">{value}</strong><span className="stat-note">{note}</span></article>;
}

createRoot(document.getElementById("root")!).render(<App />);
