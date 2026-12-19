# WPHF Batch Scheduler (userscript)

Adds a small **Batch Scheduler** form to the bottom-right of
https://organisers.worldpranichealing.com/ and, when you press **Start**, does:

1. Logs in (if on the login page) using the browser's saved login, or the optional login in the form.
2. Create Batch → Schedule batch as a Instructor.
3. Fills From date, To date (From + 1 unless you change it), Course, India / Assam / Guwahati, Town = Guwahati → Submit.
4. Edit Batch Details → Contact Details: types the venue (default **Advika Tower**), picks the first Google suggestion, waits 1 s, Update.
5. Registration: Offline Registration End = To date 11:59 PM, Online Registration End = (To − 1) 11:59 PM → Update.
6. Control: turns every switch on.

Progress is shown in the log box. **Stop** halts it at any time.

## Install (Microsoft Edge or Chrome, one time)

1. Install the **Tampermonkey** extension (Edge Add-ons or Chrome Web Store).
2. Edge/Chrome: open `edge://extensions` (or `chrome://extensions`), turn on **Developer mode**,
   then open Tampermonkey's **Details** and turn on **Allow user scripts** if that switch is shown.
3. Open the raw file `wph-batch-scheduler.user.js` from this repository (GitHub → file → **Raw**);
   Tampermonkey offers to install it → **Install**.
   (Or: Tampermonkey → Create a new script → paste the whole file → Save.)
4. Open the Organiser Portal. The form appears bottom-right; click its title bar to minimise.

## Notes

- Browsers hide a saved password from scripts until you click on the page. If login does not go
  through, click once into the password box, or fill **Login (optional)** in the form
  (kept inside Tampermonkey on this computer only).
- If a step fails, the log says which one; finish it by hand, or fix the form and press Start again.
