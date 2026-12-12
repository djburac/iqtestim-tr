export default async function handler(req, res) {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_KEY;
  if (!supabaseUrl || !supabaseKey) {
    return res.status(500).json({ ok: false, error: "Missing Supabase env vars" });
  }

  const sessionId = String((req.query && req.query.session_id) || (req.body && req.body.session_id) || "").trim();
  if (!sessionId) {
    return res.status(400).json({ ok: false, paid: false, error: "Missing session_id" });
  }

  const headers = {
    apikey: supabaseKey,
    Authorization: "Bearer " + supabaseKey,
    "Content-Type": "application/json"
  };

  try {
    const payRes = await fetch(
      supabaseUrl + "/rest/v1/payments?session_id=eq." + encodeURIComponent(sessionId) + "&select=status,package_type,gift_code",
      { headers }
    );
    const rows = await payRes.json();
    const row = rows && rows[0];

    if (!row || row.status !== "paid") {
      return res.status(200).json({ ok: true, paid: false });
    }

    let remaining = 3;
    if (row.gift_code) {
      const giftRes = await fetch(
        supabaseUrl + "/rest/v1/gift_codes?code=eq." + encodeURIComponent(row.gift_code) + "&select=remaining",
        { headers }
      );
      const giftRows = await giftRes.json();
      if (giftRows && giftRows[0] && typeof giftRows[0].remaining === "number") {
        remaining = giftRows[0].remaining;
      }
    }

    return res.status(200).json({
      ok: true,
      paid: true,
      package_type: row.package_type || "solo",
      gift_code: row.gift_code || "",
      remaining: remaining
    });
  } catch (err) {
    return res.status(500).json({ ok: false, paid: false, error: String(err) });
  }
}
