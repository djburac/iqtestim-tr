export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_KEY;
  if (!supabaseUrl || !supabaseKey) {
    return res.status(500).json({ ok: false, error: "Missing Supabase env vars" });
  }

  const rawCode = String((req.body && req.body.code) || "").replace(/\D/g, "").slice(0, 4);
  if (rawCode.length !== 4) {
    return res.status(400).json({ ok: false, error: "4 haneli sayısal kod gir." });
  }

  const headers = {
    apikey: supabaseKey,
    Authorization: "Bearer " + supabaseKey,
    "Content-Type": "application/json",
    Prefer: "return=representation"
  };

  try {
    const getRes = await fetch(
      supabaseUrl + "/rest/v1/gift_codes?code=eq." + encodeURIComponent(rawCode) + "&select=code,remaining",
      { headers }
    );
    const rows = await getRes.json();
    const row = rows && rows[0];

    if (!row) {
      return res.status(200).json({ ok: false, error: rawCode + " kodu bulunamadı." });
    }
    if (row.remaining <= 0) {
      return res.status(200).json({ ok: false, error: rawCode + " kodunun 3 kullanım hakkı tükendi (0 / 3)." });
    }

    const nextRemaining = row.remaining - 1;
    const patchRes = await fetch(
      supabaseUrl + "/rest/v1/gift_codes?code=eq." + encodeURIComponent(rawCode),
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({ remaining: nextRemaining })
      }
    );

    if (!patchRes.ok) {
      return res.status(500).json({ ok: false, error: "Hak güncellenemedi." });
    }

    return res.status(200).json({
      ok: true,
      code: rawCode,
      remaining: nextRemaining
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: String(err) });
  }
}
