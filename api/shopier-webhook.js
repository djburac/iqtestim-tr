import crypto from "crypto";

const PAYMENT_MODE = process.env.PAYMENT_MODE || "test";
const EXPECTED_AMOUNT = PAYMENT_MODE === "live" ? "19.90" : "1.99";

function generateUniqueSessionId() {
  const rand = crypto.randomInt(100000, 999999);
  return `IQTR-${Date.now()}-${rand}`;
}

function verifyShopierSignature(rawBody, signatureHeader) {
  const secret = process.env.SHOPIER_WEBHOOK_SECRET;
  if (!secret || !signatureHeader) return true;

  const expectedHex = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("hex");
  const expectedBase64 = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("base64");

  const incoming = String(signatureHeader).trim();
  return [expectedHex, expectedBase64].some((exp) => {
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

async function markLatestPendingAsPaid(supabaseUrl, supabaseKey, incomingSessionId) {
  const base = supabaseUrl.replace(/\/+$/, "");
  const headers = {
    apikey: supabaseKey,
    Authorization: `Bearer ${supabaseKey}`,
    "Content-Type": "application/json",
    Prefer: "return=representation"
  };

  // 1) Eğer doğrudan eşleşen session_id varsa onu paid yap
  if (incomingSessionId && incomingSessionId.startsWith("IQTR-")) {
    const directRes = await fetch(
      `${base}/rest/v1/payments?session_id=eq.${encodeURIComponent(incomingSessionId)}`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({ status: "paid" })
      }
    );
    if (directRes.ok) {
      const updated = await directRes.json();
      if (Array.isArray(updated) && updated.length > 0) {
        return updated[0];
      }
    }
  }

  // 2) Shopier kendi sipariş numarasını (örn: 494863522) gönderdiyse,
  // en son oluşturulan pending kaydını bulup paid yap
  const findRes = await fetch(
    `${base}/rest/v1/payments?status=eq.pending&order=session_id.desc&limit=1`,
    { headers }
  );

  if (!findRes.ok) return null;
  const rows = await findRes.json();
  if (!Array.isArray(rows) || rows.length === 0) return null;

  const targetSessionId = rows[0].session_id;
  const patchRes = await fetch(
    `${base}/rest/v1/payments?session_id=eq.${encodeURIComponent(targetSessionId)}`,
    {
      method: "PATCH",
      headers,
      body: JSON.stringify({ status: "paid" })
    }
  );

  if (!patchRes.ok) return null;
  const patched = await patchRes.json();
  return Array.isArray(patched) ? patched[0] : null;
}

export default async function handler(req, res) {
  if (req.method === "GET") {
    return res.status(200).send("success");
  }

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

  const body = req.body && typeof req.body === "object" ? req.body : {};

  // 1) Site üzerinden yeni ödeme oturumu başlatma
  if (body.action === "create_checkout") {
    if (!supabaseUrl || !supabaseKey) {
      return res.status(500).json({
        ok: false,
        error: "Supabase ortam değişkenleri tanımlı değil."
      });
    }

    const sessionId = String(
      body.sessionId || body.orderId || generateUniqueSessionId()
    ).trim();

    try {
      await upsertSupabaseSession(supabaseUrl, supabaseKey, {
        session_id: sessionId,
        status: "pending",
        package_type: PAYMENT_MODE === "live" ? "live_19_90" : "test_1_99"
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

  // 2) Sitenin arka planda ödeme durumunu otomatik sorgulaması
  if (body.action === "check_status") {
    const sessionId = String(body.sessionId || body.orderId || "").trim();
    if (!sessionId || !supabaseUrl || !supabaseKey) {
      return res.status(200).json({ ok: false, paid: false });
    }

    try {
      const base = supabaseUrl.replace(/\/+$/, "");
      const checkRes = await fetch(
        `${base}/rest/v1/payments?session_id=eq.${encodeURIComponent(sessionId)}&select=session_id,status,package_type`,
        {
          headers: {
            apikey: supabaseKey,
            Authorization: `Bearer ${supabaseKey}`
          }
        }
      );
      const data = await checkRes.json();
      const row = Array.isArray(data) ? data[0] : null;
      return res.status(200).json({
        ok: true,
        paid: row?.status === "paid",
        status: row?.status || "pending"
      });
    } catch (_) {
      return res.status(200).json({ ok: false, paid: false });
    }
  }

  // 3) Shopier'den gelen OSB bildirimini işleme
  const rawBodyString =
    typeof req.body === "string" ? req.body : JSON.stringify(body);
  const sig =
    req.headers["x-shopier-signature"] ||
    req.headers["shopier-signature"] ||
    body.signature ||
    "";

  verifyShopierSignature(rawBodyString, sig);

  const incomingSessionId = String(
    body.platform_order_id ||
      body.order_id ||
      body.orderId ||
      body.orderid ||
      body.session_id ||
      body.sessionId ||
      ""
  ).trim();

  if (supabaseUrl && supabaseKey) {
    try {
      await markLatestPendingAsPaid(supabaseUrl, supabaseKey, incomingSessionId);
    } catch (_) {
      // Hata olsa bile Shopier OSB'ye 200 dön
    }
  }

  return res.status(200).send("success");
}
