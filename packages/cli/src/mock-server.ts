import { createHmac, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { PaymentMethod, PaymentStatus } from "@onegate-dz/core";

export interface MockServerOptions {
  /** Port to listen on (use `0` in tests for an ephemeral port). Defaults to `4500`. */
  port?: number;
  /** Hostname to bind to. Defaults to `"127.0.0.1"`. */
  host?: string;
  /** Secret used to sign outgoing HMAC-SHA256 webhooks. Defaults to `"onegate_mock_secret"`. */
  webhookSecret?: string;
  /** Optional default webhook URL if a payment request does not specify one. */
  defaultWebhookUrl?: string;
  /** Session lifetime in milliseconds before auto-expiring (defaults to `600000` = 10 minutes). */
  sessionTtlMs?: number;
}

export interface MockWebhookLog {
  paymentId: string;
  url: string;
  event: string;
  statusCode: number | null;
  error?: string;
  sentAt: string;
}

export interface MockSessionRecord {
  id: string;
  amount: number;
  currency: "DZD";
  orderId?: string;
  description?: string;
  paymentMethod?: PaymentMethod;
  status: PaymentStatus;
  successUrl: string;
  failureUrl: string;
  webhookUrl?: string;
  locale: "ar" | "fr" | "en";
  createdAt: string;
  expiresAt: string;
  paidAt?: string;
  lastWebhook?: MockWebhookLog;
}

export interface MockServerInstance {
  readonly url: string;
  readonly port: number;
  readonly webhookSecret: string;
  close(): Promise<void>;
  getSession(id: string): MockSessionRecord | undefined;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  });
  res.end(body);
}

function statusPill(status: PaymentStatus): string {
  const styles: Record<PaymentStatus, string> = {
    paid: "background:rgba(16,185,129,0.15);color:#34d399;border:1px solid #059669;",
    pending: "background:rgba(234,179,8,0.15);color:#facc15;border:1px solid #ca8a04;",
    failed: "background:rgba(239,68,68,0.15);color:#f87171;border:1px solid #dc2626;",
    canceled: "background:rgba(148,163,184,0.15);color:#cbd5e1;border:1px solid #475569;",
    expired: "background:rgba(148,163,184,0.15);color:#94a3b8;border:1px solid #475569;",
    refunded: "background:rgba(59,130,246,0.15);color:#60a5fa;border:1px solid #2563eb;",
  };
  return `<span style="display:inline-block;padding:2px 9px;border-radius:999px;font-size:11px;font-weight:600;text-transform:uppercase;${styles[status] || styles.pending}">${escapeHtml(status)}</span>`;
}

function renderDashboardHtml(
  baseUrl: string,
  sessions: MockSessionRecord[],
  webhookLogs: MockWebhookLog[],
  webhookSecret: string
): string {
  const paidSessions = sessions.filter((s) => s.status === "paid");
  const failedSessions = sessions.filter((s) => s.status === "failed" || s.status === "canceled");
  const pendingSessions = sessions.filter((s) => s.status === "pending");
  const totalVolume = paidSessions.reduce((acc, s) => acc + s.amount, 0);

  const sessionRows = sessions
    .slice()
    .reverse()
    .slice(0, 20)
    .map(
      (s) => `<tr>
        <td class="mono">${escapeHtml(s.id)}</td>
        <td>${escapeHtml(s.orderId || "—")}</td>
        <td class="amt">${s.amount.toLocaleString("en-US")} DZD</td>
        <td>${s.paymentMethod ? escapeHtml(s.paymentMethod.toUpperCase()) : "—"}</td>
        <td>${statusPill(s.status)}</td>
        <td>${s.lastWebhook ? (s.lastWebhook.statusCode && s.lastWebhook.statusCode < 400 ? `<span class="ok">HTTP ${s.lastWebhook.statusCode}</span>` : `<span class="err">${escapeHtml(s.lastWebhook.error || `HTTP ${s.lastWebhook.statusCode}`)}</span>`) : `<span class="muted">—</span>`}</td>
        <td class="links">
          <a href="/pay/${encodeURIComponent(s.id)}" class="btn-link">Checkout</a>
          <a href="/pay/${encodeURIComponent(s.id)}/receipt" class="btn-link muted">Receipt</a>
          <a href="/api/payments/${encodeURIComponent(s.id)}" class="btn-link muted">JSON</a>
        </td>
      </tr>`
    )
    .join("");

  const webhookRows = webhookLogs
    .slice()
    .reverse()
    .slice(0, 10)
    .map(
      (w) => `<tr>
        <td class="mono">${escapeHtml(w.paymentId)}</td>
        <td><code>${escapeHtml(w.event)}</code></td>
        <td class="mono" style="max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(w.url)}</td>
        <td>${w.statusCode && w.statusCode < 400 ? `<span class="ok">HTTP ${w.statusCode}</span>` : `<span class="err">${escapeHtml(w.error || `HTTP ${w.statusCode}`)}</span>`}</td>
        <td class="muted">${escapeHtml(w.sentAt.slice(11, 19))} UTC</td>
      </tr>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>OneGate DZ — Sandbox Merchant Console</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
    body { margin: 0; min-height: 100vh; background: #090d16; color: #f8fafc; }
    .topbar { background: #101625; border-bottom: 1px solid #1f293d; padding: 14px 24px; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 16px; }
    .dot { width: 9px; height: 9px; border-radius: 999px; background: #10b981; box-shadow: 0 0 10px rgba(16,185,129,0.7); }
    .sandbox-tag { font-size: 11px; font-weight: 600; padding: 3px 10px; border-radius: 999px; background: rgba(234,179,8,0.14); color: #facc15; border: 1px solid rgba(234,179,8,0.45); }
    .wrap { max-width: 1060px; margin: 0 auto; padding: 24px 16px 48px; }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 12px; margin-bottom: 18px; }
    .stat { background: #111827; border: 1px solid #1f293d; border-radius: 14px; padding: 16px; }
    .stat-label { color: #94a3b8; font-size: 12px; margin-bottom: 6px; }
    .stat-val { font-size: 22px; font-weight: 700; }
    .green { color: #34d399; } .yellow { color: #facc15; } .red { color: #f87171; }
    .card { background: #111827; border: 1px solid #1f293d; border-radius: 14px; padding: 20px; margin-bottom: 18px; }
    .card h2 { margin: 0 0 12px; font-size: 15px; display: flex; align-items: center; justify-content: space-between; }
    .grid-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; align-items: end; }
    label { display: block; font-size: 11px; color: #94a3b8; margin-bottom: 4px; }
    input, select { width: 100%; background: #0b101b; border: 1px solid #26334d; border-radius: 9px; padding: 9px 10px; color: #f8fafc; font-size: 13px; }
    button { padding: 10px 16px; border-radius: 9px; border: 0; background: #2563eb; color: #fff; font-size: 13px; font-weight: 600; cursor: pointer; }
    button:hover { background: #1d4ed8; }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { text-align: left; color: #64748b; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; padding: 8px 8px; border-bottom: 1px solid #1f293d; }
    td { padding: 10px 8px; border-bottom: 1px solid #192234; vertical-align: middle; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #cbd5e1; }
    .amt { font-weight: 600; color: #f8fafc; white-space: nowrap; }
    .links { white-space: nowrap; display: flex; gap: 10px; }
    .btn-link { color: #60a5fa; text-decoration: none; font-size: 12px; font-weight: 500; }
    .btn-link:hover { text-decoration: underline; }
    .muted { color: #94a3b8; } .ok { color: #34d399; font-weight: 600; font-size: 12px; } .err { color: #f87171; font-weight: 600; font-size: 12px; }
    code { background: #0b101b; border: 1px solid #1f293d; padding: 2px 6px; border-radius: 6px; font-size: 12px; color: #93c5fd; }
    .hint { margin-top: 10px; font-size: 12px; color: #94a3b8; line-height: 1.6; }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="brand"><span class="dot"></span> OneGate DZ — Sandbox Console</div>
    <span class="sandbox-tag">SIMULATION MODE • NO REAL FUNDS</span>
  </header>
  <main class="wrap">
    <section class="stats">
      <div class="stat"><div class="stat-label">Paid Volume</div><div class="stat-val green">${totalVolume.toLocaleString("en-US")} DZD</div></div>
      <div class="stat"><div class="stat-label">Total Sessions</div><div class="stat-val">${sessions.length}</div></div>
      <div class="stat"><div class="stat-label">Confirmed (Paid)</div><div class="stat-val green">${paidSessions.length}</div></div>
      <div class="stat"><div class="stat-label">Pending</div><div class="stat-val yellow">${pendingSessions.length}</div></div>
      <div class="stat"><div class="stat-label">Failed / Canceled</div><div class="stat-val red">${failedSessions.length}</div></div>
    </section>

    <section class="card">
      <h2>Create Test Payment Session</h2>
      <form method="POST" action="/demo" class="grid-form">
        <div>
          <label for="amount">Amount (DZD)</label>
          <input id="amount" name="amount" type="number" min="1" step="1" value="2500" required />
        </div>
        <div>
          <label for="orderId">Order ID</label>
          <input id="orderId" name="orderId" type="text" value="ORD-${sessions.length + 1001}" />
        </div>
        <div>
          <label for="description">Description</label>
          <input id="description" name="description" type="text" value="OneGate DZ Test Order" />
        </div>
        <div>
          <label for="locale">Checkout Language</label>
          <select id="locale" name="locale">
            <option value="ar">العربية (AR)</option>
            <option value="fr" selected>Français (FR)</option>
            <option value="en">English (EN)</option>
          </select>
        </div>
        <div>
          <label for="webhookUrl">Webhook URL (Optional)</label>
          <input id="webhookUrl" name="webhookUrl" type="url" placeholder="http://127.0.0.1:3000/webhook" />
        </div>
        <div>
          <button type="submit" style="width:100%;">Launch Checkout →</button>
        </div>
      </form>
      <p class="hint">
        API: <code>POST ${escapeHtml(baseUrl)}/api/payments</code> ·
        <code>GET ${escapeHtml(baseUrl)}/api/payments/:id</code> ·
        <code>GET ${escapeHtml(baseUrl)}/health</code> ·
        HMAC Secret: <code>${escapeHtml(webhookSecret)}</code>
      </p>
    </section>

    <section class="card">
      <h2>Recent Payment Sessions <span class="muted" style="font-weight:400;font-size:12px;">(${sessions.length})</span></h2>
      <div class="table-wrap">
        ${sessionRows
          ? `<table><thead><tr><th>Session ID</th><th>Order</th><th>Amount</th><th>Card</th><th>Status</th><th>Webhook</th><th>Actions</th></tr></thead><tbody>${sessionRows}</tbody></table>`
          : `<p class="muted" style="font-size:13px;margin:0;">No sessions yet. Use the form above or send a POST request to <code>/api/payments</code>.</p>`}
      </div>
    </section>

    <section class="card">
      <h2>Webhook Delivery Log <span class="muted" style="font-weight:400;font-size:12px;">(${webhookLogs.length})</span></h2>
      <div class="table-wrap">
        ${webhookRows
          ? `<table><thead><tr><th>Session ID</th><th>Event</th><th>Target URL</th><th>Result</th><th>Time</th></tr></thead><tbody>${webhookRows}</tbody></table>`
          : `<p class="muted" style="font-size:13px;margin:0;">No webhooks sent yet. Pass <code>webhookUrl</code> when creating a session to inspect signed HMAC deliveries.</p>`}
      </div>
    </section>
  </main>
</body>
</html>`;
}

function renderCheckoutHtml(session: MockSessionRecord): string {
  const isAr = session.locale === "ar";
  const dir = isAr ? "rtl" : "ltr";
  const title = escapeHtml(session.description || session.orderId || "OneGate DZ Sandbox");
  const amountText = `${session.amount.toLocaleString("en-US")} DZD`;
  const orderText = session.orderId ? escapeHtml(session.orderId) : escapeHtml(session.id);

  const labels = isAr
    ? {
        warn: "بيئة اختبار وهمية — لا تُدخل بيانات بطاقة حقيقية أبداً",
        merchant: "بوابة الدفع التجريبية",
        total: "المبلغ الإجمالي",
        cardType: "اختر نوع البطاقة",
        cardNum: "رقم البطاقة (وهمي للاختبار)",
        holder: "اسم حامل البطاقة",
        exp: "تاريخ الانتهاء",
        cvv: "رمز CVV",
        submit: "متابعة لتأكيد OTP",
        quickTitle: "أو اختبر بسرعة مباشرة:",
        failBtn: "محاكاة فشل الدفع",
        cancelBtn: "إلغاء والعودة",
      }
    : session.locale === "fr"
      ? {
          warn: "MODE SANDBOX — N'UTILISEZ JAMAIS UNE VRAIE CARTE",
          merchant: "Passerelle de Paiement Test",
          total: "Montant Total",
          cardType: "Choisir le réseau de carte",
          cardNum: "Numéro de carte (fictif)",
          holder: "Titulaire de la carte",
          exp: "Expiration",
          cvv: "CVV",
          submit: "Continuer vers 3DS / OTP",
          quickTitle: "Ou tester rapidement :",
          failBtn: "Simuler un échec",
          cancelBtn: "Annuler et retourner",
        }
      : {
          warn: "SANDBOX SIMULATION — DO NOT ENTER REAL CARD DETAILS",
          merchant: "Mock Payment Gateway",
          total: "Total Amount",
          cardType: "Select Card Network",
          cardNum: "Test Card Number",
          holder: "Cardholder Name",
          exp: "Expiry",
          cvv: "CVV",
          submit: "Continue to 3DS OTP",
          quickTitle: "Or quick-test directly:",
          failBtn: "Simulate Payment Failure",
          cancelBtn: "Cancel & Return",
        };

  return `<!DOCTYPE html>
<html lang="${session.locale}" dir="${dir}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>OneGate DZ — Sandbox Checkout</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #090d16; color: #f8fafc; padding: 16px; }
    .warn { background: rgba(234,179,8,0.14); border: 1px solid rgba(234,179,8,0.5); color: #fde047; font-size: 11px; font-weight: 700; text-align: center; padding: 8px 12px; border-radius: 10px; margin-bottom: 14px; }
    .shell { width: 100%; max-width: 460px; }
    .card { background: #111827; border: 1px solid #222f46; border-radius: 18px; padding: 24px; box-shadow: 0 24px 60px rgba(0,0,0,0.55); }
    .head { display: flex; justify-content: space-between; align-items: start; gap: 12px; margin-bottom: 18px; }
    .badge { display: inline-block; font-size: 11px; font-weight: 600; padding: 4px 10px; border-radius: 999px; background: rgba(29, 78, 216, 0.2); color: #60a5fa; border: 1px solid #2563eb; margin-bottom: 8px; }
    h1 { font-size: 19px; margin: 0 0 3px; }
    .sub { color: #94a3b8; font-size: 12px; margin: 0; }
    .amount-box { background: #0b101b; border: 1px solid #1f293d; border-radius: 12px; padding: 14px 16px; margin-bottom: 18px; display: flex; justify-content: space-between; align-items: center; }
    .amount { font-size: 22px; font-weight: 800; color: #34d399; }
    .net-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 14px; }
    .net-opt { cursor: pointer; display: block; border: 1.5px solid #26334d; background: #0b101b; border-radius: 11px; padding: 10px 12px; text-align: center; font-weight: 700; font-size: 13px; }
    .net-opt input { display: none; }
    .net-opt.active-cib { border-color: #3b82f6; background: rgba(59,130,246,0.14); color: #93c5fd; }
    .net-opt.active-edahabia { border-color: #eab308; background: rgba(234,179,8,0.14); color: #fde047; }
    .field { margin-bottom: 12px; }
    label.lbl { display: block; font-size: 11px; color: #94a3b8; margin-bottom: 5px; }
    input.inp { width: 100%; background: #0b101b; border: 1px solid #26334d; border-radius: 10px; padding: 10px 12px; color: #f8fafc; font-size: 14px; letter-spacing: 0.04em; }
    .row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    button { width: 100%; padding: 12px 16px; border-radius: 10px; border: 0; font-size: 14px; font-weight: 600; cursor: pointer; transition: opacity .15s; }
    button:hover { opacity: 0.92; }
    .btn-primary { background: #2563eb; color: #fff; margin-top: 6px; }
    .divider { text-align: center; font-size: 11px; color: #64748b; margin: 16px 0 10px; }
    .quick { display: grid; gap: 8px; }
    .btn-cib { background: #1d4ed8; color: #fff; padding: 10px; font-size: 13px; }
    .btn-edahabia { background: #eab308; color: #111827; padding: 10px; font-size: 13px; }
    .btn-fail { background: #7f1d1d; color: #fecaca; padding: 10px; font-size: 13px; }
    .btn-cancel { background: #1e293b; color: #cbd5e1; padding: 10px; font-size: 13px; }
    .meta { margin-top: 14px; font-size: 11px; color: #64748b; text-align: center; }
    .meta a { color: #60a5fa; text-decoration: none; }
  </style>
</head>
<body>
  <div class="shell">
    <div class="warn">${labels.warn}</div>
    <div class="card">
      <div class="head">
        <div>
          <span class="badge">OneGate DZ • ${labels.merchant}</span>
          <h1>${title}</h1>
          <p class="sub">Ref: ${orderText}</p>
        </div>
      </div>
      <div class="amount-box">
        <span style="font-size:12px;color:#94a3b8;">${labels.total}</span>
        <span class="amount" dir="ltr">${amountText}</span>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;background:#0b101b;border:1px solid #1f293d;border-radius:10px;padding:8px 12px;margin-bottom:14px;font-size:12px;">
        <span style="color:#94a3b8;">${isAr ? "تنتهي صلاحية الطلب خلال" : session.locale === "fr" ? "Session expire dans" : "Session expires in"}</span>
        <strong id="countdown" dir="ltr" style="color:#34d399;font-family:monospace;font-size:14px;">10:00</strong>
      </div>

      <form method="GET" action="/pay/${encodeURIComponent(session.id)}/otp">
        <label class="lbl">${labels.cardType}</label>
        <div class="net-grid">
          <label class="net-opt active-cib" id="lbl-cib">
            <input type="radio" name="method" value="cib" checked />
            CIB (SATIM)
          </label>
          <label class="net-opt" id="lbl-eda">
            <input type="radio" name="method" value="edahabia" />
            Edahabia (Algérie Poste)
          </label>
        </div>
        <div class="field">
          <label class="lbl" for="cardNum">${labels.cardNum}</label>
          <input class="inp" id="cardNum" dir="ltr" value="6280 0000 0000 0001" readonly />
        </div>
        <div class="field">
          <label class="lbl" for="holder">${labels.holder}</label>
          <input class="inp" id="holder" value="TEST USER SANDBOX" readonly />
        </div>
        <div class="row field">
          <div>
            <label class="lbl" for="exp">${labels.exp}</label>
            <input class="inp" id="exp" dir="ltr" value="12/29" readonly />
          </div>
          <div>
            <label class="lbl" for="cvv">${labels.cvv}</label>
            <input class="inp" id="cvv" dir="ltr" value="123" readonly />
          </div>
        </div>
        <button type="submit" class="btn-primary">${labels.submit}</button>
      </form>

      <div class="divider">${labels.quickTitle}</div>
      <form method="POST" action="/pay/${encodeURIComponent(session.id)}/action" class="quick">
        <button type="submit" name="outcome" value="paid:cib" class="btn-cib">Simulate Pay (CIB Card)</button>
        <button type="submit" name="outcome" value="paid:edahabia" class="btn-edahabia">Simulate Pay (Edahabia Card)</button>
        <button type="submit" name="outcome" value="failed" class="btn-fail">${labels.failBtn}</button>
        <button type="submit" name="outcome" value="canceled" class="btn-cancel">${labels.cancelBtn}</button>
      </form>
      <p class="meta">Session: ${escapeHtml(session.id)} • <a href="/">Console</a></p>
    </div>
  </div>
  <script>
    const cib = document.getElementById("lbl-cib");
    const eda = document.getElementById("lbl-eda");
    const cardNum = document.getElementById("cardNum");
    function sync(method) {
      cib.className = "net-opt" + (method === "cib" ? " active-cib" : "");
      eda.className = "net-opt" + (method === "edahabia" ? " active-edahabia" : "");
      cardNum.value = method === "cib" ? "6280 0000 0000 0001" : "6073 0000 0000 0002";
    }
    cib.addEventListener("click", () => sync("cib"));
    eda.addEventListener("click", () => sync("edahabia"));
    const expiresAtMs = ${Date.parse(session.expiresAt)};
    const countdownEl = document.getElementById("countdown");
    function tick() {
      const left = Math.max(0, Math.floor((expiresAtMs - Date.now()) / 1000));
      const mm = String(Math.floor(left / 60)).padStart(2, "0");
      const ss = String(left % 60).padStart(2, "0");
      countdownEl.textContent = mm + ":" + ss;
      if (left <= 120) countdownEl.style.color = "#facc15";
      if (left === 0) { countdownEl.style.color = "#f87171"; location.reload(); }
    }
    tick();
    setInterval(tick, 1000);
  </script>
</body>
</html>`;
}

function renderOtpHtml(session: MockSessionRecord, method: "cib" | "edahabia"): string {
  const isAr = session.locale === "ar";
  const dir = isAr ? "rtl" : "ltr";
  const netLabel = method === "edahabia" ? "Edahabia" : "CIB";
  return `<!DOCTYPE html>
<html lang="${session.locale}" dir="${dir}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>OneGate DZ — 3DS OTP Verification (Sandbox)</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #090d16; color: #f8fafc; padding: 16px; }
    .card { width: 100%; max-width: 420px; background: #111827; border: 1px solid #222f46; border-radius: 18px; padding: 24px; box-shadow: 0 24px 60px rgba(0,0,0,0.55); }
    .badge { display: inline-block; font-size: 11px; font-weight: 600; padding: 4px 10px; border-radius: 999px; background: rgba(234,179,8,0.16); color: #fde047; border: 1px solid #ca8a04; margin-bottom: 12px; }
    h1 { font-size: 19px; margin: 0 0 6px; }
    p { font-size: 13px; color: #94a3b8; margin: 0 0 16px; line-height: 1.5; }
    input { width: 100%; text-align: center; letter-spacing: 0.35em; font-size: 22px; font-weight: 700; background: #0b101b; border: 1.5px solid #26334d; border-radius: 12px; padding: 12px; color: #f8fafc; margin-bottom: 12px; }
    button { width: 100%; padding: 12px; border-radius: 10px; border: 0; font-size: 14px; font-weight: 600; cursor: pointer; margin-bottom: 8px; }
    .btn-ok { background: #10b981; color: #052e16; }
    .btn-back { background: #1e293b; color: #cbd5e1; }
    .codes { background: #0b101b; border: 1px solid #1f293d; border-radius: 10px; padding: 10px 12px; font-size: 12px; color: #cbd5e1; margin-bottom: 14px; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">3D-Secure OTP • ${netLabel} Sandbox</span>
    <h1>${isAr ? "تأكيد رمز التحقق (تجريبي)" : "3D-Secure Verification"}</h1>
    <p>${isAr ? "مبلغ العملية:" : "Amount:"} <strong dir="ltr">${session.amount.toLocaleString("en-US")} DZD</strong></p>
    <div class="codes">
      ${isAr ? "أدخل <strong>123456</strong> لنجاح الدفع، أو <strong>000000</strong> لمحاكاة الرفض." : "Use <strong>123456</strong> to approve payment, or <strong>000000</strong> to simulate decline."}
    </div>
    <form method="POST" action="/pay/${encodeURIComponent(session.id)}/otp">
      <input type="hidden" name="method" value="${method}" />
      <input type="text" name="otp" dir="ltr" value="123456" maxlength="6" required />
      <button type="submit" class="btn-ok">${isAr ? "تأكيد الدفع" : "Confirm Payment"}</button>
    </form>
    <form method="POST" action="/pay/${encodeURIComponent(session.id)}/action">
      <button type="submit" name="outcome" value="canceled" class="btn-back">${isAr ? "إلغاء العملية" : "Cancel Transaction"}</button>
    </form>
  </div>
</body>
</html>`;
}

function renderReceiptHtml(session: MockSessionRecord): string {
  const isPaid = session.status === "paid";
  const target = isPaid ? session.successUrl : session.failureUrl;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>OneGate DZ — Sandbox Receipt</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #090d16; color: #f8fafc; padding: 16px; }
    .card { width: 100%; max-width: 440px; background: #111827; border: 1px solid #222f46; border-radius: 18px; padding: 24px; }
    h1 { font-size: 20px; margin: 12px 0 4px; }
    .row { display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid #1f293d; font-size: 13px; }
    .k { color: #94a3b8; } .v { font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .btn { display: block; text-align: center; margin-top: 16px; padding: 12px; border-radius: 10px; background: #2563eb; color: #fff; text-decoration: none; font-weight: 600; font-size: 14px; }
    .btn2 { display: block; text-align: center; margin-top: 8px; padding: 10px; border-radius: 10px; background: #1e293b; color: #cbd5e1; text-decoration: none; font-size: 13px; }
  </style>
</head>
<body>
  <div class="card">
    ${statusPill(session.status)}
    <h1>${isPaid ? "Payment Approved (Sandbox)" : `Payment ${escapeHtml(session.status.toUpperCase())}`}</h1>
    <div class="row"><span class="k">Session ID</span><span class="v">${escapeHtml(session.id)}</span></div>
    <div class="row"><span class="k">Order Ref</span><span class="v">${escapeHtml(session.orderId || "—")}</span></div>
    <div class="row"><span class="k">Amount</span><span class="v">${session.amount.toLocaleString("en-US")} DZD</span></div>
    <div class="row"><span class="k">Network</span><span class="v">${escapeHtml((session.paymentMethod || "—").toUpperCase())}</span></div>
    <div class="row"><span class="k">Webhook</span><span class="v">${session.lastWebhook ? (session.lastWebhook.statusCode ? `HTTP ${session.lastWebhook.statusCode}` : "ERROR") : "Not set"}</span></div>
    <a class="btn" href="${escapeHtml(target)}">Continue to Merchant Return URL →</a>
    <a class="btn2" href="/">Back to Sandbox Console</a>
  </div>
</body>
</html>`;
}

async function dispatchWebhook(
  webhookUrl: string,
  secret: string,
  session: MockSessionRecord,
  logs: MockWebhookLog[]
): Promise<void> {
  const eventType =
    session.status === "paid"
      ? "payment.paid"
      : session.status === "failed"
        ? "payment.failed"
        : session.status === "canceled"
          ? "payment.canceled"
          : session.status === "expired"
            ? "payment.expired"
            : "unknown";

  const payload = JSON.stringify({
    type: eventType,
    provider: "mock",
    paymentId: session.id,
    amount: session.amount,
    orderId: session.orderId,
    paymentMethod: session.paymentMethod,
    status: session.status,
    paidAt: session.paidAt,
  });

  const signature = createHmac("sha256", secret).update(payload).digest("hex");
  const logEntry: MockWebhookLog = {
    paymentId: session.id,
    url: webhookUrl,
    event: eventType,
    statusCode: null,
    sentAt: new Date().toISOString(),
  };

  try {
    const resp = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        signature,
        "x-onegate-signature": signature,
      },
      body: payload,
    });
    logEntry.statusCode = resp.status;
  } catch (err) {
    logEntry.error = err instanceof Error ? err.message : "Network error";
  }

  session.lastWebhook = logEntry;
  logs.push(logEntry);
}

/**
 * Starts a local OneGate DZ Mock Sandbox HTTP server with merchant console,
 * CIB/Edahabia checkout UI, 3DS OTP step, receipts, and HMAC-SHA256 webhooks.
 */
export async function startMockServer(
  options: MockServerOptions = {}
): Promise<MockServerInstance> {
  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 4500;
  const webhookSecret = options.webhookSecret ?? "onegate_mock_secret";
  const sessionTtlMs = options.sessionTtlMs ?? 10 * 60 * 1000; // 10 minutes (standard in Algeria)
  const sessions = new Map<string, MockSessionRecord>();
  const webhookLogs: MockWebhookLog[] = [];

  async function enforceExpiry(record: MockSessionRecord): Promise<void> {
    if (record.status === "pending" && Date.now() >= Date.parse(record.expiresAt)) {
      record.status = "expired";
      if (record.webhookUrl) {
        await dispatchWebhook(record.webhookUrl, webhookSecret, record, webhookLogs);
      }
    }
  }

  let baseUrl = "";

  const server: Server = createServer(async (req, res) => {
    const method = (req.method || "GET").toUpperCase();
    const reqUrl = new URL(req.url || "/", baseUrl || `http://${host}:${requestedPort}`);
    const pathname = reqUrl.pathname;

    if (method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      });
      res.end();
      return;
    }

    if (method === "GET" && pathname === "/") {
      for (const s of sessions.values()) {
        await enforceExpiry(s);
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        renderDashboardHtml(baseUrl, Array.from(sessions.values()), webhookLogs, webhookSecret)
      );
      return;
    }

    if (method === "POST" && pathname === "/demo") {
      const raw = await readBody(req);
      const params = new URLSearchParams(raw);
      const parsedAmount = Number(params.get("amount") || 2500);
      const amount = Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : 2500;
      const orderId = (params.get("orderId") || `DEMO-${sessions.size + 1}`).trim();
      const description = (params.get("description") || "OneGate DZ Demo Order").trim();
      const rawLocale = params.get("locale");
      const locale: "ar" | "fr" | "en" =
        rawLocale === "ar" || rawLocale === "en" ? rawLocale : "fr";
      const webhookUrl = (params.get("webhookUrl") || "").trim() || options.defaultWebhookUrl;

      const id = `mock_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
      const nowMs = Date.now();
      sessions.set(id, {
        id,
        amount,
        currency: "DZD",
        orderId,
        description,
        status: "pending",
        successUrl: `${baseUrl}/`,
        failureUrl: `${baseUrl}/`,
        webhookUrl,
        locale,
        createdAt: new Date(nowMs).toISOString(),
        expiresAt: new Date(nowMs + sessionTtlMs).toISOString(),
      });
      res.writeHead(302, { Location: `/pay/${encodeURIComponent(id)}` });
      res.end();
      return;
    }

    if (method === "GET" && pathname === "/health") {
      sendJson(res, 200, {
        ok: true,
        service: "onegate-dz-mock",
        sessions: sessions.size,
      });
      return;
    }

    if (method === "POST" && pathname === "/api/payments") {
      const raw = await readBody(req);
      let body: Record<string, unknown>;
      try {
        body = JSON.parse(raw || "{}") as Record<string, unknown>;
      } catch {
        sendJson(res, 400, { message: "Invalid JSON body" });
        return;
      }

      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        sendJson(res, 400, { message: "amount must be a positive number" });
        return;
      }

      const successUrl =
        typeof body.successUrl === "string" ? body.successUrl : `${baseUrl}/health`;
      const failureUrl =
        typeof body.failureUrl === "string" ? body.failureUrl : successUrl;
      const id = `mock_${randomUUID().replace(/-/g, "").slice(0, 16)}`;

      const nowMs = Date.now();
      const record: MockSessionRecord = {
        id,
        amount,
        currency: "DZD",
        orderId: typeof body.orderId === "string" ? body.orderId : undefined,
        description: typeof body.description === "string" ? body.description : undefined,
        paymentMethod:
          body.paymentMethod === "cib" || body.paymentMethod === "edahabia"
            ? body.paymentMethod
            : undefined,
        status: "pending",
        successUrl,
        failureUrl,
        webhookUrl:
          typeof body.webhookUrl === "string"
            ? body.webhookUrl
            : options.defaultWebhookUrl,
        locale:
          body.locale === "ar" || body.locale === "fr" || body.locale === "en"
            ? body.locale
            : "fr",
        createdAt: new Date(nowMs).toISOString(),
        expiresAt: new Date(nowMs + sessionTtlMs).toISOString(),
      };

      sessions.set(id, record);
      sendJson(res, 201, {
        id: record.id,
        checkoutUrl: `${baseUrl}/pay/${record.id}`,
        status: record.status,
        amount: record.amount,
        currency: record.currency,
        expiresAt: record.expiresAt,
      });
      return;
    }

    const apiMatch = pathname.match(/^\/api\/payments\/([^/]+)$/);
    if (method === "GET" && apiMatch) {
      const id = decodeURIComponent(apiMatch[1]!);
      const record = sessions.get(id);
      if (!record) {
        sendJson(res, 404, { message: "Payment session not found" });
        return;
      }
      await enforceExpiry(record);
      sendJson(res, 200, record);
      return;
    }

    const receiptMatch = pathname.match(/^\/pay\/([^/]+)\/receipt$/);
    if (method === "GET" && receiptMatch) {
      const id = decodeURIComponent(receiptMatch[1]!);
      const record = sessions.get(id);
      if (!record) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Mock payment session not found");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(renderReceiptHtml(record));
      return;
    }

    const otpMatch = pathname.match(/^\/pay\/([^/]+)\/otp$/);
    if (otpMatch) {
      const id = decodeURIComponent(otpMatch[1]!);
      const record = sessions.get(id);
      if (!record) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Mock payment session not found");
        return;
      }

      if (method === "GET") {
        const payMethod = reqUrl.searchParams.get("method") === "edahabia" ? "edahabia" : "cib";
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(renderOtpHtml(record, payMethod));
        return;
      }

      if (method === "POST") {
        const raw = await readBody(req);
        const params = new URLSearchParams(raw);
        const otp = (params.get("otp") || "").trim();
        const payMethod: PaymentMethod =
          params.get("method") === "edahabia" ? "edahabia" : "cib";
        record.paymentMethod = payMethod;
        if (otp === "123456") {
          record.status = "paid";
          record.paidAt = new Date().toISOString();
        } else {
          record.status = "failed";
        }

        if (record.webhookUrl) {
          await dispatchWebhook(record.webhookUrl, webhookSecret, record, webhookLogs);
        }

        res.writeHead(302, { Location: `/pay/${encodeURIComponent(record.id)}/receipt` });
        res.end();
        return;
      }
    }

    const payPageMatch = pathname.match(/^\/pay\/([^/]+)$/);
    if (method === "GET" && payPageMatch) {
      const id = decodeURIComponent(payPageMatch[1]!);
      const record = sessions.get(id);
      if (!record) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Mock payment session not found");
        return;
      }
      await enforceExpiry(record);
      if (record.status === "expired") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(renderReceiptHtml(record));
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(renderCheckoutHtml(record));
      return;
    }

    const actionMatch = pathname.match(/^\/pay\/([^/]+)\/action$/);
    if (method === "POST" && actionMatch) {
      const id = decodeURIComponent(actionMatch[1]!);
      const record = sessions.get(id);
      if (!record) {
        sendJson(res, 404, { message: "Payment session not found" });
        return;
      }
      await enforceExpiry(record);
      if (record.status === "expired") {
        if ((req.headers.accept || "").includes("application/json")) {
          sendJson(res, 410, { ...record, message: "Payment session expired (10 min limit)" });
        } else {
          res.writeHead(302, { Location: `/pay/${encodeURIComponent(record.id)}/receipt` });
          res.end();
        }
        return;
      }

      const raw = await readBody(req);
      let outcome = "";
      if ((req.headers["content-type"] || "").includes("application/json")) {
        try {
          const parsed = JSON.parse(raw || "{}") as Record<string, unknown>;
          outcome = typeof parsed.outcome === "string" ? parsed.outcome : "";
        } catch {
          outcome = "";
        }
      } else {
        const params = new URLSearchParams(raw);
        outcome = params.get("outcome") || "";
      }

      if (outcome.startsWith("paid")) {
        record.status = "paid";
        record.paidAt = new Date().toISOString();
        const methodPart = outcome.split(":")[1];
        if (methodPart === "cib" || methodPart === "edahabia") {
          record.paymentMethod = methodPart;
        }
      } else if (outcome === "failed") {
        record.status = "failed";
      } else {
        record.status = "canceled";
      }

      if (record.webhookUrl) {
        await dispatchWebhook(record.webhookUrl, webhookSecret, record, webhookLogs);
      }

      const redirectTarget =
        record.status === "paid" ? record.successUrl : record.failureUrl;

      if ((req.headers.accept || "").includes("application/json")) {
        sendJson(res, 200, { ...record, redirectUrl: redirectTarget });
      } else {
        res.writeHead(302, { Location: `/pay/${encodeURIComponent(record.id)}/receipt` });
        res.end();
      }
      return;
    }

    sendJson(res, 404, { message: "Not found" });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : requestedPort;
  baseUrl = `http://${host}:${actualPort}`;

  return {
    url: baseUrl,
    port: actualPort,
    webhookSecret,
    getSession(id: string) {
      return sessions.get(id);
    },
    close() {
      return new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}
