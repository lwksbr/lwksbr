export async function onRequestGet({ data }) {
  const authenticated = Boolean(data.userEmail); // set by _middleware.js after checking the sign-in token
  return new Response(JSON.stringify({ authenticated }), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
