# Student database and class accounts setup (Cloudflare Pages + D1)

| File | Purpose |
|---|---|
| `students.html`, `students-page.js` | The Students page |
| `class-accounts.html`, `class-accounts-page.js` | The Class Accounts page: fees and installments |
| `class-accounts-pdf.js` | Makes the class accounts PDF |
| `records.js`, `records.css` | Shared by both pages |
| `xlsx-export.js` | Makes the Excel files |
| `functions/api/students.js` | Reads and saves records, and checks who is allowed |
| `functions/api/class-accounts.js` | The same for class accounts |
<<<<<<< HEAD
| `functions/_names.js` | Puts every saved name in proper case |
=======
>>>>>>> 3e51bcc6d6845600a7ffe76e8bf873af2cafac65
| [students-schema.sql](students-schema.sql) | Creates the tables |

Do steps 1 to 3 **before** uploading the files. The sign-in settings `TEAM_DOMAIN` and `POLICY_AUD` are the ones already used by the healing pages (see `HEALING_ENTRY_SETUP.md`). If you ran an earlier `students-schema.sql`, run the new one as well: it only adds what is missing.

**Never put student Excel files in this folder.** Everything in it is published with the website.

## 1. Create the database

1. In the Cloudflare dashboard, open **Storage & databases > D1 SQL database** (older versions: **Workers & Pages > D1**) and choose **Create**. Name it `student-database`. Keep it separate from the healing database.
2. Open its **Console**, paste everything from [students-schema.sql](students-schema.sql), and run it.
3. Check it: run `SELECT COUNT(*) FROM courses;`. The answer should be 12.

## 2. Connect it to the website

1. Open **Workers & Pages**, this Pages project, then **Settings > Bindings > Add > D1 database**.
2. Variable name: exactly `STUDENT_DB`. Database: `student-database`. Add it for **Production** only.

## 3. Choose who can see student records

Only the emails in `STUDENT_EMAILS` in `functions/_admin.js` can open student records. At present that is one address, and every other email is rejected, even after signing in. The Students card on the work base is hidden from everyone else too.

To let someone in later, do both, then upload the site again:

1. Add their email to the Cloudflare Access **Allow** policy, so that they can sign in (`HEALING_ENTRY_SETUP.md`, "Add another email address").
2. Add their email to `STUDENT_EMAILS` in `functions/_admin.js`, in small letters.

**Class Accounts** has its own list: admins, and the emails in the Pages variable `ACCOUNT_EMAILS` (**Settings > Variables and Secrets > Add**, for **Production**; separate several with commas). That page shows the names and phone numbers of students to choose from. Without the variable, only the admin can open it. A change to the variable applies after the next deployment.

## 4. Upload, import and check

1. Upload the files. Open `/students.html#import` and sign in with an admin email. Choose `student-import.json` and select **Import**. It saves everything or nothing, and works only once. If the page shows an unclear error, reload it and look at the number of students before trying again.
2. In `/class-accounts.html`, open a class, add a fee and a payment, then try **Download PDF** and **Download Excel**. Remove the test payment afterwards.
3. Sign in with an email that is not on the list. The page must say it is not allowed.
4. In a private window, without signing in, open `/api/students`. It must show a sign-in page or an error, never records.

## Everyday use

- **Add a class:** Classes > Add class. Save it, then add its students below. Search and tick several, or use **Add a new student**. Someone who has done the course before is marked as a reviewer; change it if needed.
- **Duplicates:** the page warns when a name or phone number is already saved. Family members can share a number, so you can still save.
- **CRM:** tick **In CRM** once a student is updated there. The class list shows how many are left.
- **DND:** choose **Leave out DND** before exporting a list for calls or messages.
- **Archive:** hides a student but keeps the record. Choose **Show: Archived** to bring one back.
- **Date not known:** for old records that only say "Done". Pick the class later if you find it.

## Class accounts

- Choose a class or add one.
- Set the fresher and reviewer fees, then add students by typing a name. Saved students and similar spellings are offered. A new name is also saved in the student database.
- **UPI** and **Cash** count as paid to the Trust, **LWKS** as kept with Lightworkers Brahamaputra, and **Cash\*** as cash handed over; explain it in the note. A minus amount is money given back.
- **Download PDF** makes the account sheet of the chosen class: every student, installment and pending amount, the totals, the note and places to sign. The downloads show what is saved, so save the fees and note first.
- **Download Excel** gives the same account as an Excel file. **Download all classes (Excel)** gives every class with fees or payments in one file, with a sheet each for accounts, students, fees by class and payments. Combined classes share one line, such as "12 + 13".

### Accounts of two or more classes together

For classes whose students pay together, such as two classes on consecutive days. Up to four can be combined. The classes, attendance and certificates stay separate.

- Open one class, choose **Make accounts together with…**, then pick the other class and enter the usual discount. Opening either class now shows the same combined accounts.
- When adding a student, tick the classes they are joining. **Add** in the table puts a student in one more class, and **×** takes them out of one.
- Each student has a fee for each class and one **Discount**, all editable in the table. Students of two or more classes start with the usual discount. It cannot be more than the student's total fees.
- Changing the usual discount later does not change discounts already given. Students of two or more classes who have none saved yet do get it.
- Enter each payment once. It counts for all the combined classes.
- **Separate** undoes it, until a payment is recorded. After that only a class without students can be taken out. The discounts are removed, and each class shows its own earlier note again.

## Backups

- Once a month, use **Full backup to Excel** and keep the file in a private Google Drive folder. It holds every student, class and attendance record, but not the change history or the class accounts. For the accounts, use **Download all classes (Excel)** on the Class Accounts page and keep that file too.
- Cloudflare D1 Time Travel can put the whole database back to an earlier moment, for a limited number of days (7 on the free plan, 30 on the paid plan when this was written). It undoes everything saved after that moment, so download a full backup first.
