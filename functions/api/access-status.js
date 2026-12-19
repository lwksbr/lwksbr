export async function onRequestGet({ request }) {
  const authenticated = Boolean(request.headers.get("Cf-Access-Authenticated-User-Email")?.trim());
  return new Response(JSON.stringify({ authenticated }), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
