// Attendance names for everyone who is signed in; _middleware.js has already checked the sign-in.
// Only the attendance names can be reached from here, never the salaries (functions/api/salary.js is for those).
// See functions/_sheet.js for the Google Sheet's settings.
import { askSheet, isJsonRequest, json } from "../_sheet.js";

const MAX_NAMES = 200;

export async function onRequestGet({ env, data }) {
  if (!data.userEmail) return json({ error: "Sign in through Cloudflare Access." }, 401);
  return answer(env, { action: "attendance" });
}

export async function onRequestPost({ request, env, data }) {
  if (!data.userEmail) return json({ error: "Sign in through Cloudflare Access." }, 401);
  if (!isJsonRequest(request)) return json({ error: "Invalid request." }, 415);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON." }, 400); }
  const { group, month, add, remove, complete, print = {} } = body ?? {};
  if (!["staff", "healers"].includes(group) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !isNameList(add) || !isNameList(remove) || !isPrintList(print)) {
    return json({ error: "Check the month and the names." }, 400);
  }
  return answer(env, { action: "saveAttendance", group, month, add, remove, complete: complete === true, print });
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

async function answer(env, message) {
  const { result, error, code, status } = await askSheet(env, message);
  if (error) return json({ error, code }, status);
  return json({ staff: result.staff, healers: result.healers, print: result.print, lastMonth: result.lastMonth, latestMonth: result.latestMonth });
}
