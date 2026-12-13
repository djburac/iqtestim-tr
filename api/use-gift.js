export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const body = req.body && typeof req.body === "object" ? req.body : {};
  const code = String(body.code || body.giftCode || "").trim();
  const orderId = String(
    body.orderId || body.order_id || body.sessionId || body.session_id || ""
  ).trim();

  if (!code || !orderId) {
    return res.status(400).json({
      ok: false,
      valid: false,
      error: "Hediye kodu ve sipariş numarası gereklidir."
    });
  }

  // Ortam değişkeninden virgülle ayrılmış özel kodları oku (Örn: GIFT_CODES="IQTEST-OZEL1,IQTEST-OZEL2")
  const rawCodes = process.env.GIFT_CODES || "";
  const validCodes = rawCodes
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);

  if (validCodes.length === 0 || !validCodes.includes(code)) {
    return res.status(403).json({
      ok: false,
      valid: false,
      error: "Geçersiz veya süresi dolmuş hediye kodu."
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
      ok: false,
      error: "Supabase ortam değişkenleri tanımlı değil."
    });
  }

  try {
    const endpoint = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1/payments?on_conflict=order_id`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=representation"
      },
      body: JSON.stringify({
        order_id: orderId,
        status: "paid",
        amount: 0,
        currency: "TRY",
        paid_at: new Date().toISOString()
      })
    });

    if (!response.ok) {
      return res.status(502).json({
        ok: false,
        error: "Hediye kodu onaylanırken veritabanı hatası oluştu."
      });
    }

    return res.status(200).json({
      ok: true,
      valid: true,
      paid: true,
      orderId,
      status: "paid"
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "İşlem sırasında beklenmeyen bir hata oluştu."
    });
  }
}
