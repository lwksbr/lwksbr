// Student database API, used by students.html. Tables are in students-schema.sql.
// Being signed in is not enough: the email must be in STUDENT_EMAILS in functions/_admin.js.
//   GET  /api/students              every course, class, student and attendance row
//   GET  /api/students?history=12   changes made to student 12
//   POST /api/students              { action, ... }, see ACTIONS
import { canUseStudents, isAdmin } from "../_admin.js";
import { properName, properTitle } from "../_names.js";

const ACTIONS = { saveStudent, archiveStudent, saveClass, deleteClass, addCourse, addAttendance, updateAttendance, removeAttendance, importRecords };
export const STALE = "Someone else changed this record after you opened it. Nothing was saved. Reload the page to see the latest version.";
const MAX_ADD = 200;

export async function onRequestGet({ request, env, data }) {
  const refused = checkAccess(env, data);
  if (refused) return refused;
  const db = env.STUDENT_DB;
  const historyOf = new URL(request.url).searchParams.get("history");
  try {
    if (historyOf !== null) {
      const id = toId(historyOf);
      if (!id) return json({ error: "Unknown student." }, 400);
      const { results } = await db.prepare(
        "SELECT changed_at, changed_by, action, record_type, details FROM change_log WHERE student_id = ? AND record_type IN ('students', 'attendance') ORDER BY id DESC LIMIT 100"
      ).bind(id).all();
      return json({ history: results.map((row) => ({ ...row, details: JSON.parse(row.details) })) });
    }
    const [courses, classes, students, attendance] = await db.batch([
      db.prepare("SELECT id, name FROM courses ORDER BY sort_order, name"),
      db.prepare("SELECT id, course_id, start_date, end_date, crm_date, trainer, place, notes, version FROM classes ORDER BY start_date DESC, id DESC"),
      db.prepare("SELECT id, name, phone, phone2, email, date_of_birth, profession, reference, dnd, notes, archived, version FROM students ORDER BY name COLLATE NOCASE, id"),
      db.prepare("SELECT id, student_id, course_id, class_id, type, certificate_no, crm_updated, notes, version FROM attendance ORDER BY id"),
    ]);
    return json({ courses: courses.results, classes: classes.results, students: students.results, attendance: attendance.results });
  } catch (error) {
    console.error("Could not load the student data.", error);
    return json({ error: "Could not load the student data. Check that students-schema.sql has been run." }, 500);
  }
}

export async function onRequestPost({ request, env, data }) {
  const refused = checkAccess(env, data);
  return refused || runAction(ACTIONS, request, env, data);
}

/** Runs body.action from the given list. Also used by class-accounts.js. */
export async function runAction(actions, request, env, data) {
  // Another website cannot send this content type with the visitor's sign-in.
  if (!(request.headers.get("content-type") || "").includes("application/json")) return json({ error: "Invalid request." }, 415);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON." }, 400); }
  if (!body || typeof body !== "object" || !Object.hasOwn(actions, body.action)) return json({ error: "Unknown action." }, 400);
  try {
    return await actions[body.action](env.STUDENT_DB, body, data.userEmail, env);
  } catch (error) {
    if (error instanceof Refusal) return json({ error: error.message, ...error.extra }, error.status);
    if (/UNIQUE constraint/i.test(String(error?.message))) return json({ error: "That is already recorded. Reload the page to see it." }, 409);
    console.error(`Student action ${body.action} failed.`, error);
    return json({ error: "Could not save. Reload the page and look before trying again." }, 500);
  }
}

// ---------- Students ----------

export async function saveStudent(db, body, who) {
  const input = body.student ?? {};
  const student = {
    name: properName(clean(input.name, 120)),
    phone: toPhone(input.phone, "phone number"),
    phone2: toPhone(input.phone2, "second phone number"),
    email: clean(input.email, 160).toLowerCase(),
    date_of_birth: toDate(input.date_of_birth, "date of birth"),
    profession: clean(input.profession, 120),
    reference: properTitle(clean(input.reference, 120)),
    dnd: input.dnd ? 1 : 0,
    notes: cleanNotes(input.notes),
  };
  if (student.name.length < 2) throw new Refusal("Enter the student's name.");
  if (student.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(student.email)) throw new Refusal("Check the email address.");
  if (student.date_of_birth > today()) throw new Refusal("The date of birth is in the future.");
  if (student.phone2 && student.phone2 === student.phone) student.phone2 = "";

  const before = body.id ? await find(db, "students", body.id) : null;
  const identityChanged = !before || ["name", "phone", "phone2"].some((key) => before[key] !== student[key]);
  if (identityChanged && body.allowDuplicate !== true) {
    const { results } = await db.prepare(
      `SELECT id, name, phone, phone2, archived FROM students
       WHERE id <> ?1 AND (name = ?2 COLLATE NOCASE OR (?3 <> '' AND ?3 IN (phone, phone2)) OR (?4 <> '' AND ?4 IN (phone, phone2)))
       ORDER BY id LIMIT 10`
    ).bind(before?.id ?? 0, student.name, student.phone, student.phone2).all();
    if (results.length) throw new Refusal("This student may already be saved.", 409, { duplicates: results });
  }
  if (before) return update(db, "students", before, body.version, student, who, { student: before.id });
  return insert(db, "students", student, who);
}

async function archiveStudent(db, body, who) {
  const before = await find(db, "students", body.id);
  return update(db, "students", before, body.version, { archived: body.archived ? 1 : 0 }, who, { student: before.id });
}

// ---------- Classes and courses ----------

export async function saveClass(db, body, who) {
  const input = body.class ?? {};
  const item = {
    course_id: toId(input.course_id),
    start_date: toDate(input.start_date, "start date"),
    end_date: toDate(input.end_date, "end date"),
    crm_date: toDate(input.crm_date, "CRM class date"),
    trainer: properName(clean(input.trainer, 120)),
    place: properTitle(clean(input.place, 120)),
    notes: cleanNotes(input.notes),
  };
  if (!item.course_id) throw new Refusal("Choose the course.");
  if (!item.start_date) throw new Refusal("Enter the start date.");
  if (!item.end_date) item.end_date = item.start_date;
  if (item.end_date < item.start_date) throw new Refusal("The end date is before the start date.");
  await find(db, "courses", item.course_id);

  const before = body.id ? await find(db, "classes", body.id) : null;
  if (before && before.course_id !== item.course_id && await countAttendance(db, before.id)) {
    throw new Refusal("This class already has students, so its course cannot be changed. Remove the students first, or add a new class.");
  }
  if (body.allowDuplicate !== true && (!before || before.start_date !== item.start_date || before.course_id !== item.course_id)) {
    const same = await db.prepare("SELECT id FROM classes WHERE course_id = ? AND start_date = ? AND id <> ? LIMIT 1")
      .bind(item.course_id, item.start_date, before?.id ?? 0).first();
    if (same) throw new Refusal("A class for this course with this start date is already saved.", 409, { duplicateClass: same.id });
  }
  if (before) return update(db, "classes", before, body.version, item, who, { class: before.id });
  return insert(db, "classes", item, who);
}

async function deleteClass(db, body, who) {
  const before = await find(db, "classes", body.id);
  if (await countAttendance(db, before.id)) throw new Refusal("This class has students. Remove them from the class before deleting it.");
  return remove(db, "classes", before, body.version, who, { class: before.id });
}

async function addCourse(db, body, who) {
  const name = properTitle(clean(body.name, 120));
  if (name.length < 2) throw new Refusal("Enter the course name.");
  const existing = await db.prepare("SELECT id FROM courses WHERE name = ?").bind(name).first();
  if (existing) return json({ ok: true, id: existing.id });
  const [added] = await db.batch([
    db.prepare("INSERT INTO courses (name) VALUES (?)").bind(name),
    logInsert(db, "courses", { name }, who),
  ]);
  return json({ ok: true, id: added.meta.last_row_id });
}

// ---------- Attendance ----------

/** Adds students to a class, or records one course for a student when the class is not known. */
export async function addAttendance(db, body, who) {
  const klass = body.classId ? await find(db, "classes", body.classId) : null;
  const courseId = klass ? klass.course_id : (await find(db, "courses", body.courseId)).id;
  const items = Array.isArray(body.items) ? body.items : [];
  const wanted = new Map(items.map((item) => [toId(item?.studentId), item?.type === "reviewer" ? "reviewer" : "fresher"]));
  if (!wanted.size || wanted.has(0)) throw new Refusal("Choose at least one student.");
  if (wanted.size > MAX_ADD) throw new Refusal(`Add at most ${MAX_ADD} students at a time.`);

  const ids = JSON.stringify([...wanted.keys()]);
  const known = await db.prepare("SELECT COUNT(*) AS n FROM students WHERE archived = 0 AND id IN (SELECT value FROM json_each(?))").bind(ids).first();
  if (known.n !== wanted.size) throw new Refusal("One of the students is archived or no longer exists. Reload the page.", 409);
  // "IS" also matches NULL, which is how a course without a known class is stored.
  const { results: already } = await db.prepare(
    "SELECT student_id FROM attendance WHERE class_id IS ?1 AND course_id = ?2 AND student_id IN (SELECT value FROM json_each(?3))"
  ).bind(klass?.id ?? null, courseId, ids).all();
  for (const row of already) wanted.delete(row.student_id);
  if (!wanted.size) throw new Refusal(klass ? "Already in this class." : "This course is already recorded without a class date.", 409);

  const rows = JSON.stringify([...wanted].map(([id, type]) => ({ id, type })));
  const now = new Date().toISOString();
  await db.batch([
    db.prepare(
      `INSERT INTO attendance (student_id, course_id, class_id, type, updated_at, updated_by)
       SELECT json_extract(value, '$.id'), ?1, ?2, json_extract(value, '$.type'), ?3, ?4 FROM json_each(?5)`
    ).bind(courseId, klass?.id ?? null, now, who, rows),
    db.prepare(
      `INSERT INTO change_log (changed_at, changed_by, action, record_type, record_id, student_id, class_id, details)
       SELECT ?1, ?2, 'added', 'attendance', id, student_id, class_id, json_object('course_id', course_id, 'class_id', class_id, 'type', type)
       FROM attendance WHERE class_id IS ?3 AND course_id = ?4 AND student_id IN (SELECT json_extract(value, '$.id') FROM json_each(?5))`
    ).bind(now, who, klass?.id ?? null, courseId, rows),
  ]);
  return json({ ok: true, added: wanted.size });
}

async function updateAttendance(db, body, who) {
  const before = await find(db, "attendance", body.id);
  const input = body.attendance ?? {}, changes = {};
  if ("type" in input) {
    if (!["fresher", "reviewer"].includes(input.type)) throw new Refusal("Choose fresher or reviewer.");
    changes.type = input.type;
  }
  if ("certificate_no" in input) changes.certificate_no = clean(input.certificate_no, 60);
  if ("crm_updated" in input) changes.crm_updated = input.crm_updated ? 1 : 0;
  if ("notes" in input) changes.notes = cleanNotes(input.notes);
  if ("class_id" in input) {
    const klass = await find(db, "classes", input.class_id);
    if (klass.course_id !== before.course_id) throw new Refusal("That class is for a different course.");
    changes.class_id = klass.id;
  }
  return update(db, "attendance", before, body.version, changes, who, { student: before.student_id, class: changes.class_id ?? before.class_id });
}

export async function removeAttendance(db, body, who) {
  const before = await find(db, "attendance", body.id);
  // Payments must never vanish with the student's place in the class.
  const paid = await db.prepare("SELECT 1 FROM payments WHERE attendance_id = ? LIMIT 1").bind(before.id).first();
  if (paid) throw new Refusal("Payments are recorded for this student in this class. Open Class Accounts and make the change there.");
  return remove(db, "attendance", before, body.version, who, { student: before.student_id, class: before.class_id });
}

// ---------- One-time import of old records (students.html#import), admins only ----------

/**
 * The file holds a name and three lists. Each list is a string of JSON that goes to the database in one
 * piece, so that a large file needs little work here. "n" numbers students and classes inside the file;
 * attendance points to them as "s" and "c". Everything is saved together, or nothing is.
 */
async function importRecords(db, body, who) {
  if (!isAdmin(who)) throw new Refusal("Only the admin can import records.", 403);
  const name = clean(body.name, 80), lists = [body.students, body.classes, body.attendance];
  if (!name || lists.some((list) => typeof list !== "string" || !list.startsWith("[") || list.length > 1900000)) throw new Refusal("This is not a student import file.");
  const proper = (list, rules) => JSON.stringify(JSON.parse(list).map((row) => {
    for (const [key, rule] of Object.entries(rules)) row[key] = rule(clean(row[key], 120));
    return row;
  }));
  try {
    lists[0] = proper(lists[0], { name: properName, reference: properTitle });
    lists[1] = proper(lists[1], { trainer: properName });
  } catch { throw new Refusal("This is not a student import file."); }
  if (await db.prepare("SELECT 1 FROM change_log WHERE action = 'imported' AND details = ?").bind(JSON.stringify({ name })).first()) {
    throw new Refusal("This file has already been imported.", 409);
  }
  const { results: same } = await db.prepare(
    `SELECT DISTINCT s.name FROM students s JOIN json_each(?) j ON s.name = json_extract(j.value, '$.name') COLLATE NOCASE OR (s.phone <> '' AND s.phone = json_extract(j.value, '$.phone'))
     WHERE s.archived = 0 LIMIT 5`
  ).bind(lists[0]).all();
  if (same.length) throw new Refusal(`Nothing was imported, because some students are already saved: ${same.map((row) => row.name).join(", ")}. Archive them first if they were only a test.`, 409);

  const [students, classes] = (await db.batch([
    db.prepare("SELECT COALESCE(MAX(id), 0) AS last FROM students"),
    db.prepare("SELECT COALESCE(MAX(id), 0) AS last FROM classes"),
  ])).map((answer) => answer.results[0].last);
  const now = new Date().toISOString(), get = (key) => `json_extract(value, '$.${key}')`;
  const course = `(SELECT id FROM courses WHERE name = ${get("course")})`; // an unknown course stops the import
  const saved = await db.batch([
    db.prepare(
      `INSERT INTO students (id, name, phone, phone2, email, date_of_birth, profession, reference, dnd, notes, updated_at, updated_by)
       SELECT ?1 + ${["n", "name", "phone", "phone2", "email", "date_of_birth", "profession", "reference", "dnd", "notes"].map(get).join(", ")}, ?2, ?3 FROM json_each(?4)`
    ).bind(students, now, who, lists[0]),
    db.prepare(
      `INSERT INTO classes (id, course_id, start_date, end_date, crm_date, trainer, notes, updated_at, updated_by)
       SELECT ?1 + ${get("n")}, ${course}, ${["start_date", "end_date", "crm_date", "trainer", "notes"].map(get).join(", ")}, ?2, ?3 FROM json_each(?4)`
    ).bind(classes, now, who, lists[1]),
    db.prepare(
      `INSERT INTO attendance (student_id, class_id, course_id, type, certificate_no, crm_updated, notes, updated_at, updated_by)
       SELECT ?1 + ${get("s")}, ?2 + ${get("c")}, ${course}, ${["type", "certificate_no", "crm_updated", "notes"].map(get).join(", ")}, ?3, ?4 FROM json_each(?5)`
    ).bind(students, classes, now, who, lists[2]),
    db.prepare("INSERT INTO change_log (changed_at, changed_by, action, record_type, record_id, details) VALUES (?, ?, 'imported', 'import', 0, ?)").bind(now, who, JSON.stringify({ name })),
  ]);
  return json({ ok: true, students: saved[0].meta.changes, classes: saved[1].meta.changes, attendance: saved[2].meta.changes });
}

// ---------- Writing: every change and its change_log row are saved together, or not at all ----------
// Table and column names below only ever come from this file, never from the request.

export async function insert(db, table, values, who, about = {}) {
  const row = { ...values, updated_at: new Date().toISOString(), updated_by: who };
  const columns = Object.keys(row);
  const [added] = await db.batch([
    db.prepare(`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).bind(...Object.values(row)),
    logInsert(db, table, values, who, about),
  ]);
  return json({ ok: true, id: added.meta.last_row_id, version: 1 });
}

export function logInsert(db, table, values, who, about = {}) {
  return db.prepare(
    `INSERT INTO change_log (changed_at, changed_by, action, record_type, record_id, student_id, class_id, details)
     SELECT ?1, ?2, 'added', ?3, last_insert_rowid(), CASE ?3 WHEN 'students' THEN last_insert_rowid() ELSE ?5 END, CASE ?3 WHEN 'classes' THEN last_insert_rowid() ELSE ?6 END, ?4`
  ).bind(new Date().toISOString(), who, table, JSON.stringify(values), about.student ?? null, about.class ?? null);
}

export async function update(db, table, before, version, values, who, about) {
  if (before.version !== Number(version)) throw new Refusal(STALE, 409, { stale: true });
  const changed = Object.keys(values).filter((key) => values[key] !== before[key]);
  if (!changed.length) return json({ ok: true, id: before.id, version: before.version });
  const details = Object.fromEntries(changed.map((key) => [key, [before[key], values[key]]]));
  const now = new Date().toISOString();
  const [result] = await db.batch([
    db.prepare(`UPDATE ${table} SET ${changed.map((key) => `${key} = ?`).join(", ")}, version = version + 1, updated_at = ?, updated_by = ? WHERE id = ? AND version = ?`)
      .bind(...changed.map((key) => values[key]), now, who, before.id, before.version),
    logIfChanged(db, now, who, "changed", table, before.id, about, details),
  ]);
  if (!result.meta.changes) throw new Refusal(STALE, 409, { stale: true });
  return json({ ok: true, id: before.id, version: before.version + 1 });
}

export async function remove(db, table, before, version, who, about) {
  if (before.version !== Number(version)) throw new Refusal(STALE, 409, { stale: true });
  const [result] = await db.batch([
    db.prepare(`DELETE FROM ${table} WHERE id = ? AND version = ?`).bind(before.id, before.version),
    logIfChanged(db, new Date().toISOString(), who, "removed", table, before.id, about, before),
  ]);
  if (!result.meta.changes) throw new Refusal(STALE, 409, { stale: true });
  return json({ ok: true });
}

/** changes() is the number of rows the statement just before this one touched. */
function logIfChanged(db, now, who, action, table, id, about, details) {
  return db.prepare(
    `INSERT INTO change_log (changed_at, changed_by, action, record_type, record_id, student_id, class_id, details)
     SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() > 0`
  ).bind(now, who, action, table, id, about.student ?? null, about.class ?? null, JSON.stringify(details));
}

export async function find(db, table, value) {
  const id = toId(value);
  const row = id ? await db.prepare(`SELECT * FROM ${table} WHERE id = ?`).bind(id).first() : null;
  if (!row) throw new Refusal("That record no longer exists. Reload the page.", 404);
  return row;
}

async function countAttendance(db, classId) {
  return (await db.prepare("SELECT COUNT(*) AS n FROM attendance WHERE class_id = ?").bind(classId).first()).n;
}

// ---------- Checking what was typed ----------

export class Refusal extends Error {
  constructor(message, status = 400, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

function checkAccess(env, data) {
  if (!data.userEmail) return json({ error: "Sign in through Cloudflare Access." }, 401);
  if (!canUseStudents(data.userEmail)) return json({ error: `${data.userEmail} is not allowed to see student records.` }, 403);
  if (!env.STUDENT_DB) return json({ error: "The student database is not connected yet. Add the STUDENT_DB binding in Cloudflare Pages." }, 503);
  return null;
}

export function toId(value) { const id = Number(value); return Number.isSafeInteger(id) && id > 0 ? id : 0; }
export function today() { return new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10); } // Indian date
export function clean(value, max) { return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : ""; }
export function cleanNotes(value) { return typeof value === "string" ? value.trim().slice(0, 1000) : ""; }

/** Indian mobile numbers are kept as 10 digits, however typed; numbers from abroad keep a leading +. */
export function toPhone(value, label) {
  const typed = String(value ?? "").trim();
  if (!typed) return "";
  let digits = typed.replace(/[\s().-]/g, "");
  if (!/^\+?\d{7,15}$/.test(digits)) throw new Refusal(`Check the ${label}. Enter one number only.`);
  digits = digits.replace(/^(?:\+91|0091|91|0)(?=[6-9]\d{9}$)/, "");
  return digits;
}

export function toDate(value, label) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const date = new Date(`${text}T00:00:00Z`);
  if (!/^(19|20)\d{2}-\d{2}-\d{2}$/.test(text) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) throw new Refusal(`Check the ${label}.`);
  return text;
}

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
