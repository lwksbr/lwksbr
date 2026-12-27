// Employee names and basic salaries for the salary slip page. Admins only: _middleware.js has already
// checked the sign-in, and functions/_admin.js lists the admins. See functions/_sheet.js for the sheet's settings.
import { isAdmin } from "../_admin.js";
import { askSheet, isJsonRequest, json } from "../_sheet.js";

const MAX_EMPLOYEES = 500;

export async function onRequestGet({ env, data }) {
  if (!isAdmin(data.userEmail)) return json({ error: "Only the admin can see the salaries." }, 403);
  return answer(env, { action: "read" });
}

export async function onRequestPost({ request, env, data }) {
  if (!isAdmin(data.userEmail)) return json({ error: "Only the admin can change the salaries." }, 403);
  if (!isJsonRequest(request)) return json({ error: "Invalid request." }, 415);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON." }, 400); }
  const { employees, expected } = body ?? {};
  if (!isEmployeeList(employees) || !isEmployeeList(expected)) return json({ error: "The employee list is not valid." }, 400);
  // The script checks each name and salary, and changes nothing if the sheet no longer matches "expected".
  return answer(env, { action: "save", employees, expected });
}

function isEmployeeList(list) {
  return Array.isArray(list) && list.length <= MAX_EMPLOYEES &&
    list.every((item) => item && typeof item.name === "string" && (item.salary === "" || typeof item.salary === "number"));
}

async function answer(env, message) {
  const { result, error, code, status } = await askSheet(env, message);
  if (error) return json({ error, code }, status);
  return json({ employees: result.employees, conflict: result.conflict === true });
}
