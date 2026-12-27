// Class accounts API, used by class-accounts.html. Fees and payments are kept in the student database
// (students-schema.sql).
// Allowed: admins, and the emails in the Pages variable ACCOUNT_EMAILS (separate several with commas).
//   GET  /api/class-accounts            classes, courses and student names to choose from
//   GET  /api/class-accounts?class=12   the account of class 12
//   GET  /api/class-accounts?all=1      the accounts of every class that has fees or payments, for the Excel file
//   POST /api/class-accounts            { action, ... }, see ACTIONS
import { isAdmin } from "../_admin.js";
import { Refusal, addAttendance, clean, cleanNotes, find, insert, json, remove, removeAttendance, runAction, saveClass, saveStudent, toDate, toId, today, update } from "./students.js";

const ACTIONS = { newClass, saveAccount, addStudent, saveFee, savePayment, removePayment, removeStudent };
const MODES = ["UPI", "Cash", "LWKS", "Cash*"];
const MAX_AMOUNT = 1000000;

export function canUseAccounts(email, env) {
  const who = String(email ?? "").trim().toLowerCase();
  if (!who) return false;
  return isAdmin(who) || String(env.ACCOUNT_EMAILS ?? "").split(",").some((item) => item.trim().toLowerCase() === who);
}

function checkAccess(env, data) {
  if (!data.userEmail) return json({ error: "Sign in through Cloudflare Access." }, 401);
  if (!canUseAccounts(data.userEmail, env)) return json({ error: `${data.userEmail} is not allowed to see class accounts. Ask the admin to add this email.` }, 403);
  if (!env.STUDENT_DB) return json({ error: "The student database is not connected yet. Add the STUDENT_DB binding in Cloudflare Pages." }, 503);
  return null;
}

export async function onRequestGet({ request, env, data }) {
  const refused = checkAccess(env, data);
  if (refused) return refused;
  const db = env.STUDENT_DB, query = new URL(request.url).searchParams, classId = query.get("class");
  try {
    if (classId !== null) return json(await readAccount(db, classId));
    if (query.has("all")) return json({ accounts: await readAllAccounts(db) });
    const [courses, classes, students] = await db.batch([
      db.prepare("SELECT id, name FROM courses ORDER BY sort_order, name"),
      db.prepare("SELECT id, course_id, start_date, end_date, trainer, place FROM classes WHERE start_date <> '' ORDER BY start_date DESC, id DESC"),
      db.prepare("SELECT id, name, phone, phone2 FROM students WHERE archived = 0 ORDER BY name COLLATE NOCASE, id"),
    ]);
    return json({ courses: courses.results, classes: classes.results, students: students.results });
  } catch (error) {
    if (error instanceof Refusal) return json({ error: error.message }, error.status);
    console.error("Could not load the class accounts.", error);
    return json({ error: "Could not load the class accounts. Check that the latest students-schema.sql has been run." }, 500);
  }
}

export async function onRequestPost({ request, env, data }) {
  return checkAccess(env, data) || runAction(ACTIONS, request, env, data);
}

async function readAccount(db, classId) {
  const klass = await find(db, "classes", classId);
  const [course, account, students, payments, before] = await db.batch([
    db.prepare("SELECT name FROM courses WHERE id = ?").bind(klass.course_id),
    db.prepare("SELECT fresher_fee, reviewer_fee, footnote, version FROM class_accounts WHERE class_id = ?").bind(klass.id),
    db.prepare(
      `SELECT a.id, a.student_id, a.type, a.version, s.name, s.phone, f.fee, f.version AS fee_version
       FROM attendance a JOIN students s ON s.id = a.student_id LEFT JOIN student_fees f ON f.attendance_id = a.id
       WHERE a.class_id = ? ORDER BY a.id`
    ).bind(klass.id),
    db.prepare(
      `SELECT p.id, p.attendance_id, p.paid_on, p.amount, p.mode, p.version
       FROM payments p JOIN attendance a ON a.id = p.attendance_id WHERE a.class_id = ? ORDER BY p.paid_on, p.id`
    ).bind(klass.id),
    db.prepare("SELECT DISTINCT student_id FROM attendance WHERE course_id = ? AND class_id IS NOT ?").bind(klass.course_id, klass.id),
  ]);
  return {
    class: { id: klass.id, course_id: klass.course_id, start_date: klass.start_date, end_date: klass.end_date, trainer: klass.trainer, place: klass.place, course: course.results[0].name },
    account: account.results[0] ?? { fresher_fee: 0, reviewer_fee: 0, footnote: "", version: 0 },
    // A student added on the Students page has no fee yet: fee is null and counts as 0 until it is entered.
    students: students.results.map((row) => ({ ...row, payments: payments.results.filter((payment) => payment.attendance_id === row.id) })),
    doneBefore: before.results.map((row) => row.student_id),
  };
}

/** Every class with accounts, in the same form as readAccount. One batch, so all of it is from the same moment. */
async function readAllAccounts(db) {
  const used = `SELECT class_id FROM class_accounts UNION SELECT a.class_id FROM attendance a JOIN student_fees f ON f.attendance_id = a.id
    UNION SELECT a.class_id FROM attendance a JOIN payments p ON p.attendance_id = a.id`;
  const [classes, students, payments] = (await db.batch([
    db.prepare(
      `SELECT k.id, k.start_date, k.end_date, k.trainer, k.place, c.name AS course, COALESCE(m.footnote, '') AS footnote
       FROM classes k JOIN courses c ON c.id = k.course_id LEFT JOIN class_accounts m ON m.class_id = k.id WHERE k.id IN (${used}) ORDER BY k.start_date, k.id`
    ),
    db.prepare(
      `SELECT a.id, a.class_id, a.student_id, a.type, s.name, s.phone, f.fee
       FROM attendance a JOIN students s ON s.id = a.student_id LEFT JOIN student_fees f ON f.attendance_id = a.id WHERE a.class_id IN (${used}) ORDER BY a.id`
    ),
    db.prepare("SELECT attendance_id, paid_on, amount, mode FROM payments ORDER BY paid_on, id"),
  ])).map((answer) => answer.results);
  const paid = Map.groupBy(payments, (row) => row.attendance_id), roster = Map.groupBy(students, (row) => row.class_id);
  return classes.map(({ footnote, ...klass }) => ({
    class: klass, account: { footnote },
    students: (roster.get(klass.id) ?? []).map((row) => ({ ...row, payments: paid.get(row.id) ?? [] })),
  }));
}

// ---------- Actions ----------

async function newClass(db, body, who) {
  return saveClass(db, { class: body.class, allowDuplicate: body.allowDuplicate }, who);
}

async function saveAccount(db, body, who) {
  const klass = await find(db, "classes", body.classId);
  const values = {
    fresher_fee: toAmount(body.fresher_fee, "fresher fee"),
    reviewer_fee: toAmount(body.reviewer_fee, "reviewer fee"),
    footnote: cleanNotes(body.footnote),
  };
  const before = await db.prepare("SELECT * FROM class_accounts WHERE class_id = ?").bind(klass.id).first();
  if (!before) return insert(db, "class_accounts", { class_id: klass.id, ...values }, who, { class: klass.id });
  return update(db, "class_accounts", before, body.version, values, who, { class: klass.id });
}

/** Adds a saved student, or a new one who is first saved in the student database. */
async function addStudent(db, body, who) {
  const klass = await find(db, "classes", body.classId);
  const fee = toAmount(body.fee, "fee");
  let studentId = toId(body.studentId);
  if (!studentId) {
    const student = { name: clean(body.name, 120), phone: body.phone };
    studentId = (await (await saveStudent(db, { student, allowDuplicate: body.allowDuplicate }, who)).json()).id;
  }
  await addAttendance(db, { classId: klass.id, items: [{ studentId, type: body.type }] }, who);
  const place = await db.prepare("SELECT id FROM attendance WHERE class_id = ? AND student_id = ?").bind(klass.id, studentId).first();
  await insert(db, "student_fees", { attendance_id: place.id, fee }, who, { student: studentId, class: klass.id });
  return json({ ok: true, studentId, attendanceId: place.id });
}

async function saveFee(db, body, who) {
  const place = await find(db, "attendance", body.attendanceId), fee = toAmount(body.fee, "fee");
  const about = { student: place.student_id, class: place.class_id };
  const before = await db.prepare("SELECT * FROM student_fees WHERE attendance_id = ?").bind(place.id).first();
  if (!before) return insert(db, "student_fees", { attendance_id: place.id, fee }, who, about);
  return update(db, "student_fees", before, body.version, { fee }, who, about);
}

async function savePayment(db, body, who) {
  const before = body.id ? await find(db, "payments", body.id) : null;
  const place = await find(db, "attendance", before ? before.attendance_id : body.attendanceId);
  if (!place.class_id) throw new Refusal("Choose a class first.");
  const amount = toAmount(body.amount, "amount", true), paidOn = toDate(body.paid_on, "payment date");
  if (!amount) throw new Refusal("Enter the amount.");
  if (!paidOn) throw new Refusal("Enter the payment date.");
  if (paidOn > today()) throw new Refusal("The payment date is in the future.");
  if (!MODES.includes(body.mode)) throw new Refusal("Choose how it was paid.");
  const values = { paid_on: paidOn, amount, mode: body.mode }, about = { student: place.student_id, class: place.class_id };
  if (before) return update(db, "payments", before, body.version, values, who, about);
  if (body.allowDuplicate !== true) {
    const same = await db.prepare("SELECT 1 FROM payments WHERE attendance_id = ? AND paid_on = ? AND amount = ? AND mode = ?").bind(place.id, paidOn, amount, body.mode).first();
    if (same) throw new Refusal("The same payment is already saved for this student.", 409, { duplicatePayment: true });
  }
  return insert(db, "payments", { attendance_id: place.id, ...values }, who, about);
}

async function removePayment(db, body, who) {
  const before = await find(db, "payments", body.id), place = await find(db, "attendance", before.attendance_id);
  return remove(db, "payments", before, body.version, who, { student: place.student_id, class: place.class_id });
}

async function removeStudent(db, body, who) {
  return removeAttendance(db, { id: body.attendanceId, version: body.version }, who);
}

function toAmount(value, label, allowMinus = false) {
  const text = String(value ?? "").replace(/[₹,\s]/g, "") || "0", amount = Number(text);
  if (!Number.isInteger(amount) || Math.abs(amount) > MAX_AMOUNT || (amount < 0 && !allowMinus)) throw new Refusal(`Check the ${label}. Enter whole rupees.`);
  return amount;
}
