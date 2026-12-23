// Opening /api/sign-in?return=/page.html makes Cloudflare Access ask for a sign-in, because it
// protects /api/*. Once signed in, the visitor is sent back to that page on this site.
export async function onRequestGet({ request }) {
  return new Response(null, {
    status: 302,
    headers: { location: returnPath(request.url), "cache-control": "no-store" },
  });
}

/** Only pages on this site are accepted, so the link cannot send anyone to another website. */
export function returnPath(requestUrl) {
  const here = new URL(requestUrl);
  try {
    const target = new URL(here.searchParams.get("return") || "/", here.origin);
    if (target.origin === here.origin && !target.pathname.startsWith("//") && !target.pathname.startsWith("/api/")) return target.href;
  } catch { /* not a usable address */ }
  return `${here.origin}/`;
}
