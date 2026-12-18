export async function onRequestGet({ request, env }) {
  if (!env.HEALING_DB) return json({ error: "Database is not configured." }, 503);
  if (!request.headers.get("Cf-Access-Authenticated-User-Email")) return json({ error: "Sign in through Cloudflare Access." }, 401);
  try {
    const { results } = await env.HEALING_DB.prepare(
      "SELECT DISTINCT healer_name FROM healing_entries ORDER BY healer_name COLLATE NOCASE"
    ).all();
    return json({ healers: results.map((row) => row.healer_name) });
  } catch {
    return json({ error: "Could not load healers." }, 500);
  }
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
