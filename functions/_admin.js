// Email addresses with admin rights. Checked on the server against the verified Cloudflare Access
// sign-in, so this list is never sent to the browser. Write addresses in lower case.
// Every admin must also be allowed to sign in by the Cloudflare Access policy.
const ADMIN_EMAILS = ["shashwat.kothari1@gmail.com"];

export function isAdmin(email) {
  return ADMIN_EMAILS.includes(String(email ?? "").trim().toLowerCase());
}

// The only email addresses that can see or change student records. Admins are not added
// automatically. To let someone in later, add their address here, in lower case, and deploy.
const STUDENT_EMAILS = ["shashwat.kothari1@gmail.com"];

export function canUseStudents(email) {
  return STUDENT_EMAILS.includes(String(email ?? "").trim().toLowerCase());
}
