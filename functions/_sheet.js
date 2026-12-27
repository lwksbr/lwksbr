// Sends a request to the centre's Google Sheet script (automation/salary-sheet-sync.txt).
// The sheet's address and key stay on the server. They are two Pages variables:
// ATTENDANCE_SHEET_URL (the Apps Script web app URL) and ATTENDANCE_SHEET_KEY (its access key).
// The key opens everything in the sheet, so each caller decides who may ask and what is sent back.

// The oldest script version this website works with. Keep it the same as VERSION in automation/salary-sheet-sync.txt.
const SCRIPT_VERSION = 1;
const OUTDATED = { error: "The script in the Google Sheet is not the latest version. The admin has to update it.", code: "outdated", status: 502 };

/** Returns { result } from the script, or { error, code, status } to show to the visitor. */
export async function askSheet(env, message) {
  const url = String(env.ATTENDANCE_SHEET_URL ?? "").trim(), key = String(env.ATTENDANCE_SHEET_KEY ?? "").trim();
  if (!/^https:\/\/script\.google\.com\/[\w\-./]+\/exec$/.test(url) || !key) {
    return { error: "The Google Sheet is not linked to the website yet. The admin has to add ATTENDANCE_SHEET_URL and ATTENDANCE_SHEET_KEY in Cloudflare.", status: 503 };
  }
  let result;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ ...message, key }),
      signal: AbortSignal.timeout(25000),
    });
    result = await response.json();
  } catch (error) {
    console.error("The Google Sheet could not be reached.", error);
    return { error: "The Google Sheet could not be reached.", status: 502 };
  }
  // A conflict is an answer, not a failure: the sheet changed after the page last read it.
  if (!result.ok && !result.conflict) {
    console.error("The Google Sheet refused a request.", result.error);
    if (result.error === "Unknown request.") return OUTDATED;
    return { error: result.error || "The Google Sheet refused the request.", status: 502 };
  }
  // Both pages read before they save, so the version is checked on reading. After a save it would be too
  // late: the change is already in the sheet. Scripts from before version 1 send no version.
  if (["read", "attendance"].includes(message.action) && !(result.version >= SCRIPT_VERSION)) {
    console.error(`The Google Sheet script is version ${result.version ?? "none"}, but version ${SCRIPT_VERSION} is needed.`);
    return OUTDATED;
  }
  return { result };
}

/** Another website cannot send this content type with the visitor's sign-in. */
export function isJsonRequest(request) {
  return /^application\/json\b/i.test(request.headers.get("content-type") ?? "");
}

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
