import { isLockedMonth } from "./healing-report.js";

const HEALERS = new Set(["Namita Kothari", "Mamta Harlalka", "Smarita Sen", "Pinky Jain", "Ashalata Besi"]);
const RATES = new Set([0, 800, 1000]);

export async function onRequestPost({ request, env, data }) {
  if (!env.HEALING_DB) return json({ error: "Database is not configured." }, 503);
  const submittedBy = data.userEmail;
  if (!submittedBy) return json({ error: "Sign in through the authorized Cloudflare Access account." }, 401);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON." }, 400); }

  const healer = toProperCase(clean(body.healer, 80));
  const patient = toProperCase(clean(body.patient, 120));
  const date = String(body.healingDate ?? "");
  const count = Number(body.count);
  const rate = Number(body.rate);
  const allowDuplicate = body.allowDuplicate === true;
  if (!(HEALERS.has(healer) || (healer.length >= 2 && healer.length <= 80 && body.healerOther === true))) {
    return json({ error: "Select a healer or enter an Other name." }, 400);
  }
  if (!patient || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(count) || count < 1 || count > 10 ||
      !(RATES.has(rate) || (rate > 0 && rate <= 100000 && body.customRate === true))) {
    return json({ error: "Check the patient, date, healing count, and rate." }, 400);
  }
  if (isLockedMonth(date.slice(0, 4), date.slice(5, 7))) {
    return json({ error: "This month is locked. Entries can only be added for the current and previous month." }, 403);
  }
  try {
    const duplicate = await env.HEALING_DB.prepare(
      "SELECT id, submitted_at FROM healing_entries WHERE healer_name = ? COLLATE NOCASE AND healing_date = ? AND patient_name = ? COLLATE NOCASE AND healing_count = ? AND rate_per_healing = ? ORDER BY id DESC LIMIT 1"
    ).bind(healer, date, patient, count, rate).first();
    if (duplicate && !allowDuplicate) {
      return json({ duplicate: true, existingId: duplicate.id, timestamp: duplicate.submitted_at }, 409);
    }
    const now = new Date();
    const timestamp = `${String(now.getUTCDate()).padStart(2, "0")}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${now.getUTCFullYear()} ${String(now.getUTCHours()).padStart(2, "0")}:${String(now.getUTCMinutes()).padStart(2, "0")}:${String(now.getUTCSeconds()).padStart(2, "0")}`;
    const result = await env.HEALING_DB.prepare(
      "INSERT INTO healing_entries (submitted_at, submitted_by, healer_name, healing_date, patient_name, healing_count, rate_per_healing) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).bind(timestamp, submittedBy, healer, date, patient, count, rate).run();
    return json({ ok: true, id: result.meta.last_row_id, timestamp });
  } catch (error) {
    console.error("Could not save healing entry.", error);
    return json({ error: "Could not save the entry." }, 500);
  }
}

function clean(value, max) { return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : ""; }
function toProperCase(value) {
  return value.toLocaleLowerCase("en-US").replace(/(^|[\s'-])\p{L}/gu, (part) => part.toLocaleUpperCase("en-US"));
}
function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
