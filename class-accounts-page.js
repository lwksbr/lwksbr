// Behaviour of class-accounts.html. Everything is saved in the student database through
// /api/class-accounts. The PDF is made by class-accounts-pdf.js and the Excel files by xlsx-export.js.
(() => {
  'use strict';
  const { el, option, simple, code, showDate, classDates, toast, message, busy, longDate, matchStudent, whenSignedIn } = Records;
  const api = (body, query) => Records.api('/api/class-accounts', body, query);
  const $ = (id) => document.getElementById(id);
  const accountForm = $('accountForm'), paymentDialog = $('paymentDialog'), paymentForm = $('paymentForm'), classDialog = $('classDialog'), classForm = $('classForm');
  const rupees = (amount) => Number(amount).toLocaleString('en-IN');
  let lists = null, current = null, accountVersion = 0, payment = null, lastSave = null;

  // ---------- Loading ----------
  async function load() {
    lists = await api();
    for (const student of lists.students) student.find = simple(`${student.name} ${student.phone} ${student.phone2} ${code(student.id)}`);
    const names = new Map(lists.courses.map((row) => [row.id, row.name])), chosen = $('classSelect').value;
    $('classSelect').replaceChildren(option('', 'Choose a class'), ...lists.classes.map((row) => option(row.id, [classDates(row), names.get(row.course_id), row.place].filter(Boolean).join(' · '))));
    $('classSelect').value = chosen;
    classForm.elements.course_id.replaceChildren(option('', 'Choose the course'), ...lists.courses.map((row) => option(row.id, row.name)));
  }
  whenSignedIn(load, () => { lists = null; current = null; $('classSelect').value = ''; $('account').hidden = true; $('rows').replaceChildren(); });

  /** Reads the class again. The fees and note form is filled only when a class is opened or saved, so typed text stays. */
  async function open(classId, fillForm) {
    const account = await api(null, '?class=' + classId);
    if (Number($('classSelect').value) !== classId) return; // another class was chosen meanwhile
    current = account;
    if (fillForm) {
      for (const field of ['fresher_fee', 'reviewer_fee', 'footnote']) accountForm.elements[field].value = account.account[field] || '';
      accountVersion = account.account.version;
      clearAdd();
    }
    render();
    $('account').hidden = false;
  }
  $('classSelect').onchange = async () => {
    const classId = Number($('classSelect').value);
    message(document);
    $('account').hidden = true;
    current = null;
    if (!classId) return;
    try { await open(classId, true); } catch (error) { message(document, error.message); }
  };

  // ---------- The table ----------
  const paidOf = (row) => row.payments.reduce((sum, item) => sum + item.amount, 0);
  const sumOf = (students, pick) => students.reduce((sum, row) => sum + pick(row), 0);
  function render() {
    $('noRows').hidden = current.students.length > 0;
    $('rows').replaceChildren(...current.students.map((row, i) => {
      const pending = (row.fee || 0) - paidOf(row);
      const fee = el('input', { className: 'fee', value: row.fee ?? '', inputMode: 'numeric', autocomplete: 'off', ariaLabel: `Total fee of ${row.name}`, placeholder: 'Not set' });
      fee.onchange = () => save({ action: 'saveFee', attendanceId: row.id, version: row.fee_version, fee: fee.value });
      return el('tr', {},
        el('td', {}, String(i + 1)),
        el('td', {}, row.name, row.type === 'reviewer' ? el('span', { className: 'tag', style: 'margin-left:6px' }, 'Reviewer') : null),
        el('td', {}, fee),
        el('td', {}, ...row.payments.map((item) => el('button', { type: 'button', className: 'light pay', title: 'Change this payment', onclick: () => showPayment(row, item) }, `${showDate(item.paid_on)} · ₹${rupees(item.amount)} · ${item.mode}`)),
          el('button', { type: 'button', className: 'small pay', onclick: () => showPayment(row, null) }, 'Add payment')),
        el('td', { className: 'number' + (pending ? ' due' : '') }, rupees(pending)),
        el('td', {}, row.payments.length ? null : el('button', {
          type: 'button', className: 'danger small',
          onclick: () => { if (confirm(`Remove ${row.name} from this class? The student stays in the student database.`)) save({ action: 'removeStudent', attendanceId: row.id, version: row.version }); },
        }, 'Remove')));
    }));
    $('totals').replaceChildren(...totals().map(([label, amount]) => el('tr', {}, el('td', {}, label), el('td', {}, '₹' + rupees(amount)))));
    renderChoices();
  }

  /** The lines below the table, on the page and in the PDF. The last one is the grand total. */
  function totals({ students } = current) {
    const paid = students.flatMap((row) => row.payments), by = (...modes) => sumOf(paid.filter((item) => modes.includes(item.mode)), (item) => item.amount);
    const pending = (row) => (row.fee || 0) - paidOf(row);
    return [['Amount paid to Trust', by('UPI', 'Cash')], ...(paid.some((item) => item.mode === 'Cash*') ? [['Cash handed over (Cash*)', by('Cash*')]] : []),
      ['Amount with Lwks Br', by('LWKS')], ['Pending by student', sumOf(students, (row) => Math.max(pending(row), 0))],
      ['To be refunded by Trust', sumOf(students, (row) => Math.min(pending(row), 0))],
      ['Total to be received', sumOf(students, (row) => row.fee || 0)]];
  }

  /** Saves one change and reads the class again. Gives null, or the error when it was not saved. */
  function save(body, holder = document) { return lastSave = saveNow(body, holder); }
  async function saveNow(body, holder) {
    const classId = current.class.id;
    try {
      message(holder);
      await api(body);
    } catch (error) {
      if (holder === document) await open(classId).catch(() => {});
      message(holder, error.message);
      return error;
    }
    await open(classId).catch((error) => message(document, `Saved, but the list could not be read again: ${error.message}`));
    toast('Saved');
    return null;
  }

  accountForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const fields = accountForm.elements;
    busy(accountForm.querySelector('[type=submit]'), async () => {
      const failed = await save({ action: 'saveAccount', classId: current.class.id, version: accountVersion, fresher_fee: fields.fresher_fee.value, reviewer_fee: fields.reviewer_fee.value, footnote: fields.footnote.value });
      if (!failed) { accountVersion = current.account.version; fillFee(); }
    });
  });

  // ---------- Adding a student ----------
  let feeTyped = false;
  function fillFee() { if (!feeTyped) $('addFee').value = current.account[$('addType').value + '_fee'] || ''; }
  function clearAdd() {
    $('addName').value = '';
    $('addType').value = 'fresher';
    feeTyped = false;
    fillFee();
  }
  $('addFee').oninput = () => { feeTyped = true; };
  $('addType').onchange = fillFee;
  $('addName').oninput = () => renderChoices();
  $('addForm').addEventListener('submit', (event) => event.preventDefault()); // Enter alone must not guess which student is meant

  /** How many letters differ between two names, so "Nillutama" still finds "Niluttama". */
  function distance(a, b) {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    return row[b.length];
  }
  function renderChoices(extra = []) {
    const typed = $('addName').value.trim(), text = simple(typed);
    if (text.length < 2) return $('choices').replaceChildren();
    const here = new Set(current.students.map((row) => row.student_id)), free = lists.students.filter((student) => !here.has(student.id));
    const exact = free.filter((student) => matchStudent(student, text)).slice(0, 12);
    const close = exact.length || text.length < 6 || /\d/.test(text) ? [] : free.filter((student) => Math.abs(student.name.length - text.length) < 4 && distance(simple(student.name), text) <= 3).slice(0, 6);
    const button = (student) => {
      const again = current.doneBefore.includes(student.id);
      return el('button', { type: 'button', className: 'link', onclick: (event) => add(event.target, { studentId: student.id }, again) }, `Add ${student.name} · ${student.phone || 'no phone'}${again ? ' · has done this course before' : ''}`);
    };
    const nodes = exact.map(button);
    if (close.length) nodes.push(el('p', { className: 'help' }, 'Similar names already saved:'), ...close.map(button));
    if (!/\d/.test(typed)) {
      const phone = el('input', { type: 'tel', maxLength: 24, autocomplete: 'off', value: $('choices').querySelector('input')?.value || '' });
      nodes.push(el('div', { className: 'inline', style: 'margin-top:8px' }, el('label', {}, 'Phone of the new student', phone),
        el('button', { type: 'button', className: 'light', onclick: (event) => add(event.target, { name: typed, phone: phone.value }) }, `Add “${typed}” as a new student`)));
    }
    $('choices').replaceChildren(...extra, ...nodes);
  }
  function add(button, who, again = false) {
    if (again && $('addType').value === 'fresher') { $('addType').value = 'reviewer'; fillFee(); toast('Marked as reviewer. Check the fee, then select the name again.'); return; }
    busy(button, async () => {
      const body = { action: 'addStudent', classId: current.class.id, type: $('addType').value, fee: $('addFee').value, ...who };
      const failed = await save(body);
      if (failed?.result?.duplicates) {
        message(document);
        const here = new Set(current.students.map((row) => row.student_id));
        renderChoices([el('p', { className: 'message notice' }, 'The same name or phone number is already saved. Choose the saved student, or confirm that this is someone else.'),
          ...failed.result.duplicates.map((row) => here.has(row.id) || row.archived
            ? el('p', { className: 'help' }, `${row.name} · ${row.phone || 'no phone'} (${row.archived ? 'archived' : 'already in this class'})`)
            : el('button', { type: 'button', className: 'link', onclick: (event) => add(event.target, { studentId: row.id }, current.doneBefore.includes(row.id)) }, `Add ${row.name} · ${row.phone || 'no phone'}`)),
          el('button', { type: 'button', className: 'small', onclick: (event) => add(event.target, { ...who, allowDuplicate: true }) }, 'This is a different person, save anyway')]);
        return;
      }
      if (failed) return;
      clearAdd();
      renderChoices();
      if (who.name) await load().catch(() => {}); // the new student can now be found for other classes
      $('addName').focus();
    });
  }

  // ---------- Payments ----------
  function showPayment(row, item) {
    payment = { row, item };
    message(paymentDialog);
    $('paymentTitle').textContent = `${item ? 'Change payment' : 'Add payment'} · ${row.name}`;
    paymentForm.elements.paid_on.value = item?.paid_on ?? longDate();
    paymentForm.elements.paid_on.max = longDate();
    paymentForm.elements.amount.value = item?.amount ?? (Math.max((row.fee || 0) - paidOf(row), 0) || '');
    paymentForm.elements.mode.value = item?.mode ?? 'UPI';
    $('removePayment').hidden = !item;
    paymentDialog.showModal();
    paymentForm.elements.amount.select();
  }
  paymentForm.addEventListener('submit', (event) => { event.preventDefault(); savePayment(false); });
  function savePayment(allowDuplicate) {
    const { row, item } = payment, fields = paymentForm.elements;
    return busy(paymentForm.querySelector('[type=submit]'), async () => {
      const failed = await save({ action: 'savePayment', id: item?.id, version: item?.version, attendanceId: row.id, paid_on: fields.paid_on.value, amount: fields.amount.value, mode: fields.mode.value, allowDuplicate }, paymentDialog);
      if (!failed) return paymentDialog.close();
      if (failed.result?.duplicatePayment) message(paymentDialog, el('p', {}, failed.message), el('button', { type: 'button', className: 'small', onclick: () => savePayment(true) }, 'It is a second payment, save it')).classList.add('notice');
    });
  }
  $('removePayment').onclick = () => {
    const { row, item } = payment;
    if (!confirm(`Remove the payment of ₹${rupees(item.amount)} by ${row.name}?`)) return;
    busy($('removePayment'), async () => { if (!await save({ action: 'removePayment', id: item.id, version: item.version }, paymentDialog)) paymentDialog.close(); });
  };

  // ---------- A new class ----------
  $('newClass').onclick = () => { classForm.reset(); message(classDialog); classDialog.showModal(); };
  classForm.elements.start_date.onchange = (event) => {
    const end = classForm.elements.end_date;
    if (!end.value || end.value < event.target.value) end.value = event.target.value;
  };
  classForm.addEventListener('submit', (event) => { event.preventDefault(); saveClass(false); });
  async function chooseClass(id) {
    await load();
    $('classSelect').value = String(id);
    classDialog.close();
    await $('classSelect').onchange();
  }
  function saveClass(allowDuplicate) {
    return busy(classForm.querySelector('[type=submit]'), async () => {
      try {
        message(classDialog);
        const { id } = await api({ action: 'newClass', class: Object.fromEntries(new FormData(classForm)), allowDuplicate });
        await chooseClass(id);
        toast('Class saved');
      } catch (error) {
        const same = error.result?.duplicateClass;
        if (!same) return void message(classDialog, error.message);
        message(classDialog, el('p', {}, error.message), el('button', { type: 'button', className: 'link', onclick: () => chooseClass(same) }, 'Open the saved class'), ' ',
          el('button', { type: 'button', className: 'small', onclick: () => saveClass(true) }, 'This is a separate batch, save anyway')).classList.add('notice');
      }
    });
  }
  document.querySelectorAll('[data-close]').forEach((button) => { button.onclick = () => button.closest('dialog').close(); });

  // ---------- Downloads ----------
  /** Makes a file only when everything typed on the page is saved. */
  function download(button, make) {
    button.onclick = () => busy(button, async () => {
      message(document);
      try {
        const failed = await lastSave;
        lastSave = null;
        if (failed) return void message(document, 'The last change was not saved, so the file was not made. Check the entry and try again.');
        const saved = current?.account, fields = accountForm.elements;
        if (saved && (['fresher_fee', 'reviewer_fee'].some((field) => fields[field].value.trim() !== String(saved[field] || '')) || fields.footnote.value.trim() !== (saved.footnote || '').trim())) {
          return void message(document, 'Select “Save fees and note” first, so that the file has the latest note.');
        }
        await make();
      } catch (error) { console.error(error); message(document, `The file was not made: ${error.message}`); }
    });
  }
  /** The chosen class, read again because someone else may have added payments. */
  async function latest() {
    if (!current.students.length) return void message(document, 'Add a student first.');
    const classId = current.class.id;
    await open(classId);
    return current?.class.id === classId ? current : null;
  }
  const day = (iso) => iso ? new Date(iso) : '';
  const typeName = (row) => row.type === 'reviewer' ? 'Reviewer' : 'Fresher';
  const pendingOf = (row) => (row.fee || 0) - paidOf(row);

  download($('makePdf'), async () => { const account = await latest(); if (account) await ClassAccountsPdf.save(account, totals(account)); });

  download($('makeExcel'), async () => {
    const account = await latest();
    if (!account) return;
    const { class: klass, students } = account, most = Math.max(1, ...students.map((row) => row.payments.length));
    const numbers = Array.from({ length: most }, (_, i) => i);
    downloadXlsx(`${klass.course} ${classDates(klass)} accounts.xlsx`.replace(/[\\/:*?"<>|]/g, ' '), [
      { name: 'Accounts', rows: [
        ['S No', 'Name', 'Type', 'Total fee', ...numbers.flatMap((i) => [`Date ${i + 1}`, `Amount ${i + 1}`, `Mode ${i + 1}`]), 'Total paid', 'Pending by student'],
        ...students.map((row, n) => [n + 1, row.name, typeName(row), row.fee ?? 'Not set',
          ...numbers.flatMap((i) => { const item = row.payments[i]; return item ? [day(item.paid_on), item.amount, item.mode] : ['', '', '']; }), paidOf(row), pendingOf(row)]),
        ['', 'TOTAL', '', sumOf(students, (row) => row.fee || 0), ...numbers.flatMap((i) => ['', sumOf(students, (row) => row.payments[i]?.amount || 0), '']), sumOf(students, paidOf), sumOf(students, pendingOf)],
      ] },
      { name: 'Totals', rows: [['Class accounts', ''], ['Course', klass.course], ['Dates', classDates(klass)], ['Trainer', klass.trainer], ['Place', klass.place], [], ...totals(account), [], ['Note', account.account.footnote]] },
    ]);
  });

  download($('allExcel'), async () => {
    const { accounts } = await api(null, '?all=1');
    if (!accounts.length) return void message(document, 'No class has fees or payments yet.');
    const lines = ['Amount paid to Trust', 'Cash handed over (Cash*)', 'Amount with Lwks Br', 'Pending by student', 'To be refunded by Trust', 'Total to be received'];
    const each = accounts.flatMap((account) => account.students.map((row) => ({ row, start: [account.class.id, account.class.course, day(account.class.start_date), code(row.student_id), row.name, row.phone] })));
    const about = ['Class ID', 'Course', 'Class date', 'Student ID', 'Name', 'Phone'];
    downloadXlsx(`All class accounts ${longDate()}.xlsx`, [
      { name: 'Classes', rows: [['Class ID', 'Course', 'Start date', 'End date', 'Trainer', 'Place', 'Students', ...lines, 'Note'],
        ...accounts.map((account) => {
          const { class: klass } = account, amounts = new Map(totals(account));
          return [klass.id, klass.course, day(klass.start_date), day(klass.end_date), klass.trainer, klass.place, account.students.length, ...lines.map((label) => amounts.get(label) ?? 0), account.account.footnote];
        })] },
      { name: 'Students', rows: [[...about, 'Type', 'Total fee', 'Total paid', 'Pending by student'], ...each.map(({ row, start }) => [...start, typeName(row), row.fee ?? 'Not set', paidOf(row), pendingOf(row)])] },
      { name: 'Payments', rows: [[...about, 'Paid on', 'Amount', 'Mode'], ...each.flatMap(({ row, start }) => row.payments.map((item) => [...start, day(item.paid_on), item.amount, item.mode]))] },
    ]);
  });
})();
