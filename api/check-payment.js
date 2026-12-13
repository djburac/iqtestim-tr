const PAYMENT_MODE = process.env.PAYMENT_MODE || "test"; // "test" -> 1.99 TL | "live" -> 49.90 TL
const EXPECTED_AMOUNT = PAYMENT_MODE === "live" ? "49.90" : "1.99";

export default async function handler(req, res) {
  if (req.method !== "POST" && req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const body = req.body && typeof req.body === "object" ? req.body : {};
  const query = req.query && typeof req.query === "object" ? req.query : {};

  const orderId = String(
    body.orderId ||
      body.order_id ||
      body.sessionId ||
      body.session_id ||
      query.orderId ||
      query.order_id ||
      query.sessionId ||
      query.session_id ||
      ""
  ).trim();

  if (!orderId) {
    return res.status(400).json({
      paid: false,
      verified: false,
      status: "missing_order_id",
      expectedAmount: EXPECTED_AMOUNT,
      message: "Sipariş veya oturum bilgisi eksik."
    });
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
      paid: false,
      verified: false,
      error: "Supabase ortam değişkenleri tanımlı değil."
    });
  }

  try {
    const endpoint = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1/payments?order_id=eq.${encodeURIComponent(
      orderId
    )}&select=order_id,status,amount,currency,paid_at`;

    const response = await fetch(endpoint, {
      method: "GET",
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        "Content-Type": "application/json"
      }
    });

    if (!response.ok) {
      return res.status(502).json({
        paid: false,
        verified: false,
        orderId,
        error: "Ödeme kaydı sorgulanırken veritabanı hatası oluştu."
      });
    }

    const rows = await response.json();
    const record = Array.isArray(rows) ? rows[0] : null;

    if (!record || String(record.status || "").toLowerCase() !== "paid") {
      return res.status(200).json({
        paid: false,
        verified: false,
        orderId,
        status: record ? record.status : "not_found",
        expectedAmount: EXPECTED_AMOUNT,
        message: `Bu siparişe ait ${EXPECTED_AMOUNT} TL ödeme henüz onaylanmadı.`
      });
    }

    const paidAmount = Number(String(record.amount ?? EXPECTED_AMOUNT).replace(",", "."));
    const minAmount = Number(EXPECTED_AMOUNT);

    if (Number.isNaN(paidAmount) || paidAmount < minAmount) {
      return res.status(200).json({
        paid: false,
        verified: false,
        orderId,
        status: "amount_mismatch",
        expectedAmount: EXPECTED_AMOUNT,
        paidAmount: record.amount,
        message: `Ödenen tutar beklenen ${EXPECTED_AMOUNT} TL tutarının altında.`
      });
    }

    return res.status(200).json({
      paid: true,
      verified: true,
      orderId: record.order_id,
      amount: String(record.amount || EXPECTED_AMOUNT),
      currency: record.currency || "TRY",
      status: "paid",
      paidAt: record.paid_at || null
    });
  } catch (err) {
    return res.status(500).json({
      paid: false,
      verified: false,
      orderId,
      error: "Ödeme kontrolü sırasında beklenmeyen bir hata oluştu."
    });
  }
}
