// Behaviour of students.html. All records come from /api/students in one go, so searching and
// filtering happen in this browser and no name or phone number is ever put in a web address.
(() => {
  'use strict';
  const { el, option, simple, code, showDate, classDates, classLabel, toast, message, busy, longDate, matchStudent, whenSignedIn } = Records;
  const api = (body, query) => Records.api("/api/students", body, query);
  const $ = (id) => document.getElementById(id);
  const PAGE = 100;
  const CRM_FROM = '2025-11-01'; // when the centre began; CRM updates were not noted for earlier classes
  let data = null;
  let studentById = new Map(), classById = new Map(), courseName = new Map();
  let attendanceByStudent = new Map(), attendanceByClass = new Map();
  let shown = PAGE, openStudent = null, openClass = null, addToClass = null;
  // The version the form was filled from. It stays put when the lists refresh, so an old form can never overwrite a newer edit.
  let studentVersion, classVersion;
  const picked = new Set();

  const attendanceOf = (studentId) => attendanceByStudent.get(studentId) || [];
  const rosterOf = (classId) => attendanceByClass.get(classId) || [];
  // ---------- Loading ----------
  async function load() {
    data = await api();
    studentById = new Map(data.students.map((row) => [row.id, row]));
    classById = new Map(data.classes.map((row) => [row.id, row]));
    courseName = new Map(data.courses.map((row) => [row.id, row.name]));
    attendanceByStudent = Map.groupBy ? Map.groupBy(data.attendance, (row) => row.student_id) : group(data.attendance, 'student_id');
    attendanceByClass = Map.groupBy ? Map.groupBy(data.attendance, (row) => row.class_id) : group(data.attendance, 'class_id');
    for (const student of data.students) {
      student.find = simple(`${student.name} ${student.phone} ${student.phone2} ${code(student.id)}`);
      student.done = new Set(attendanceOf(student.id)
        .filter((row) => !(classById.get(row.class_id)?.start_date > longDate())) // enrolled for a class still to come
        .map((row) => row.course_id));
    }
    fillCourses($('hasDone'), 'Any course');
    fillCourses($('notDone'), 'Any course');
    fillCourses($('classCourse'), 'All courses');
    const distinct = (key) => [...new Set(data.classes.map((row) => row[key]).filter(Boolean))].sort().map((text) => option(text, text));
    $('trainers').replaceChildren(...distinct('trainer'));
    $('places').replaceChildren(...distinct('place'));
    renderStudents();
    renderClasses();
  }
  function group(rows, key) {
    const groups = new Map();
    for (const row of rows) groups.has(row[key]) ? groups.get(row[key]).push(row) : groups.set(row[key], [row]);
    return groups;
  }
  function fillCourses(select, first) {
    const before = select.value;
    select.replaceChildren(option('', first), ...data.courses.map((row) => option(row.id, row.name)));
    select.value = before;
    if (select.selectedIndex < 0) select.value = '';
  }

  whenSignedIn(load, () => {
    data = null;
    $('studentRows').replaceChildren();
    $('classRows').replaceChildren();
  });

  // ---------- Tabs ----------
  function selectTab(name) {
    for (const tab of ['students', 'classes']) {
      $(tab + 'Tab').setAttribute('aria-selected', String(tab === name));
      $(tab + 'Panel').hidden = tab !== name;
    }
  }
  $('studentsTab').onclick = () => selectTab('students');
  $('classesTab').onclick = () => selectTab('classes');

  // ---------- Student list ----------
  function filteredStudents() {
    const text = simple($('search').value), has = Number($('hasDone').value), not = Number($('notDone').value), show = $('show').value;
    return data.students.filter((student) =>
      Boolean(student.archived) === (show === 'archived') &&
      (show !== 'contact' || !student.dnd) && (show !== 'dnd' || student.dnd) &&
      (!has || student.done.has(has)) && (!not || !student.done.has(not)) && matchStudent(student, text));
  }
  function doneNames(student) { return data.courses.filter((course) => student.done.has(course.id)).map((course) => course.name); }
  function nameCell(student) {
    return el('td', {}, el('button', { type: 'button', className: 'link', onclick: () => showStudent(student.id) }, student.name),
      student.dnd ? el('span', { className: 'tag warn' }, 'DND') : null,
      student.archived ? el('span', { className: 'tag' }, 'Archived') : null);
  }
  function renderStudents() {
    const found = filteredStudents();
    $('studentCount').textContent = `${found.length} student${found.length === 1 ? '' : 's'}`;
    $('studentRows').replaceChildren(...found.slice(0, shown).map((student) => el('tr', {},
      el('td', { className: 'nowrap' }, code(student.id)), nameCell(student),
      el('td', { className: 'nowrap' }, student.phone || '–'),
      el('td', {}, ...doneNames(student).map((name) => el('span', { className: 'tag' }, name))))));
    $('noStudents').hidden = found.length > 0;
    $('noStudents').textContent = data.students.length ? 'No student matches these filters.' : 'No students saved yet. Use Add student to begin.';
    $('moreStudents').hidden = found.length <= shown;
    $('exportList').disabled = !found.length;
  }
  for (const id of ['search', 'hasDone', 'notDone', 'show']) $(id).addEventListener('input', () => { shown = PAGE; renderStudents(); });
  $('moreStudents').onclick = () => { shown += PAGE; renderStudents(); };
  $('newStudent').onclick = () => showStudent(null);

  // ---------- One student ----------
  const studentDialog = $('studentDialog'), studentForm = $('studentForm');
  const STUDENT_FIELDS = ['name', 'phone', 'phone2', 'email', 'date_of_birth', 'profession', 'reference', 'notes'];

  function showStudent(id, startName = '') {
    openStudent = id ? studentById.get(id) : null;
    studentVersion = openStudent?.version;
    message(studentDialog);
    for (const field of STUDENT_FIELDS) studentForm.elements[field].value = openStudent?.[field] ?? '';
    studentForm.elements.dnd.checked = Boolean(openStudent?.dnd);
    if (!openStudent) studentForm.elements.name.value = startName;
    $('history').replaceChildren();
    renderStudentExtras();
    markClean(studentDialog);
    if (!studentDialog.open) studentDialog.showModal();
    studentDialog.scrollTop = 0;
  }
  function renderStudentExtras() {
    const student = openStudent;
    $('studentTitle').textContent = student ? `${student.name} · ${code(student.id)}` : addToClass ? 'New student for this class' : 'New student';
    $('studentMore').hidden = !student;
    $('archiveStudent').hidden = !student;
    if (!student) return;
    $('archiveStudent').textContent = student.archived ? 'Bring back from archive' : 'Archive student';
    $('addCourseRow').hidden = Boolean(student.archived);
    const rows = attendanceOf(student.id).map((row) => ({ row, item: classById.get(row.class_id) }))
      .sort((a, b) => (a.item?.start_date || '').localeCompare(b.item?.start_date || ''));
    $('studentCourses').replaceChildren(rows.length ? el('table', {},
      el('thead', {}, el('tr', {}, ...['Course', 'Class', 'Type', 'Certificate no.', 'In CRM', ''].map((text) => el('th', {}, text)))),
      el('tbody', {}, ...rows.map(({ row, item }) => el('tr', {},
        el('td', {}, courseName.get(row.course_id), row.notes ? el('div', { className: 'help' }, row.notes) : null),
        el('td', {}, item ? el('button', { type: 'button', className: 'link', onclick: () => { studentDialog.close(); if (!studentDialog.open) showClass(item.id); } }, classLabel(item)) : classPicker(row)),
        ...recordCells(row, studentDialog)))))
      : el('p', { className: 'empty' }, 'No courses recorded yet.'));
    $('addCourseId').replaceChildren(...data.courses.map((row) => option(row.id, row.name)));
    fillClassChoices();
  }
  /** Lets an old "Done, date not known" record be linked to its class later. */
  function classPicker(row) {
    const choices = data.classes.filter((item) => item.course_id === row.course_id);
    if (!choices.length) return 'Date not known';
    const select = el('select', { ariaLabel: 'Class' }, option('', 'Date not known'), ...choices.map((item) => option(item.id, classLabel(item))));
    select.onchange = () => saveRecord(row, { class_id: Number(select.value) }, studentDialog, true);
    return select;
  }
  function fillClassChoices() {
    const courseId = Number($('addCourseId').value);
    $('addClassId').replaceChildren(...data.classes.filter((item) => item.course_id === courseId).map((item) => option(item.id, classLabel(item))), option('', 'Date not known'));
  }
  $('addCourseId').onchange = fillClassChoices;

  /** The type, certificate, CRM and remove cells, used in both dialogs. */
  function recordCells(row, dialog) {
    const type = el('select', { ariaLabel: 'Fresher or reviewer' }, option('fresher', 'Fresher'), option('reviewer', 'Reviewer'));
    type.value = row.type;
    type.onchange = () => saveRecord(row, { type: type.value }, dialog);
    const certificate = el('input', { value: row.certificate_no, maxLength: 60, ariaLabel: 'Certificate number', autocomplete: 'off' });
    certificate.onchange = () => saveRecord(row, { certificate_no: certificate.value }, dialog);
    const crm = el('input', { type: 'checkbox', checked: Boolean(row.crm_updated), ariaLabel: 'Updated in CRM' });
    crm.onchange = () => saveRecord(row, { crm_updated: crm.checked }, dialog);
    const removeButton = el('button', { type: 'button', className: 'danger small' }, 'Remove');
    removeButton.onclick = () => {
      if (!confirm(`Remove ${studentById.get(row.student_id).name} from ${courseName.get(row.course_id)}? The change history keeps a record of it.`)) return;
      busy(removeButton, async () => {
        try {
          await row.saving;
          await api({ action: 'removeAttendance', id: row.id, version: row.version });
          await refresh();
          toast('Removed');
        } catch (error) { message(dialog, error.message); }
      });
    };
    return [type, certificate, crm, removeButton].map((node) => el('td', {}, node));
  }
  /** Changes to one row are sent one after another, because each needs the version the last one made. */
  function saveRecord(row, changes, dialog, redraw = false) {
    row.saving = (row.saving || Promise.resolve()).then(async () => {
      try {
        const result = await api({ action: 'updateAttendance', id: row.id, version: row.version, attendance: changes });
        Object.assign(row, changes, { version: result.version });
        message(dialog);
        toast('Saved');
        if (redraw) await refresh(); else renderClasses();
      } catch (error) { await refresh().catch(() => {}); message(dialog, error.message); }
    });
    return row.saving;
  }

  /** Loads everything again and redraws whatever is open, keeping text typed in the forms. */
  async function refresh() {
    await load();
    if (openStudent) { openStudent = studentById.get(openStudent.id); renderStudentExtras(); }
    if (openClass) { openClass = classById.get(openClass.id); renderClassExtras(); }
  }

  studentForm.addEventListener('submit', (event) => { event.preventDefault(); saveStudent(false); });
  function saveStudent(allowDuplicate) {
    const student = Object.fromEntries(STUDENT_FIELDS.map((field) => [field, studentForm.elements[field].value]));
    student.dnd = studentForm.elements.dnd.checked;
    return busy(studentForm.querySelector('[type=submit]'), async () => {
      message(studentDialog);
      try {
        const result = await api({ action: 'saveStudent', id: openStudent?.id, version: studentVersion, student, allowDuplicate });
        const joining = !openStudent && addToClass;
        await refresh();
        if (joining) return await joinClass(result.id, joining);
        const history = [...$('history').children];
        showStudent(result.id);
        $('history').replaceChildren(...history);
        toast('Student saved');
      } catch (error) {
        if (error.result?.duplicates) showDuplicates(error.result.duplicates);
        else message(studentDialog, error.message);
      }
    });
  }
  function showDuplicates(duplicates) {
    const anyway = el('button', { type: 'button', className: 'small', onclick: () => saveStudent(true) }, 'This is a different person, save anyway');
    const box = message(studentDialog, el('p', {}, 'The same name or phone number is already saved. Nothing has been saved yet.'),
      ...duplicates.map((row) => el('p', {}, el('button', {
        type: 'button', className: 'link',
        onclick: () => { const joining = addToClass; if (joining) joinClass(row.id, joining); else showStudent(row.id); },
      }, `${addToClass ? 'Add' : 'Open'} ${row.name} · ${code(row.id)}`), ` ${[row.phone, row.phone2].filter(Boolean).join(', ') || 'no phone'}${row.archived ? ' (archived)' : ''}`)), anyway);
    box.classList.add('notice');
  }
  async function joinClass(studentId, classId) {
    try {
      await api({ action: 'addAttendance', classId, items: [{ studentId, type: usualType(studentId, classById.get(classId).course_id) }] });
      markClean(studentDialog);
      studentDialog.close();
      await refresh();
      toast('Added to the class');
    } catch (error) {
      if (studentById.has(studentId)) showStudent(studentId); // already saved: a second Save must not make a copy
      message(studentDialog, `Not added to the class: ${error.message}`);
    }
  }
  $('archiveStudent').onclick = () => {
    const archived = !openStudent.archived;
    if (archived && !confirm(`Archive ${openStudent.name}? The record is kept and can be brought back at any time.`)) return;
    busy($('archiveStudent'), async () => {
      try {
        studentVersion = (await api({ action: 'archiveStudent', id: openStudent.id, version: studentVersion, archived })).version;
        await refresh();
        toast(archived ? 'Archived' : 'Brought back');
      } catch (error) { message(studentDialog, error.message); }
    });
  };

  /** Someone who has already done the course is usually a reviewer. */
  function usualType(studentId, courseId) { return studentById.get(studentId)?.done.has(courseId) ? 'reviewer' : 'fresher'; }
  $('addCourseButton').onclick = () => busy($('addCourseButton'), async () => {
    const courseId = Number($('addCourseId').value), classId = Number($('addClassId').value) || null;
    try {
      message(studentDialog);
      await api({ action: 'addAttendance', courseId, classId, items: [{ studentId: openStudent.id, type: usualType(openStudent.id, courseId) }] });
      await refresh();
      toast('Course added');
    } catch (error) { message(studentDialog, error.message); }
  });

  const FIELD_NAMES = { name: 'name', phone: 'phone', phone2: 'second phone', email: 'email', date_of_birth: 'date of birth', profession: 'profession', reference: 'reference', dnd: 'DND', notes: 'notes', archived: 'archived', type: 'type', certificate_no: 'certificate', crm_updated: 'in CRM', class_id: 'class' };
  function describeChange(entry) {
    const value = (key, item) => key === 'class_id' ? (classById.has(item) ? classLabel(classById.get(item)) : 'no date')
      : ['dnd', 'archived', 'crm_updated'].includes(key) ? (item ? 'yes' : 'no') : item === '' || item === null ? 'blank' : `“${item}”`;
    const course = courseName.get(entry.details.course_id);
    if (entry.action === 'added') return entry.record_type === 'students' ? 'Student added' : `${course} added`;
    if (entry.action === 'removed') return `${course} removed`;
    return Object.entries(entry.details).map(([key, [from, to]]) => `${FIELD_NAMES[key] || key}: ${value(key, from)} → ${value(key, to)}`).join('; ');
  }
  $('historyButton').onclick = () => busy($('historyButton'), async () => {
    const id = openStudent.id;
    try {
      const { history } = await api(null, '?history=' + id);
      if (openStudent?.id !== id) return;
      $('history').replaceChildren(...history.map((entry) => el('li', {}, describeChange(entry), el('div', { className: 'help' },
        `${new Date(entry.changed_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} · ${entry.changed_by}`))));
      if (!history.length) $('history').replaceChildren(el('li', {}, 'No changes recorded.'));
    } catch (error) { message(studentDialog, error.message); }
  });

  // ---------- Class list ----------
  function renderClasses() {
    const text = simple($('classSearch').value), course = Number($('classCourse').value);
    const found = data.classes.filter((item) => (!course || item.course_id === course) &&
      text.split(' ').every((word) => simple(`${classLabel(item)} ${showDate(item.start_date)} ${courseName.get(item.course_id)}`).includes(word)));
    $('classCount').textContent = `${found.length} class${found.length === 1 ? '' : 'es'}`;
    $('classRows').replaceChildren(...found.map((item) => {
      const roster = rosterOf(item.id), pending = roster.filter((row) => !row.crm_updated).length;
      return el('tr', {},
        el('td', { className: 'nowrap' }, el('button', { type: 'button', className: 'link', onclick: () => showClass(item.id) }, classDates(item))),
        el('td', {}, courseName.get(item.course_id)), el('td', {}, item.trainer || '–'), el('td', {}, item.place || '–'), el('td', {}, String(roster.length)),
        el('td', { className: 'nowrap' }, !roster.length || item.start_date < CRM_FROM ? '–' : pending ? el('span', { className: 'tag warn' }, `${pending} not updated`) : 'All updated'));
    }));
    $('noClasses').hidden = found.length > 0;
    $('noClasses').textContent = data.classes.length ? 'No class matches these filters.' : 'No classes saved yet. Use Add class to begin.';
  }
  for (const id of ['classSearch', 'classCourse']) $(id).addEventListener('input', renderClasses);
  $('newClass').onclick = () => showClass(null);

  // ---------- One class ----------
  const classDialog = $('classDialog'), classForm = $('classForm');
  const CLASS_FIELDS = ['course_id', 'start_date', 'end_date', 'crm_date', 'trainer', 'place', 'notes'];
  const NEW_COURSE = 'new';

  function fillClassCourse(value) {
    const select = classForm.elements.course_id;
    select.replaceChildren(option('', 'Choose the course'), ...data.courses.map((row) => option(row.id, row.name)), option(NEW_COURSE, 'Add a new course…'));
    select.value = String(value || '');
  }
  function showClass(id) {
    openClass = id ? classById.get(id) : null;
    classVersion = openClass?.version;
    picked.clear();
    $('pickSearch').value = '';
    message(classDialog);
    fillClassCourse(openClass?.course_id);
    for (const field of CLASS_FIELDS.slice(1)) classForm.elements[field].value = openClass?.[field] ?? '';
    renderClassExtras();
    markClean(classDialog);
    if (!classDialog.open) classDialog.showModal();
    classDialog.scrollTop = 0;
  }
  function renderClassExtras() {
    const item = openClass;
    $('classTitle').textContent = item ? `${courseName.get(item.course_id)} · ${classDates(item)}` : 'New class';
    $('classMore').hidden = !item;
    if (!item) { $('deleteClass').hidden = true; return; }
    const roster = rosterOf(item.id).map((row) => ({ row, student: studentById.get(row.student_id) })).sort((a, b) => a.student.name.localeCompare(b.student.name));
    $('deleteClass').hidden = roster.length > 0;
    $('rosterTitle').textContent = `Students in this class (${roster.length})`;
    $('roster').replaceChildren(roster.length ? el('table', {},
      el('thead', {}, el('tr', {}, ...['Name', 'Phone', 'Type', 'Certificate no.', 'In CRM', ''].map((text) => el('th', {}, text)))),
      el('tbody', {}, ...roster.map(({ row, student }) => el('tr', {}, nameCell(student), el('td', { className: 'nowrap' }, student.phone || '–'), ...recordCells(row, classDialog)))))
      : el('p', { className: 'empty' }, 'No students added yet.'));
    renderPick();
  }
  function renderPick() {
    const here = new Set(rosterOf(openClass.id).map((row) => row.student_id)), text = simple($('pickSearch').value);
    for (const id of picked) if (here.has(id)) picked.delete(id);
    const free = data.students.filter((student) => !student.archived && !here.has(student.id));
    // Ticked students stay in view while searching for the next one.
    const list = [...free.filter((student) => picked.has(student.id)), ...(text ? free.filter((student) => !picked.has(student.id) && matchStudent(student, text)).slice(0, 40) : [])];
    $('pickList').hidden = !list.length && !text;
    $('pickList').replaceChildren(...list.map((student) => {
      const box = el('input', { type: 'checkbox', checked: picked.has(student.id) });
      box.onchange = () => { box.checked ? picked.add(student.id) : picked.delete(student.id); updatePicked(); };
      return el('label', {}, box, `${student.name} · ${student.phone || 'no phone'}`, student.done.has(openClass.course_id) ? el('span', { className: 'tag' }, 'Done before: reviewer') : null);
    }));
    if (!list.length && text) $('pickList').append(el('p', { className: 'empty' }, 'No saved student matches. Use Add a new student.'));
    updatePicked();
  }
  function updatePicked() {
    $('addPicked').disabled = !picked.size;
    $('addPicked').textContent = picked.size ? `Add ${picked.size} selected` : 'Add selected';
  }
  $('pickSearch').addEventListener('input', renderPick);
  $('addPicked').onclick = async () => {
    $('addPicked').disabled = true;
    try {
      message(classDialog);
      const items = [...picked].map((studentId) => ({ studentId, type: usualType(studentId, openClass.course_id) }));
      const result = await api({ action: 'addAttendance', classId: openClass.id, items });
      picked.clear();
      $('pickSearch').value = '';
      await refresh();
      toast(`${result.added} student${result.added === 1 ? '' : 's'} added`);
    } catch (error) { message(classDialog, error.message); updatePicked(); }
  };
  $('newForClass').onclick = () => {
    const typed = $('pickSearch').value.trim();
    addToClass = openClass.id;
    showStudent(null, /\d/.test(typed) ? '' : typed);
  };

  classForm.elements.course_id.onchange = async (event) => {
    if (event.target.value !== NEW_COURSE) return;
    const name = prompt('Name of the new course');
    fillClassCourse(openClass?.course_id);
    if (!name?.trim()) return;
    try {
      const result = await api({ action: 'addCourse', name });
      await load();
      fillClassCourse(result.id);
    } catch (error) { message(classDialog, error.message); }
  };
  classForm.elements.start_date.onchange = (event) => {
    const end = classForm.elements.end_date;
    if (!end.value || end.value < event.target.value) end.value = event.target.value;
  };
  classForm.addEventListener('submit', (event) => { event.preventDefault(); saveClass(false); });
  function saveClass(allowDuplicate) {
    return busy(classForm.querySelector('[type=submit]'), async () => {
      message(classDialog);
      try {
        const item = Object.fromEntries(CLASS_FIELDS.map((field) => [field, classForm.elements[field].value]));
        const result = await api({ action: 'saveClass', id: openClass?.id, version: classVersion, class: item, allowDuplicate });
        await refresh();
        const keep = new Set(picked);
        showClass(result.id);
        keep.forEach((id) => picked.add(id));
        renderPick();
        toast('Class saved');
      } catch (error) {
        if (!error.result?.duplicateClass) return void message(classDialog, error.message);
        const box = message(classDialog, el('p', {}, error.message + ' Nothing has been saved yet.'),
          el('button', { type: 'button', className: 'link', onclick: () => showClass(error.result.duplicateClass) }, 'Open the saved class'), ' ',
          el('button', { type: 'button', className: 'small', onclick: () => saveClass(true) }, 'This is a separate batch, save anyway'));
        box.classList.add('notice');
      }
    });
  }
  $('deleteClass').onclick = () => {
    if (!confirm('Delete this empty class?')) return;
    busy($('deleteClass'), async () => {
      try {
        await api({ action: 'deleteClass', id: openClass.id, version: classVersion });
        openClass = null;
        markClean(classDialog);
        classDialog.close();
        await load();
        toast('Class deleted');
      } catch (error) { message(classDialog, error.message); }
    });
  };

  // ---------- Closing a dialog without losing typed text ----------
  const formState = (dialog) => JSON.stringify([...dialog.querySelector('form').elements].filter((item) => item.name).map((item) => item.type === 'checkbox' ? item.checked : item.value));
  function markClean(dialog) { dialog.saved = formState(dialog); }
  const mayClose = (dialog) => dialog.saved === formState(dialog) || confirm('Close without saving what you typed?');
  for (const dialog of [studentDialog, classDialog]) {
    const close = dialog.close.bind(dialog);
    dialog.close = () => { if (data === null || mayClose(dialog)) close(); };
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    dialog.addEventListener('cancel', (event) => { if (!mayClose(dialog)) event.preventDefault(); });
  }
  studentDialog.addEventListener('close', () => { openStudent = null; addToClass = null; });
  classDialog.addEventListener('close', () => { openClass = null; });
  window.addEventListener('beforeunload', (event) => {
    if ([studentDialog, classDialog].some((dialog) => dialog.open && dialog.saved !== formState(dialog))) event.preventDefault();
  });

  // ---------- Excel ----------
  const yes = (value) => value ? 'Yes' : 'No';
  function studentSheet(students) {
    return [['Student ID', 'Name', 'Phone', 'Second phone', 'Email', 'Date of birth', 'Profession', 'Reference of', 'DND', 'Archived', 'Courses done', 'Notes'],
      ...students.map((row) => [code(row.id), row.name, row.phone, row.phone2, row.email, row.date_of_birth, row.profession, row.reference, yes(row.dnd), yes(row.archived), doneNames(row).join(', '), row.notes])];
  }
  $('exportList').onclick = () => downloadXlsx(`Student list ${longDate()}.xlsx`, [{ name: 'Students', rows: studentSheet(filteredStudents()) }]);
  $('exportAll').onclick = () => busy($('exportAll'), async () => {
    try { await load(); } catch (error) { return alert(error.message); } // a backup must hold the latest records
    downloadXlsx(`Student database backup ${longDate()}.xlsx`, [
      { name: 'Students', rows: studentSheet(data.students) },
      { name: 'Classes', rows: [['Class ID', 'Course', 'Start date', 'End date', 'CRM class date', 'Trainer', 'Place', 'Students', 'Notes'],
        ...data.classes.map((row) => [row.id, courseName.get(row.course_id), row.start_date, row.end_date, row.crm_date, row.trainer, row.place, rosterOf(row.id).length, row.notes])] },
      { name: 'Attendance', rows: [['Student ID', 'Name', 'Phone', 'Course', 'Class ID', 'Class date', 'Type', 'Certificate no.', 'In CRM', 'Notes'],
        ...data.attendance.map((row) => {
          const student = studentById.get(row.student_id);
          return [code(row.student_id), student.name, student.phone, courseName.get(row.course_id), row.class_id, classById.get(row.class_id)?.start_date, row.type, row.certificate_no, yes(row.crm_updated), row.notes];
        })] },
    ]);
  });

  // ---------- Import of old records: open students.html#import as the admin ----------
  const showImport = () => { $('importCard').hidden = location.hash !== '#import'; };
  window.addEventListener('hashchange', showImport);
  showImport();
  $('importButton').onclick = () => busy($('importButton'), async () => {
    message($('importCard'));
    try {
      const file = $('importFile').files[0];
      if (!file) return void message($('importCard'), 'Choose the file first.');
      let records;
      try { records = JSON.parse(await file.text()); } catch { return void message($('importCard'), 'This is not a student import file.'); }
      const result = await api({ ...records, action: 'importRecords' });
      await load();
      message($('importCard'), `Imported ${result.students} students, ${result.classes} classes and ${result.attendance} attendance records.`).classList.add('notice');
    } catch (error) { message($('importCard'), error.message); }
  });
})();
