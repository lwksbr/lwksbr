// Class accounts API, used by class-accounts.html. Fees and payments are kept in the student database
// (students-schema.sql).
// Allowed: admins, and the emails in the Pages variable ACCOUNT_EMAILS (separate several with commas).
//   GET  /api/class-accounts            classes, courses and student names to choose from
//   GET  /api/class-accounts?class=12   the account of class 12, with the classes it is combined with
//   GET  /api/class-accounts?all=1      every account that has fees or payments, for the Excel file
//   POST /api/class-accounts            { action, ... }, see ACTIONS
//
// Combined accounts: students of two or more classes pay together. Each class keeps its own students and fees.
// A payment is stored on one of the student's classes, and counts for the whole combined account.
import { isAdmin } from "../_admin.js";
import { Refusal, STALE, addAttendance, clean, cleanNotes, find, insert, json, logInsert, remove, removeAttendance, runAction, saveClass, saveStudent, toDate, toId, today, update } from "./students.js";

const ACTIONS = { newClass, saveAccount, addStudent, saveFee, saveDiscount, savePayment, removePayment, removeStudent, combine, separate };
const MODES = ["UPI", "Cash", "LWKS", "Cash*"];
const MAX_AMOUNT = 1000000, MAX_CLASSES = 4;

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

const CLASS_COLUMNS = `k.id, k.course_id, k.start_date, k.end_date, k.trainer, k.place, c.name AS course, COALESCE(m.fresher_fee, 0) AS fresher_fee,
  COALESCE(m.reviewer_fee, 0) AS reviewer_fee, COALESCE(m.footnote, '') AS footnote, COALESCE(m.version, 0) AS version`;
const CLASS_TABLES = "classes k JOIN courses c ON c.id = k.course_id LEFT JOIN class_accounts m ON m.class_id = k.id";
const PLACE_COLUMNS = "a.id, a.class_id, a.student_id, a.type, a.version, s.name, s.phone, f.fee, f.version AS fee_version";
const PLACE_TABLES = "attendance a JOIN students s ON s.id = a.student_id LEFT JOIN student_fees f ON f.attendance_id = a.id";

async function readAccount(db, classId) {
  const { joint, classIds } = await groupOf(db, (await find(db, "classes", classId)).id), ids = JSON.stringify(classIds);
  const [classes, places, payments, discounts, before] = (await db.batch([
    db.prepare(`SELECT ${CLASS_COLUMNS} FROM ${CLASS_TABLES} WHERE k.id IN (SELECT value FROM json_each(?)) ORDER BY k.start_date, k.id`).bind(ids),
    db.prepare(`SELECT ${PLACE_COLUMNS} FROM ${PLACE_TABLES} WHERE a.class_id IN (SELECT value FROM json_each(?)) ORDER BY a.id`).bind(ids),
    db.prepare(
      `SELECT p.id, p.attendance_id, p.paid_on, p.amount, p.mode, p.version
       FROM payments p JOIN attendance a ON a.id = p.attendance_id WHERE a.class_id IN (SELECT value FROM json_each(?)) ORDER BY p.paid_on, p.id`
    ).bind(ids),
    db.prepare("SELECT student_id, discount, version FROM joint_discounts WHERE joint_id = ?").bind(joint?.id ?? 0),
    db.prepare(
      `SELECT DISTINCT k.id AS class_id, a.student_id FROM classes k JOIN attendance a ON a.course_id = k.course_id AND a.class_id IS NOT k.id
       WHERE k.id IN (SELECT value FROM json_each(?))`
    ).bind(ids),
  ])).map((answer) => answer.results);
  return { ...toAccount(classes, joint, places, payments, discounts), doneBefore: before };
}

/** Every account in use, in the same form as readAccount. One batch, so all of it is from the same moment. */
async function readAllAccounts(db) {
  const used = `SELECT class_id FROM class_accounts UNION SELECT class_id FROM joint_classes UNION SELECT a.class_id FROM attendance a JOIN student_fees f ON f.attendance_id = a.id
    UNION SELECT a.class_id FROM attendance a JOIN payments p ON p.attendance_id = a.id`;
  const [classes, joints, members, places, payments, discounts] = (await db.batch([
    db.prepare(`SELECT ${CLASS_COLUMNS} FROM ${CLASS_TABLES} WHERE k.id IN (${used}) ORDER BY k.start_date, k.id`),
    db.prepare("SELECT id, discount, footnote, version FROM joint_accounts"),
    db.prepare("SELECT class_id, joint_id FROM joint_classes"),
    db.prepare(`SELECT ${PLACE_COLUMNS} FROM ${PLACE_TABLES} WHERE a.class_id IN (${used}) ORDER BY a.id`),
    db.prepare("SELECT attendance_id, paid_on, amount, mode FROM payments ORDER BY paid_on, id"),
    db.prepare("SELECT joint_id, student_id, discount, version FROM joint_discounts"),
  ])).map((answer) => answer.results);
  const jointOf = new Map(members.map((row) => [row.class_id, row.joint_id])), jointById = new Map(joints.map((row) => [row.id, row]));
  const placesOf = Map.groupBy(places, (row) => row.class_id), paidOn = Map.groupBy(payments, (row) => row.attendance_id), discountsOf = Map.groupBy(discounts, (row) => row.joint_id);
  return [...Map.groupBy(classes, (row) => jointOf.has(row.id) ? `joint ${jointOf.get(row.id)}` : row.id).values()].map((group) => {
    const joint = jointById.get(jointOf.get(group[0].id)) ?? null, here = group.flatMap((klass) => placesOf.get(klass.id) ?? []);
    return toAccount(group, joint, here, here.flatMap((place) => paidOn.get(place.id) ?? []), discountsOf.get(joint?.id) ?? []);
  });
}

/**
 * One account. Each student has a place for every class, in the same order, or null when not in that class.
 * A student added on the Students page has no fee yet: fee is null and counts as 0 until it is entered.
 */
function toAccount(classes, joint, places, payments, discounts) {
  const students = [...Map.groupBy(places, (row) => row.student_id).values()].map((mine) => {
    const ids = new Set(mine.map((place) => place.id)), discount = discounts.find((row) => row.student_id === mine[0].student_id);
    return {
      student_id: mine[0].student_id, name: mine[0].name, phone: mine[0].phone,
      places: classes.map((klass) => {
        const place = mine.find((row) => row.class_id === klass.id);
        return place ? { id: place.id, type: place.type, version: place.version, fee: place.fee, fee_version: place.fee_version } : null;
      }),
      discount: discount?.discount ?? 0, discount_version: discount?.version ?? 0,
      payments: payments.filter((payment) => ids.has(payment.attendance_id)).sort((a, b) => a.paid_on < b.paid_on ? -1 : a.paid_on > b.paid_on ? 1 : 0),
    };
  });
  return { classes, joint: joint && { id: joint.id, discount: joint.discount, version: joint.version }, footnote: joint ? joint.footnote : classes[0].footnote, students };
}

/** The combined account of a class, if any, and all the classes whose accounts are kept together with it. */
async function groupOf(db, classId) {
  const joint = await db.prepare("SELECT j.* FROM joint_accounts j JOIN joint_classes m ON m.joint_id = j.id WHERE m.class_id = ?").bind(classId).first();
  if (!joint) return { joint: null, classIds: [classId] };
  const { results } = await db.prepare("SELECT class_id FROM joint_classes WHERE joint_id = ? ORDER BY class_id").bind(joint.id).all();
  return { joint, classIds: results.map((row) => row.class_id) };
}

/** Where a student attends among these classes, with the fees. */
async function placesIn(db, classIds, studentId) {
  return (await db.prepare(
    `SELECT a.id, a.class_id, f.fee FROM attendance a LEFT JOIN student_fees f ON f.attendance_id = a.id
     WHERE a.student_id = ? AND a.class_id IN (SELECT value FROM json_each(?)) ORDER BY a.id`
  ).bind(studentId, JSON.stringify(classIds)).all()).results;
}
const totalOf = (places) => places.reduce((sum, place) => sum + (place.fee ?? 0), 0);
const discountOf = (db, joint, studentId) => joint ? db.prepare("SELECT * FROM joint_discounts WHERE joint_id = ? AND student_id = ?").bind(joint.id, studentId).first() : null;

// ---------- Actions ----------

async function newClass(db, body, who) {
  return saveClass(db, { class: body.class, allowDuplicate: body.allowDuplicate }, who);
}

/** Saves the usual fees of every class in the account, the usual discount and the note. */
async function saveAccount(db, body, who) {
  const { joint, classIds } = await groupOf(db, (await find(db, "classes", body.classId)).id);
  const fees = Array.isArray(body.fees) ? body.fees : [], stale = () => new Refusal(STALE, 409, { stale: true });
  if (fees.map((row) => toId(row?.classId)).sort((a, b) => a - b).join() !== classIds.join()) throw stale(); // combined or separated meanwhile
  const footnote = cleanNotes(body.footnote), discount = toAmount(body.discount, "discount"), saves = [];
  // Everything is checked before anything is saved.
  for (const row of fees) {
    const classId = toId(row.classId), values = { fresher_fee: toAmount(row.fresher_fee, "fresher fee"), reviewer_fee: toAmount(row.reviewer_fee, "reviewer fee") };
    if (!joint) values.footnote = footnote;
    const before = await db.prepare("SELECT * FROM class_accounts WHERE class_id = ?").bind(classId).first();
    if ((before?.version ?? 0) !== Number(row.version)) throw stale();
    saves.push(() => before ? update(db, "class_accounts", before, row.version, values, who, { class: classId })
      : insert(db, "class_accounts", { class_id: classId, ...values }, who, { class: classId }));
  }
  if (joint && joint.version !== Number(body.version)) throw stale();
  for (const save of saves) await save();
  if (joint) {
    await update(db, "joint_accounts", joint, body.version, { discount, footnote }, who, { class: classIds[0] });
    if (discount !== joint.discount) await fillDiscounts(db, joint.id, discount, who);
  }
  return json({ ok: true });
}

/** Adds a saved student, or a new one who is first saved in the student database, to one or more classes of an account. */
async function addStudent(db, body, who) {
  const { joint, classIds } = await groupOf(db, (await find(db, "classes", body.classId)).id);
  const items = (Array.isArray(body.items) ? body.items : []).map((item) => ({ classId: toId(item?.classId), type: item?.type, fee: toAmount(item?.fee, "fee") }));
  if (!items.length) throw new Refusal("Choose at least one class.");
  if (items.some((item) => !classIds.includes(item.classId))) throw new Refusal(STALE, 409, { stale: true });
  let studentId = toId(body.studentId);
  const discount = joint && body.discount !== undefined ? toAmount(body.discount, "discount") : null;
  const before = studentId ? await placesIn(db, classIds, studentId) : [];
  if (discount) checkDiscount(discount, totalOf([...before, ...items]));
  if (!studentId) {
    const student = { name: clean(body.name, 120), phone: body.phone };
    studentId = (await (await saveStudent(db, { student, allowDuplicate: body.allowDuplicate }, who)).json()).id;
  }
  for (const { classId, type, fee } of items) {
    await addAttendance(db, { classId, items: [{ studentId, type }] }, who);
    const place = await db.prepare("SELECT id FROM attendance WHERE class_id = ? AND student_id = ?").bind(classId, studentId).first();
    await insert(db, "student_fees", { attendance_id: place.id, fee }, who, { student: studentId, class: classId });
  }
  if (discount !== null) {
    const old = await discountOf(db, joint, studentId), about = { student: studentId, class: classIds[0] };
    if (old) await update(db, "joint_discounts", old, old.version, { discount }, who, about);
    else await insert(db, "joint_discounts", { joint_id: joint.id, student_id: studentId, discount }, who, about);
  }
  return json({ ok: true, studentId });
}

async function saveFee(db, body, who) {
  const place = await find(db, "attendance", body.attendanceId), fee = toAmount(body.fee, "fee");
  const about = { student: place.student_id, class: place.class_id };
  const { joint, classIds } = await groupOf(db, place.class_id), given = await discountOf(db, joint, place.student_id);
  if (given?.discount) {
    const others = (await placesIn(db, classIds, place.student_id)).filter((row) => row.id !== place.id);
    checkDiscount(given.discount, totalOf(others) + fee, "Lower the discount first.");
  }
  const before = await db.prepare("SELECT * FROM student_fees WHERE attendance_id = ?").bind(place.id).first();
  if (!before) return insert(db, "student_fees", { attendance_id: place.id, fee }, who, about);
  return update(db, "student_fees", before, body.version, { fee }, who, about);
}

async function saveDiscount(db, body, who) {
  const { joint, classIds } = await groupOf(db, (await find(db, "classes", body.classId)).id);
  if (!joint) throw new Refusal(STALE, 409, { stale: true });
  const student = await find(db, "students", body.studentId), discount = toAmount(body.discount, "discount");
  const places = await placesIn(db, classIds, student.id), about = { student: student.id, class: classIds[0] };
  if (!places.length) throw new Refusal("This student is no longer in these classes. Reload the page.", 409);
  checkDiscount(discount, totalOf(places));
  const before = await discountOf(db, joint, student.id);
  if (before) return update(db, "joint_discounts", before, body.version, { discount }, who, about);
  return insert(db, "joint_discounts", { joint_id: joint.id, student_id: student.id, discount }, who, about);
}

function checkDiscount(discount, fees, advice = "") {
  if (discount > fees) throw new Refusal(`The discount cannot be more than the student's total fees (₹${fees.toLocaleString("en-IN")}). ${advice}`.trim());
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
    const places = await placesIn(db, (await groupOf(db, place.class_id)).classIds, place.student_id);
    const same = await db.prepare("SELECT 1 FROM payments WHERE attendance_id IN (SELECT value FROM json_each(?)) AND paid_on = ? AND amount = ? AND mode = ?")
      .bind(JSON.stringify(places.map((row) => row.id)), paidOn, amount, body.mode).first();
    if (same) throw new Refusal("The same payment is already saved for this student.", 409, { duplicatePayment: true });
  }
  return insert(db, "payments", { attendance_id: place.id, ...values }, who, about);
}

async function removePayment(db, body, who) {
  const before = await find(db, "payments", body.id), place = await find(db, "attendance", before.attendance_id);
  return remove(db, "payments", before, body.version, who, { student: place.student_id, class: place.class_id });
}

/** In a combined account, payments stay with the student's other class. The discount goes when only one class is left. */
async function removeStudent(db, body, who) {
  const place = await find(db, "attendance", body.attendanceId);
  if (place.version !== Number(body.version)) throw new Refusal(STALE, 409, { stale: true });
  const { joint, classIds } = place.class_id ? await groupOf(db, place.class_id) : { joint: null, classIds: [] };
  const others = (await placesIn(db, classIds, place.student_id)).filter((row) => row.id !== place.id), given = await discountOf(db, joint, place.student_id);
  if (given?.discount && others.length > 1) checkDiscount(given.discount, totalOf(others), "Lower the discount first.");
  if (others.length) {
    await db.prepare("UPDATE payments SET attendance_id = ?, version = version + 1, updated_at = ?, updated_by = ? WHERE attendance_id = ?")
      .bind(others[0].id, new Date().toISOString(), who, place.id).run();
  }
  const answer = await removeAttendance(db, { id: place.id, version: body.version }, who);
  if (given && others.length < 2) await remove(db, "joint_discounts", given, given.version, who, { student: place.student_id, class: place.class_id });
  return answer;
}

// ---------- Combining the accounts of classes ----------

async function combine(db, body, who) {
  const one = await find(db, "classes", body.classId), two = await find(db, "classes", body.otherId);
  if (one.id === two.id) throw new Refusal("Choose another class.");
  const first = await groupOf(db, one.id), second = await groupOf(db, two.id);
  if (first.joint && second.joint) {
    throw new Refusal(first.joint.id === second.joint.id ? "These accounts are already combined." : "That class is already combined with another class. Separate it there first.", 409);
  }
  const all = [...first.classIds, ...second.classIds], joint = first.joint ?? second.joint;
  if (all.length > MAX_CLASSES) throw new Refusal(`At most ${MAX_CLASSES} classes can be combined.`);
  const added = !joint ? all : first.joint ? [two.id] : [one.id];
  const { results: notes } = await db.prepare("SELECT footnote FROM class_accounts WHERE footnote <> '' AND class_id IN (SELECT value FROM json_each(?)) ORDER BY class_id").bind(JSON.stringify(added)).all();
  const footnote = cleanNotes([...new Set([joint?.footnote, ...notes.map((row) => row.footnote)].filter(Boolean))].join("\n"));
  const discount = joint ? joint.discount : toAmount(body.discount, "discount"), now = new Date().toISOString(), about = { class: one.id };
  let jointId = joint?.id;
  if (joint) {
    await db.batch([
      db.prepare("INSERT INTO joint_classes (class_id, joint_id) VALUES (?, ?)").bind(added[0], jointId),
      logInsert(db, "joint_classes", { joint_id: jointId, class_id: added[0] }, who, about),
    ]);
    await update(db, "joint_accounts", joint, joint.version, { footnote }, who, about);
  } else {
    const [saved] = await db.batch([
      db.prepare("INSERT INTO joint_accounts (discount, footnote, updated_at, updated_by) VALUES (?, ?, ?, ?)").bind(discount, footnote, now, who),
      logInsert(db, "joint_accounts", { discount, footnote, classes: all }, who, about),
      db.prepare("INSERT INTO joint_classes (class_id, joint_id) SELECT value, (SELECT MAX(id) FROM joint_accounts) FROM json_each(?)").bind(JSON.stringify(all)),
    ]);
    jointId = saved.meta.last_row_id;
  }
  await fillDiscounts(db, jointId, discount, who);
  return json({ ok: true });
}

/** Gives the usual discount to students of two or more classes who have none saved. A discount cleared by hand stays cleared. */
async function fillDiscounts(db, jointId, discount, who) {
  if (!discount) return;
  const now = new Date().toISOString();
  await db.batch([
    db.prepare(
      `INSERT INTO joint_discounts (joint_id, student_id, discount, updated_at, updated_by)
       SELECT ?1, a.student_id, MIN(?2, SUM(f.fee)), ?3, ?4
       FROM joint_classes m JOIN attendance a ON a.class_id = m.class_id LEFT JOIN student_fees f ON f.attendance_id = a.id
       WHERE m.joint_id = ?1 AND a.student_id NOT IN (SELECT student_id FROM joint_discounts WHERE joint_id = ?1)
       GROUP BY a.student_id HAVING COUNT(*) > 1 AND COUNT(f.fee) = COUNT(*) AND SUM(f.fee) > 0`
    ).bind(jointId, discount, now, who),
    db.prepare(
      `INSERT INTO change_log (changed_at, changed_by, action, record_type, record_id, student_id, details)
       SELECT ?1, ?2, 'added', 'joint_discounts', id, student_id, json_object('joint_id', joint_id, 'discount', discount)
       FROM joint_discounts WHERE joint_id = ?3 AND updated_at = ?1 AND version = 1`
    ).bind(now, who, jointId),
  ]);
}

/** Takes one class out of a combined account. Not once money is recorded, because a payment can cover several classes. */
async function separate(db, body, who) {
  const klass = await find(db, "classes", body.classId), { joint, classIds } = await groupOf(db, klass.id);
  if (!joint) throw new Refusal("These accounts are already separate. Reload the page.", 409);
  const count = async (sql, value) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).bind(value).first()).n;
  const paid = await count("payments p JOIN attendance a ON a.id = p.attendance_id JOIN joint_classes m ON m.class_id = a.class_id WHERE m.joint_id = ?", joint.id);
  if (paid && await count("attendance WHERE class_id = ?", klass.id)) {
    throw new Refusal("Payments are already recorded in these combined accounts, so this class cannot be separated. A payment could end up under the wrong class.");
  }
  // With payments, the discounts and the note of the remaining class must not be lost.
  const keep = paid && (joint.footnote || await count("joint_discounts WHERE discount > 0 AND joint_id = ?", joint.id));
  const about = { class: klass.id };
  if (classIds.length <= 2 && !keep) return remove(db, "joint_accounts", joint, joint.version, who, about); // its other rows go with it
  await db.batch([
    db.prepare(
      `DELETE FROM joint_discounts WHERE joint_id = ?1 AND student_id IN (SELECT student_id FROM attendance WHERE class_id = ?2)
       AND student_id NOT IN (SELECT a.student_id FROM attendance a JOIN joint_classes m ON m.class_id = a.class_id WHERE m.joint_id = ?1 AND m.class_id <> ?2 GROUP BY a.student_id HAVING COUNT(*) > 1)`
    ).bind(joint.id, klass.id),
    db.prepare("DELETE FROM joint_classes WHERE class_id = ?").bind(klass.id),
    db.prepare("INSERT INTO change_log (changed_at, changed_by, action, record_type, record_id, class_id, details) VALUES (?, ?, 'removed', 'joint_classes', ?, ?, ?)")
      .bind(new Date().toISOString(), who, joint.id, klass.id, JSON.stringify({ joint_id: joint.id, class_id: klass.id })),
  ]);
  return json({ ok: true });
}

function toAmount(value, label, allowMinus = false) {
  const text = String(value ?? "").replace(/[₹,\s]/g, "") || "0", amount = Number(text);
  if (!Number.isInteger(amount) || Math.abs(amount) > MAX_AMOUNT || (amount < 0 && !allowMinus)) throw new Refusal(`Check the ${label}. Enter whole rupees.`);
  return amount;
}
