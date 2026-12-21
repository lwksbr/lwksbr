// Runs before every /api/* function. The sign-in is proved by the token Cloudflare Access signs
// for each request, never by the plain email header, which anyone can send.
// Needs two Pages variables: TEAM_DOMAIN (https://<team>.cloudflareaccess.com) and
// POLICY_AUD (the Access application's AUD tag; separate several with commas).
export async function onRequest(context) {
  const { request, env, data, next } = context;
  data.userEmail = "";
  const issuer = teamUrl(env.TEAM_DOMAIN);
  const audiences = String(env.POLICY_AUD ?? "").split(",").map((tag) => tag.trim().replace(/^["']+|["']+$/g, "").trim()).filter(Boolean);
  const problems = [];
  if (!issuer) problems.push(env.TEAM_DOMAIN ? `TEAM_DOMAIN "${String(env.TEAM_DOMAIN).slice(0, 80)}" is not a team address like https://YOUR-TEAM.cloudflareaccess.com` : "TEAM_DOMAIN is missing");
  if (!audiences.length) problems.push("POLICY_AUD is missing");
  if (problems.length) return refuse(`Sign-in checking is not set up: ${problems.join("; ")}. Fix it in the Cloudflare Pages settings (Production), then deploy again.`, 503);
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return refuse("Sign in through Cloudflare Access.", 401);
  try {
    data.userEmail = await verifyToken(token, (kid) => findKey(issuer, kid), issuer, audiences);
  } catch (error) {
    console.error("Rejected a sign-in token.", error);
    return refuse(`Your sign-in could not be verified: ${error.message}`, 401);
  }
  return next();
}

/** Returns the signed-in email, or throws when anything about the token is wrong. */
export async function verifyToken(token, getKey, issuer, audiences, now = Date.now() / 1000) {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed token.");
  let header, claims;
  try { header = decodeJson(parts[0]); claims = decodeJson(parts[1]); } catch { throw new Error("Malformed token."); }
  if (header.alg !== "RS256") throw new Error("Unexpected signing method.");
  // Team and application are compared first, so a wrong setting is reported clearly. Every check still has to pass.
  const shown = (value) => String(value).slice(0, 100);
  if (claims.iss !== issuer) throw new Error(`the sign-in comes from ${shown(claims.iss)}, but TEAM_DOMAIN is ${issuer}. Set TEAM_DOMAIN to ${shown(claims.iss)}, then deploy again.`);
  const tokenAudiences = [].concat(claims.aud ?? []).map(String);
  if (!tokenAudiences.some((tag) => audiences.includes(tag))) throw new Error(`the sign-in is for the Access application with AUD tag ${shown(tokenAudiences.join(", "))}, which is not in POLICY_AUD. Copy the AUD tag of the Access application that covers /api/*, then deploy again.`);
  const jwk = await getKey(header.kid);
  if (!jwk) throw new Error("its signing key is not one of your team's keys. Sign in again.");
  const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e }, algorithm, false, ["verify"]);
  const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  if (!(await crypto.subtle.verify(algorithm, key, decodeBytes(parts[2]), signed))) throw new Error("the signature does not match.");
  if (!(claims.exp > now)) throw new Error("the sign-in has expired. Sign in again.");
  if (claims.nbf !== undefined && !(claims.nbf <= now + 60)) throw new Error("the sign-in is not valid yet.");
  const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
  if (!email) throw new Error("the sign-in has no email address.");
  return email;
}

// Cloudflare changes its signing keys every few weeks, so they are fetched, not stored in the code.
let keyCache = { issuer: "", keys: [], fetched: 0 };
async function findKey(issuer, kid) {
  const age = Date.now() - keyCache.fetched;
  const known = keyCache.issuer === issuer ? keyCache.keys.find((key) => key.kid === kid) : undefined;
  if (known && age < 60 * 60 * 1000) return known;
  if (keyCache.issuer === issuer && !known && age < 30 * 1000) return undefined; // made-up key ids must not cause endless fetches
  const response = await fetch(`${issuer}/cdn-cgi/access/certs`);
  if (!response.ok) throw new Error(`could not load the signing keys from ${issuer} (status ${response.status}). Check TEAM_DOMAIN.`);
  keyCache = { issuer, keys: (await response.json()).keys ?? [], fetched: Date.now() };
  return keyCache.keys.find((key) => key.kid === kid);
}

function teamUrl(value) {
  let host = String(value ?? "").trim().replace(/^https:\/\//i, "").replace(/\/+$/, "").toLowerCase();
  if (/^[a-z0-9-]+$/.test(host)) host += ".cloudflareaccess.com"; // just the team name
  return /^[a-z0-9-]+\.cloudflareaccess\.com$/.test(host) ? `https://${host}` : "";
}
function decodeBytes(text) {
  return Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
}
function decodeJson(text) { return JSON.parse(new TextDecoder().decode(decodeBytes(text))); }
function refuse(error, status) {
  return new Response(JSON.stringify({ authenticated: false, error }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
