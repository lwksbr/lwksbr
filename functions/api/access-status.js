import { canUseStudents, isAdmin } from "../_admin.js";

export async function onRequestGet({ data }) {
  const email = data.userEmail || ""; // set by _middleware.js after checking the sign-in token
  return new Response(JSON.stringify({ authenticated: Boolean(email), email, isAdmin: isAdmin(email), canUseStudents: canUseStudents(email) }), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
