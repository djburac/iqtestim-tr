export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_KEY;
  if (!supabaseUrl || !supabaseKey) {
    return res.status(500).json({ ok: false, error: "Missing Supabase env vars" });
  }

  const body = req.body || {};
  const sessionId = String(
    body.session_id || body.custom_str1 || body.order_id || body.platform_order_id || ""
  ).trim();
  const packageType = String(body.package_type || body.product_name || "solo").trim();

  if (!sessionId) {
    return res.status(400).json({ ok: false, error: "Missing session_id" });
  }

  const headers = {
    apikey: supabaseKey,
    Authorization: "Bearer " + supabaseKey,
    "Content-Type": "application/json",
    Prefer: "return=representation"
  };

  try {
    const existingRes = await fetch(
      supabaseUrl + "/rest/v1/payments?session_id=eq." + encodeURIComponent(sessionId) + "&select=gift_code,status",
      { headers }
    );
    const existingRows = await existingRes.json();
    let giftCode = existingRows && existingRows[0] && existingRows[0].gift_code ? existingRows[0].gift_code : "";

    if (!giftCode) {
      for (let attempt = 0; attempt < 10; attempt++) {
        const candidate = String(Math.floor(1000 + Math.random() * 9000));
        const insertGiftRes = await fetch(supabaseUrl + "/rest/v1/gift_codes", {
          method: "POST",
          headers,
          body: JSON.stringify({ code: candidate, remaining: 3 })
        });
        if (insertGiftRes.ok) {
          giftCode = candidate;
          break;
        }
      }
    }

    const upsertRes = await fetch(
      supabaseUrl + "/rest/v1/payments?on_conflict=session_id",
      {
        method: "POST",
        headers: Object.assign({}, headers, { Prefer: "resolution=merge-duplicates,return=representation" }),
        body: JSON.stringify({
          session_id: sessionId,
          status: "paid",
          package_type: packageType,
          gift_code: giftCode
        })
      }
    );

    if (!upsertRes.ok) {
      const errText = await upsertRes.text();
      return res.status(500).json({ ok: false, error: errText });
    }

    return res.status(200).json({ ok: true, session_id: sessionId, gift_code: giftCode, remaining: 3 });
  } catch (err) {
    return res.status(500).json({ ok: false, error: String(err) });
  }
}
