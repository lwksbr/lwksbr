const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});

export async function onRequestGet({ request, env }) {
  if (!env.HEALING_DB) return json({ error: "Database is not configured." }, 503);
  if (!request.headers.get("Cf-Access-Authenticated-User-Email")) return json({ error: "Sign in through Cloudflare Access." }, 401);
  const url = new URL(request.url);
  const healer = clean(url.searchParams.get("healer"), 80);
  const month = url.searchParams.get("month") || "";
  const year = url.searchParams.get("year") || "";
  try {
    if (!healer && !month && !year) {
      const { results } = await env.HEALING_DB.prepare("SELECT DISTINCT healer_name FROM healing_entries ORDER BY healer_name COLLATE NOCASE").all();
      return json({ healers: results.map((row) => row.healer_name) });
    }
    if (!healer || !/^\d{2}$/.test(month) || Number(month) < 1 || Number(month) > 12 || !/^\d{4}$/.test(year)) return json({ error: "Select a healer, month, and year." }, 400);
    const start = `${year}-${month}-01`;
    const { results } = await env.HEALING_DB.prepare(
      "SELECT healing_date AS date, patient_name AS name, healing_count AS count, rate_per_healing AS rate FROM healing_entries WHERE healer_name = ? COLLATE NOCASE AND healing_date >= ? AND healing_date < date(?, '+1 month') ORDER BY healing_date, patient_name COLLATE NOCASE, id"
    ).bind(healer, start, start).all();
    return json({ rows: results });
  } catch {
    return json({ error: "Could not load healing data." }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  if (!env.HEALING_DB) return json({ error: "Database is not configured." }, 503);
  const submittedBy = request.headers.get("Cf-Access-Authenticated-User-Email")?.trim().toLowerCase();
  if (!submittedBy) return json({ error: "Sign in through Cloudflare Access." }, 401);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON." }, 400); }
  const healer = clean(body.healer, 80), month = String(body.month ?? ""), year = String(body.year ?? "");
  const rows = body.rows;
  if (!healer || !/^\d{2}$/.test(month) || Number(month) < 1 || Number(month) > 12 || !/^\d{4}$/.test(year) || !Array.isArray(rows) || rows.length === 0 || rows.length > 5000) return json({ error: "Invalid report details or empty report." }, 400);
  const valid = rows.map((row) => ({ date: String(row.date ?? ""), name: clean(row.name, 120), count: Number(row.count), rate: Number(row.rate) }));
  if (valid.some((row) => !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || row.date.slice(0, 4) !== year || row.date.slice(5, 7) !== month || !row.name || !Number.isInteger(row.count) || row.count < 1 || row.count > 10 || !Number.isInteger(row.rate) || row.rate <= 0 || row.rate > 100000)) return json({ error: "One or more report rows are invalid." }, 400);
  const now = new Date();
  const timestamp = `${String(now.getUTCDate()).padStart(2, "0")}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${now.getUTCFullYear()} ${String(now.getUTCHours()).padStart(2, "0")}:${String(now.getUTCMinutes()).padStart(2, "0")}:${String(now.getUTCSeconds()).padStart(2, "0")}`;
  try {
    const start = `${year}-${month}-01`;
    const statements = [env.HEALING_DB.prepare("DELETE FROM healing_entries WHERE healer_name = ? COLLATE NOCASE AND healing_date >= ? AND healing_date < date(?, '+1 month')").bind(healer, start, start)];
    for (const row of valid) statements.push(env.HEALING_DB.prepare("INSERT INTO healing_entries (submitted_at, submitted_by, healer_name, healing_date, patient_name, healing_count, rate_per_healing) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(timestamp, submittedBy, healer, row.date, row.name, row.count, row.rate));
    await env.HEALING_DB.batch(statements);
    return json({ ok: true, count: valid.length });
  } catch {
    return json({ error: "Could not replace the database report." }, 500);
  }
}

function clean(value, max) { return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : ""; }
