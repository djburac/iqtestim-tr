const PAYMENT_MODE = process.env.PAYMENT_MODE || "test";
const EXPECTED_AMOUNT = PAYMENT_MODE === "live" ? "49.90" : "1.99";

export default async function handler(req, res) {
  if (req.method !== "POST" && req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const body = req.body && typeof req.body === "object" ? req.body : {};
  const query = req.query && typeof req.query === "object" ? req.query : {};

  const sessionId = String(
    body.sessionId ||
      body.session_id ||
      body.orderId ||
      body.order_id ||
      query.sessionId ||
      query.session_id ||
      query.orderId ||
      query.order_id ||
      ""
  ).trim();

  if (!sessionId) {
    return res.status(400).json({
      paid: false,
      verified: false,
      status: "missing_session_id",
      expectedAmount: EXPECTED_AMOUNT,
      message: "Oturum veya sipariş bilgisi eksik."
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
    const endpoint = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1/payments?session_id=eq.${encodeURIComponent(
      sessionId
    )}&select=session_id,status,package_type,gift_code`;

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
        sessionId,
        error: "Ödeme kaydı sorgulanırken veritabanı hatası oluştu."
      });
    }

    const rows = await response.json();
    const record = Array.isArray(rows) ? rows[0] : null;

    if (!record || String(record.status || "").toLowerCase() !== "paid") {
      return res.status(200).json({
        paid: false,
        verified: false,
        orderId: sessionId,
        sessionId,
        status: record ? record.status : "not_found",
        expectedAmount: EXPECTED_AMOUNT,
        message: `Bu siparişe ait ${EXPECTED_AMOUNT} TL ödeme henüz onaylanmadı.`
      });
    }

    return res.status(200).json({
      paid: true,
      verified: true,
      orderId: record.session_id,
      sessionId: record.session_id,
      packageType: record.package_type || "",
      status: "paid"
    });
  } catch (err) {
    return res.status(500).json({
      paid: false,
      verified: false,
      sessionId,
      error: "Ödeme kontrolü sırasında beklenmeyen bir hata oluştu."
    });
  }
}
