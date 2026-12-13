import crypto from "crypto";

const PAYMENT_MODE = process.env.PAYMENT_MODE || "test"; // "test" -> 1.99 TL | "live" -> 49.90 TL
const EXPECTED_AMOUNT = PAYMENT_MODE === "live" ? "49.90" : "1.99";

function generateUniqueSessionId() {
  const rand = crypto.randomInt(100000, 999999);
  return `IQTR-${Date.now()}-${rand}`;
}

function verifyShopierSignature(rawBody, signatureHeader) {
  const secret = process.env.SHOPIER_WEBHOOK_SECRET;
  if (!secret) {
    return PAYMENT_MODE === "test";
  }
  if (!signatureHeader) return false;

  const expectedHex = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("hex");
  const expectedBase64 = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("base64");

  const incoming = String(signatureHeader).trim();
  const candidates = [expectedHex, expectedBase64];

  return candidates.some((exp) => {
    try {
      const a = Buffer.from(exp);
      const b = Buffer.from(incoming);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch (_) {
      return false;
    }
  });
}

async function upsertSupabaseSession(supabaseUrl, supabaseKey, row) {
  const endpoint = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1/payments?on_conflict=session_id`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      apikey: supabaseKey,
      Authorization: `Bearer ${supabaseKey}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=representation"
    },
    body: JSON.stringify(row)
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(`Supabase hatası (${response.status}): ${errText}`);
  }
  return response.json();
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const supabaseUrl =
    process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    "";

  if (!supabaseUrl || !supabaseKey) {
    return res.status(500).json({
      ok: false,
      error: "Supabase ortam değişkenleri tanımlı değil."
    });
  }

  const body = req.body && typeof req.body === "object" ? req.body : {};

  // 1) Frontend'den yeni oturum başlatma
  if (body.action === "create_checkout") {
    const sessionId = String(
      body.sessionId || body.orderId || generateUniqueSessionId()
    ).trim();

    try {
      await upsertSupabaseSession(supabaseUrl, supabaseKey, {
        session_id: sessionId,
        status: "pending",
        package_type: PAYMENT_MODE === "live" ? "live_49_90" : "test_1_99"
      });
    } catch (err) {
      return res.status(502).json({
        ok: false,
        error: err.message || "Sipariş kaydı oluşturulamadı."
      });
    }

    const basePayUrl = process.env.SHOPIER_PAYMENT_URL || "";
    const paymentUrl = basePayUrl
      ? `${basePayUrl}${basePayUrl.includes("?") ? "&" : "?"}order_id=${encodeURIComponent(
          sessionId
        )}&amount=${encodeURIComponent(EXPECTED_AMOUNT)}`
      : "";

    return res.status(200).json({
      ok: true,
      orderId: sessionId,
      sessionId,
      amount: EXPECTED_AMOUNT,
      currency: "TRY",
      mode: PAYMENT_MODE,
      paymentUrl
    });
  }

  // 2) Shopier'den gelen ödeme bildirimi (Webhook)
  const rawBodyString =
    typeof req.body === "string" ? req.body : JSON.stringify(body);
  const sig =
    req.headers["x-shopier-signature"] ||
    req.headers["shopier-signature"] ||
    body.signature ||
    "";

  if (!verifyShopierSignature(rawBodyString, sig)) {
    return res.status(401).json({
      ok: false,
      error: "Geçersiz veya eksik webhook imzası"
    });
  }

  const incomingSessionId = String(
    body.platform_order_id ||
      body.order_id ||
      body.orderId ||
      body.session_id ||
      body.sessionId ||
      ""
  ).trim();

  const rawAmount = body.total_amount ?? body.amount ?? EXPECTED_AMOUNT;
  const paidAmount = Number(String(rawAmount).replace(",", "."));
  const minRequired = Number(EXPECTED_AMOUNT);
  const statusText = String(
    body.status || body.payment_status || ""
  ).toLowerCase();

  const isPaidStatus =
    statusText === "paid" ||
    statusText === "success" ||
    statusText === "completed" ||
    body.is_paid === true ||
    body.status === 1 ||
    body.status === "1";

  if (
    !incomingSessionId ||
    !isPaidStatus ||
    Number.isNaN(paidAmount) ||
    paidAmount < minRequired
  ) {
    return res.status(400).json({
      ok: false,
      error: "Sipariş numarası, ödeme durumu veya tutar doğrulaması başarısız",
      expectedAmount: EXPECTED_AMOUNT
    });
  }

  try {
    await upsertSupabaseSession(supabaseUrl, supabaseKey, {
      session_id: incomingSessionId,
      status: "paid",
      package_type: PAYMENT_MODE === "live" ? "live_49_90" : "test_1_99"
    });
  } catch (err) {
    return res.status(502).json({
      ok: false,
      error: "Ödeme durumu veritabanına işlenemedi."
    });
  }

  return res.status(200).json({
    ok: true,
    orderId: incomingSessionId,
    sessionId: incomingSessionId,
    status: "paid",
    amount: String(paidAmount)
  });
}
