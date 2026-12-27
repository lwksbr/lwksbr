// Attendance names for everyone who is signed in; _middleware.js has already checked the sign-in.
// The Google Sheet's address and key stay on the server. They are two Pages variables:
// ATTENDANCE_SHEET_URL (the Apps Script web app URL) and ATTENDANCE_SHEET_KEY (its access key).
// Only the attendance names can be reached from here, never the salaries.
const MAX_NAMES = 200;

export async function onRequestGet({ env, data }) {
  if (!data.userEmail) return json({ error: "Sign in through Cloudflare Access." }, 401);
  return askSheet(env, { action: "attendance" });
}

export async function onRequestPost({ request, env, data }) {
  if (!data.userEmail) return json({ error: "Sign in through Cloudflare Access." }, 401);
  // Another website cannot send this content type with the visitor's sign-in.
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) return json({ error: "Invalid request." }, 415);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON." }, 400); }
  const { group, month, add, remove, complete, print = {} } = body ?? {};
  if (!["staff", "healers"].includes(group) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !isNameList(add) || !isNameList(remove) || !isPrintList(print)) {
    return json({ error: "Check the month and the names." }, 400);
  }
  return askSheet(env, { action: "saveAttendance", group, month, add, remove, complete: complete === true, print });
}

function isNameList(list) {
  return Array.isArray(list) && list.length <= MAX_NAMES &&
    list.every((name) => typeof name === "string" && name.trim() && name.length <= 40);
}

/** { full name: printed name }, where "" means that the full name is printed. */
function isPrintList(print) {
  return print !== null && typeof print === "object" && !Array.isArray(print) &&
    (!Object.keys(print).length || isNameList(Object.keys(print))) &&
    Object.values(print).every((name) => typeof name === "string" && name.length <= 22);
}

async function askSheet(env, message) {
  const url = String(env.ATTENDANCE_SHEET_URL ?? "").trim(), key = String(env.ATTENDANCE_SHEET_KEY ?? "").trim();
  if (!/^https:\/\/script\.google\.com\/[\w\-./]+\/exec$/.test(url) || !key) {
    return json({ error: "The names list is not linked to the website yet. The admin has to add ATTENDANCE_SHEET_URL and ATTENDANCE_SHEET_KEY in Cloudflare." }, 503);
  }
  let result;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ key, ...message }),
      signal: AbortSignal.timeout(25000),
    });
    result = await response.json();
  } catch (error) {
    console.error("The attendance sheet could not be reached.", error);
    return json({ error: "The Google Sheet could not be reached." }, 502);
  }
  if (!result.ok) {
    console.error("The attendance sheet refused a request.", result.error);
    return json({ error: result.error === "Unknown request." ? "The script in the Google Sheet is an older version. The admin has to update it." : result.error || "The Google Sheet refused the request." }, 502);
  }
  return json({ staff: result.staff, healers: result.healers, print: result.print, lastMonth: result.lastMonth, latestMonth: result.latestMonth });
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
