// Email addresses with admin rights. Checked on the server against the verified Cloudflare Access
// sign-in, so this list is never sent to the browser. Write addresses in lower case.
// Every admin must also be allowed to sign in by the Cloudflare Access policy.
const ADMIN_EMAILS = ["shashwat.kothari1@gmail.com"];

export function isAdmin(email) {
  return ADMIN_EMAILS.includes(String(email ?? "").trim().toLowerCase());
}
