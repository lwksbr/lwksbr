const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});

export async function onRequestGet({ request, env, data }) {
  if (!env.HEALING_DB) return json({ error: "Database is not configured." }, 503);
  if (!data.userEmail) return json({ error: "Sign in through Cloudflare Access." }, 401);
  const url = new URL(request.url);
  const healer = clean(url.searchParams.get("healer"), 80);
  const month = url.searchParams.get("month") || "";
  const year = url.searchParams.get("year") || "";
  try {
    await ensureBackups(env.HEALING_DB);
    if (url.searchParams.get("backups") === "1") {
      if (!healer || !/^\d{2}$/.test(month) || !/^\d{4}$/.test(year)) return json({ error: "Select a healer, month, and year." }, 400);
      const { results } = await env.HEALING_DB.prepare("SELECT id, saved_at, row_count FROM healing_report_backups WHERE healer_name = ? COLLATE NOCASE AND report_month = ? AND report_year = ? ORDER BY id DESC LIMIT 20").bind(healer, month, year).all();
      return json({ backups: results });
    }
    if (!healer && !month && !year) {
      const { results } = await env.HEALING_DB.prepare("SELECT DISTINCT healer_name FROM healing_entries ORDER BY healer_name COLLATE NOCASE").all();
      return json({ healers: results.map((row) => row.healer_name) });
    }
    if (!healer || !/^\d{2}$/.test(month) || Number(month) < 1 || Number(month) > 12 || !/^\d{4}$/.test(year)) return json({ error: "Select a healer, month, and year." }, 400);
    const start = `${year}-${month}-01`;
    const { results } = await env.HEALING_DB.prepare(
      "SELECT id, healing_date AS date, patient_name AS name, healing_count AS count, rate_per_healing AS rate FROM healing_entries WHERE healer_name = ? COLLATE NOCASE AND healing_date >= ? AND healing_date < date(?, '+1 month') ORDER BY healing_date, patient_name COLLATE NOCASE, id"
    ).bind(healer, start, start).all();
    return json({ rows: results });
  } catch {
    return json({ error: "Could not load healing data." }, 500);
  }
}

export async function onRequestPost({ request, env, data }) {
  if (!env.HEALING_DB) return json({ error: "Database is not configured." }, 503);
  const submittedBy = data.userEmail;
  if (!submittedBy) return json({ error: "Sign in through Cloudflare Access." }, 401);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON." }, 400); }
  if (body.action === "unlock") return validAdminPassword(body.adminPassword) ? json({ ok: true }) : json({ error: "That admin password is not correct." }, 403);
  await ensureBackups(env.HEALING_DB);
  if (body.action === "restore") return restoreBackup(env.HEALING_DB, body, submittedBy);
  const healer = clean(body.healer, 80), month = String(body.month ?? ""), year = String(body.year ?? "");
  const rows = body.rows;
  if (!healer || !/^\d{2}$/.test(month) || Number(month) < 1 || Number(month) > 12 || !/^\d{4}$/.test(year) || !Array.isArray(rows) || rows.length === 0 || rows.length > 5000) return json({ error: "Invalid report details or empty report." }, 400);
  if (isLockedMonth(year, month) && !validAdminPassword(body.adminPassword)) return json({ error: "This report month is locked. Enter the admin password to replace its records." }, 403);
  const valid = rows.map((row) => ({ id: Number(row.id), date: String(row.date ?? ""), name: clean(row.name, 120), count: Number(row.count), rate: Number(row.rate) }));
  if (valid.some((row) => !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || row.date.slice(0, 4) !== year || row.date.slice(5, 7) !== month || !row.name || !Number.isInteger(row.count) || row.count < 1 || row.count > 10 || !Number.isInteger(row.rate) || row.rate < 0 || row.rate > 100000)) return json({ error: "One or more report rows are invalid." }, 400);
  const now = new Date();
  const timestamp = `${String(now.getUTCDate()).padStart(2, "0")}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${now.getUTCFullYear()} ${String(now.getUTCHours()).padStart(2, "0")}:${String(now.getUTCMinutes()).padStart(2, "0")}:${String(now.getUTCSeconds()).padStart(2, "0")}`;
  try {
    const start = `${year}-${month}-01`;
    const { results: oldRows } = await env.HEALING_DB.prepare("SELECT id, submitted_at, submitted_by, healer_name, healing_date, patient_name, healing_count, rate_per_healing FROM healing_entries WHERE healer_name = ? COLLATE NOCASE AND healing_date >= ? AND healing_date < date(?, '+1 month') ORDER BY healing_date, id").bind(healer, start, start).all();
    if (rows.length < oldRows.length && body.confirmFewerRows !== true) return json({ error: `This report has ${rows.length} row(s), but the database currently has ${oldRows.length}. Confirm the replacement after checking the report.`, requiresConfirmation: true, existingCount: oldRows.length, replacementCount: rows.length }, 409);
    const statements = [];
    const backupCreated = oldRows.length > 0 && !sameReport(oldRows, valid) &&
      !(await hasExistingVersion(env.HEALING_DB, healer, month, year, oldRows));
    if (backupCreated) {
      const savedAt = backupLabel();
      statements.push(env.HEALING_DB.prepare("INSERT INTO healing_report_backups (healer_name, report_month, report_year, saved_at, saved_by, row_count, records_json) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(healer, month, year, savedAt, submittedBy, oldRows.length, JSON.stringify(oldRows)));
    }
    // Write only what changed, so every kept row still shows who entered it and when.
    const { added, changed, removed } = compareReport(oldRows, valid);
    for (const id of removed) statements.push(env.HEALING_DB.prepare("DELETE FROM healing_entries WHERE id = ?").bind(id));
    for (const row of changed) statements.push(env.HEALING_DB.prepare("UPDATE healing_entries SET healing_date = ?, patient_name = ?, healing_count = ?, rate_per_healing = ? WHERE id = ?").bind(row.date, row.name, row.count, row.rate, row.id));
    for (const row of added) statements.push(env.HEALING_DB.prepare("INSERT INTO healing_entries (submitted_at, submitted_by, healer_name, healing_date, patient_name, healing_count, rate_per_healing) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(timestamp, submittedBy, healer, row.date, row.name, row.count, row.rate));
    if (statements.length) await env.HEALING_DB.batch(statements);
    return json({ ok: true, count: valid.length, backupCreated });
  } catch {
    return json({ error: "Could not replace the database report." }, 500);
  }
}

async function restoreBackup(db, body, submittedBy) {
  const backupId = Number(body.backupId);
  if (!Number.isSafeInteger(backupId) || backupId < 1) return json({ error: "Select a valid saved report." }, 400);
  try {
    const backup = await db.prepare("SELECT * FROM healing_report_backups WHERE id = ?").bind(backupId).first();
    if (!backup) return json({ error: "Saved report was not found." }, 404);
    if (isLockedMonth(backup.report_year, backup.report_month) && !validAdminPassword(body.adminPassword)) return json({ error: "This report month is locked. Enter the admin password to restore it." }, 403);
    const records = JSON.parse(backup.records_json);
    const start = `${backup.report_year}-${backup.report_month}-01`;
    const { results: currentRows } = await db.prepare("SELECT submitted_at, submitted_by, healer_name, healing_date, patient_name, healing_count, rate_per_healing FROM healing_entries WHERE healer_name = ? COLLATE NOCASE AND healing_date >= ? AND healing_date < date(?, '+1 month') ORDER BY healing_date, id").bind(backup.healer_name, start, start).all();
    const now = new Date().toISOString();
    const statements = [];
    if (currentRows.length > 0 && !sameReport(currentRows, records) &&
        !(await hasExistingVersion(db, backup.healer_name, backup.report_month, backup.report_year, currentRows))) {
      statements.push(db.prepare("INSERT INTO healing_report_backups (healer_name, report_month, report_year, saved_at, saved_by, row_count, records_json) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(backup.healer_name, backup.report_month, backup.report_year, backupLabel(), submittedBy, currentRows.length, JSON.stringify(currentRows)));
    }
    statements.push(db.prepare("DELETE FROM healing_entries WHERE healer_name = ? COLLATE NOCASE AND healing_date >= ? AND healing_date < date(?, '+1 month')").bind(backup.healer_name, start, start));
    for (const row of records) statements.push(db.prepare("INSERT INTO healing_entries (submitted_at, submitted_by, healer_name, healing_date, patient_name, healing_count, rate_per_healing) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(row.submitted_at || now, row.submitted_by || submittedBy, row.healer_name || backup.healer_name, row.healing_date, row.patient_name, row.healing_count, row.rate_per_healing));
    await db.batch(statements);
    return json({ ok: true, count: records.length });
  } catch {
    return json({ error: "Could not restore the saved report." }, 500);
  }
}

export function isLockedMonth(year, month) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).formatToParts(new Date());
  const currentYear = Number(parts.find((part) => part.type === "year").value);
  const currentMonth = Number(parts.find((part) => part.type === "month").value);
  return Number(year) * 12 + Number(month) - 1 < currentYear * 12 + currentMonth - 2;
}

function validAdminPassword(value) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type).value;
  return typeof value === "string" && value === `${get("day")}${get("month")}${get("year")}`;
}

// Pair the report's rows with the stored ones: by record id first, then by identical content
// (a row added on screen and already saved once has no id there).
function compareReport(oldRows, rows) {
  const unused = new Map(oldRows.map((row) => [row.id, row]));
  const added = [], changed = [], unmatched = [];
  for (const row of rows) {
    const old = unused.get(row.id);
    if (!old) { unmatched.push(row); continue; }
    unused.delete(row.id);
    if (!sameReport([old], [row])) changed.push(row);
  }
  for (const row of unmatched) {
    const old = [...unused.values()].find((candidate) => sameReport([candidate], [row]));
    if (old) unused.delete(old.id);
    else added.push(row);
  }
  return { added, changed, removed: [...unused.keys()] };
}

function sameReport(left, right) {
  const fields = (row) => [String(row.healing_date ?? row.date ?? ""), String(row.patient_name ?? row.name ?? ""), Number(row.healing_count ?? row.count), Number(row.rate_per_healing ?? row.rate)];
  const a = left.map(fields).sort(compareRows);
  const b = right.map(fields).sort(compareRows);
  return a.length === b.length && a.every((row, i) => row.every((value, j) => value === b[i][j]));
}

async function hasExistingVersion(db, healer, month, year, rows) {
  const { results } = await db.prepare(
    "SELECT records_json FROM healing_report_backups WHERE healer_name = ? COLLATE NOCASE AND report_month = ? AND report_year = ?"
  ).bind(healer, month, year).all();
  return results.some((version) => {
    try { return sameReport(rows, JSON.parse(version.records_json)); }
    catch { return false; }
  });
}

function compareRows(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return 0;
}

function backupLabel() {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type).value;
  return `${get("day")}-${get("month")}-${get("year")} T-${get("hour")}:${get("minute")}:${get("second")}`;
}

async function ensureBackups(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS healing_report_backups (id INTEGER PRIMARY KEY AUTOINCREMENT, healer_name TEXT NOT NULL, report_month TEXT NOT NULL, report_year TEXT NOT NULL, saved_at TEXT NOT NULL, saved_by TEXT NOT NULL, row_count INTEGER NOT NULL, records_json TEXT NOT NULL)").run();
}

function clean(value, max) { return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : ""; }
