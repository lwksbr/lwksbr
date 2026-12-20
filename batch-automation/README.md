# WPHF Batch Scheduler (userscript)

Adds a small **Batch Scheduler** form to the bottom-right of
https://organisers.worldpranichealing.com/ and, when you press **Start**, does:

1. Logs in (if on the login page) using the browser's saved login, or the optional login in the form.
2. Create Batch → Schedule batch as a Instructor.
3. Fills From date, To date (From + 1 unless you change it), Course, India / Assam / Guwahati, Town = Guwahati → Submit.
   - Course is a dropdown with two choices: **Basic Pranic Healing** or **Advanced Pranic Healing**.
   - From date must be after today in India time (IST): today or a past date is refused before anything
     runs. The form starts on tomorrow's date.
4. Edit Batch Details → Contact Details: scrolls to Search Venue, waits a random 2–3 s, types the venue
   (default **Advika Tower**) slowly, picks the first suggestion, waits 1 s, Update.
5. Registration: Offline Registration End = To date 11:59 PM, Online Registration End = From date 09:00 AM → Update.
   (Dates go through the portal's calendar/clock picker and are confirmed with its OK button.)
6. Fees (Accounting): with the pen (edit) button and **Update Slab**, edits row 2 of Fresher and of
   Reviewer first (Start = To date 12:00 AM, End = To date 11:59 PM), then row 1 of each
   (End = To date − 1, 11:59 PM; Start unchanged). Fees Amount and Minimum Registration Amount come
   from the form: **Class fee** (default 7500) for Fresher row 1, **Late reg. fee** (default 8500) for
   Fresher row 2, **Reviewer fee** (default 2000) for both Reviewer rows.
7. Control: turns every switch on.
8. Scrolls up, clicks the copy icon next to **Public Link**, takes the code after the last “/” of the
   copied link, and opens WhatsApp in a new tab with
   `https://api.whatsapp.com/send?phone=917578039696&text=Hello…https://mcks.ph/<code>`.

Progress is shown in the log box. **Stop** halts it at any time.

**Keep the portal tab in front until it says All done.** The job ends if you switch to another tab, minimise
the window or close the portal; it does not continue by itself later. Press **Start** to begin again (on the
batch's own page it carries on with that batch). Login is tried once: if it fails, the job stops.
If a fee row is missing, the job stops with ❌ instead of finishing.

## Batch Scheduler web page (optional)

`batch-scheduler.html` (linked from Centre Related Work) is the same form as a full page, in the style
of the Healing Entry page. Fill it and press **Open portal & schedule**: the Organiser Portal opens in a
new tab with the details in its address, the script shows a summary, and after you press **OK** it runs
all the steps above. The page only works in a browser that has this script (v1.5.0 or newer) installed.
It remembers your fees, venue and place for next time; **Reset to defaults** clears them.
When the page opens it checks that the script is installed; if not, it stays on the page, shows a
button to the manual steps (`batch-help.html#manual`) and collapses the form (click **Batch form** to open it).
After you press **Open portal & schedule**, the page asks whether the script ran okay. After **Yes**, that browser
does not show the setup message or the question again.

`batch-help.html` explains the setup, how the form works, and the full manual steps (with example dates,
times and default values) for when the script cannot be used.

## Install (Microsoft Edge, one time)

Installing Tampermonkey alone does nothing; the form only appears after the script is added to it.
This repository is private, so there is no one-click install link: copy and paste the script once.

### Step 1: Install Tampermonkey
Go to **https://www.tampermonkey.net/** and click the download / install button for your browser
(Microsoft Edge or Chrome). It takes you to Edge Add-ons or the Chrome Web Store: click **Get** / **Add to Chrome**.

### Step 2: Copy the script
1. Open github.com and go to the **lwksbr** repository.
2. Make sure the branch drop-down (top left) says **main**.
3. Open the folder **batch-automation**, then the file **wph-batch-scheduler.user.js**
   (direct link: https://github.com/lwksbr/lwksbr/blob/main/batch-automation/wph-batch-scheduler.user.js).
4. Click the **Copy raw file** button (two overlapping squares, top right of the file).

### Step 3: Paste it into Tampermonkey
1. In Edge, click the puzzle-piece icon in the toolbar, then **Tampermonkey**, then **Create a new script…**
2. A code editor opens with some sample text. Select all of it (**Ctrl+A**) and delete it.
3. Paste (**Ctrl+V**) and save (**Ctrl+S**).

### Step 4: Allow user scripts (Edge needs this once)
1. Type `edge://extensions` in the address bar and press Enter.
2. Turn on **Developer mode** (switch on the left side).
3. Click **Details** under Tampermonkey. If you see **Allow user scripts**, turn it on.

### Step 5: See the form
Open or refresh https://organisers.worldpranichealing.com/. A purple box titled
**⚡ Batch Scheduler** appears in the **bottom-right corner**. That is the form.
Pick the From date, check the course, and press **▶ Start**. Click the box's title bar to minimise it.

### If the form does not show
- Click the Tampermonkey icon while on the portal. It should list
  **WPHF Batch Scheduler (Instructor)** with its switch on.
- If the script is not listed, the paste or save in Step 3 did not take: repeat it.
- If it is listed but the box still does not appear, recheck Step 4 and refresh the portal.

### Updating the script later
Open Tampermonkey's **Dashboard**, click the script's name, select all (**Ctrl+A**), paste the new
version from GitHub (**Ctrl+V**), save (**Ctrl+S**), then refresh the portal.
The panel title shows the running version (for example **v1.1.2**). If it still shows the old
number, the new copy was not saved: open the script again and check the `@version` line at the top.

### If a step fails
If it stopped on the batch's page or its Edit page, fix that step by hand if needed and press **Start**
again there: it carries on with that same batch instead of creating a new one.
The log says which step failed and lists the page's fields ("Page fields: …"). Take a screenshot
of the log, finish that step by hand, and send the screenshot so the script can be adjusted.

## Notes

- Browsers hide a saved password from scripts until you click on the page. If login does not go
  through, the job stops: click once into the password box and sign in by hand, then press **Start**.
  Or fill **Login (optional)** in the form (kept inside Tampermonkey on this computer only).
- If a step fails, the log says which one; finish it by hand, or fix the form and press Start again.
