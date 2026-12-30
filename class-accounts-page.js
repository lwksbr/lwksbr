// Behaviour of class-accounts.html. Everything is saved in the student database through
// /api/class-accounts. The PDF is made by class-accounts-pdf.js and the Excel files by xlsx-export.js.
//
// An account has one class, or several when their accounts are combined (account.joint is then set).
// row.places holds the student's fee in each class, in the order of account.classes; null means not in that class.
(() => {
  'use strict';
  const { el, option, simple, code, showDate, classDates, toast, message, busy, longDate, matchStudent, whenSignedIn } = Records;
  const api = (body, query) => Records.api('/api/class-accounts', body, query);
  const $ = (id) => document.getElementById(id);
  const accountForm = $('accountForm'), paymentDialog = $('paymentDialog'), paymentForm = $('paymentForm'), classDialog = $('classDialog'), classForm = $('classForm');
  const combineDialog = $('combineDialog'), combineForm = $('combineForm');
  const rupees = (amount) => Number(amount).toLocaleString('en-IN');
  const amountBox = (props) => el('input', { inputMode: 'numeric', autocomplete: 'off', ...props });
  let lists = null, current = null, payment = null, lastSave = null;

  // ---------- Loading ----------
  async function load() {
    lists = await api();
    for (const student of lists.students) student.find = simple(`${student.name} ${student.phone} ${student.phone2} ${code(student.id)}`);
    const names = new Map(lists.courses.map((row) => [row.id, row.name])), chosen = $('classSelect').value;
    for (const row of lists.classes) row.label = [classDates(row), names.get(row.course_id), row.place].filter(Boolean).join(' · ');
    $('classSelect').replaceChildren(option('', 'Choose a class'), ...lists.classes.map((row) => option(row.id, row.label)));
    $('classSelect').value = chosen;
    classForm.elements.course_id.replaceChildren(option('', 'Choose the course'), ...lists.courses.map((row) => option(row.id, row.name)));
  }
  whenSignedIn(load, () => { lists = null; current = null; $('classSelect').value = ''; $('account').hidden = true; $('rows').replaceChildren(); });

  /** Reads the account again. The fees and note form is filled only when a class is opened or saved, so typed text stays. */
  async function open(classId, fill) {
    const account = await api(null, '?class=' + classId);
    if (Number($('classSelect').value) !== classId) return; // another class was chosen meanwhile
    const same = current && current.classes.map((row) => row.id).join() === account.classes.map((row) => row.id).join();
    current = Object.assign(account, { classId });
    if (fill || !same) {
      fillForm();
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

  // ---------- Sums and names, also used for the files ----------
  const sumOf = (list, pick) => list.reduce((sum, row) => sum + pick(row), 0);
  const feesOf = (row) => sumOf(row.places, (place) => place?.fee || 0);
  const dueOf = (row) => feesOf(row) - row.discount;
  const paidOf = (row) => sumOf(row.payments, (item) => item.amount);
  const pendingOf = (row) => dueOf(row) - paidOf(row);
  const typeName = (place) => place.type === 'reviewer' ? 'Reviewer' : 'Fresher';
  /** The course, with the date when two batches of the same course are combined. */
  const titleOf = (klass, { classes } = current) => classes.some((row) => row !== klass && row.course === klass.course) ? `${klass.course} (${classDates(klass)})` : klass.course;

  // ---------- The table ----------
  function feeBox(row, i) {
    const place = row.places[i], joint = current.joint, klass = current.classes[i], title = joint ? `Fee of ${row.name} for ${titleOf(klass)}` : `Total fee of ${row.name}`;
    if (!place) return el('button', { type: 'button', className: 'light small', ariaLabel: `Add ${row.name} to ${titleOf(klass)}`, onclick: (event) => addToClass(event.target, row, klass) }, 'Add');
    const fee = amountBox({ className: 'fee', value: place.fee ?? '', ariaLabel: title, placeholder: 'Not set' });
    fee.onchange = () => save({ action: 'saveFee', attendanceId: place.id, version: place.fee_version, fee: fee.value });
    if (!joint) return fee;
    const lastPaid = row.payments.length && row.places.filter(Boolean).length === 1;
    return el('div', { className: 'place' }, fee,
      lastPaid ? null : el('button', { type: 'button', className: 'danger small', title: `Remove from ${titleOf(klass)}`, ariaLabel: `Remove ${row.name} from ${titleOf(klass)}`, onclick: () => removePlace(row, place, klass) }, '×'),
      place.type === 'reviewer' ? el('span', { className: 'tag' }, 'Reviewer') : null);
  }
  function removePlace(row, place, klass) {
    const others = row.places.filter(Boolean).length - 1;
    const more = !others ? '' : (row.payments.length ? ' Payments stay in the combined accounts.' : '') + (others === 1 && row.discount ? ' The discount for taking the classes together is also removed.' : '');
    if (confirm(`Remove ${row.name} from ${current.joint ? titleOf(klass) : 'this class'}? The student stays in the student database.${more}`)) save({ action: 'removeStudent', attendanceId: place.id, version: place.version });
  }
  function discountBox(row) {
    const box = amountBox({ className: 'fee', value: row.discount || '', ariaLabel: `Discount for ${row.name}`, placeholder: '0' });
    box.onchange = () => save({ action: 'saveDiscount', classId: current.classId, studentId: row.student_id, version: row.discount_version, discount: box.value });
    return box;
  }
  function render() {
    const { classes, joint, students } = current;
    $('noRows').hidden = students.length > 0;
    $('noRows').textContent = joint ? 'No students in these classes yet.' : 'No students in this class yet.';
    $('head').replaceChildren(el('tr', {}, ...['No.', 'Name', ...(joint ? [...classes.map((klass) => `${titleOf(klass)} (₹)`), 'Discount (₹)', 'Total to pay (₹)'] : ['Total fee (₹)']), 'Payments', 'Pending (₹)', ...(joint ? [] : [''])]
      .map((text) => el('th', { className: /^(Total to|Pending)/.test(text) ? 'number' : '' }, text))));
    $('rows').replaceChildren(...students.map((row, i) => {
      const pending = pendingOf(row), only = joint ? null : row.places[0];
      return el('tr', {},
        el('td', {}, String(i + 1)),
        el('td', {}, row.name, only?.type === 'reviewer' ? el('span', { className: 'tag', style: 'margin-left:6px' }, 'Reviewer') : null),
        ...classes.map((_, k) => el('td', {}, feeBox(row, k))),
        ...(joint ? [el('td', {}, discountBox(row)), el('td', { className: 'number' }, rupees(dueOf(row)))] : []),
        el('td', {}, ...row.payments.map((item) => el('button', { type: 'button', className: 'light pay', title: 'Change this payment', onclick: () => showPayment(row, item) }, `${showDate(item.paid_on)} · ₹${rupees(item.amount)} · ${item.mode}`)),
          el('button', { type: 'button', className: 'small pay', onclick: () => showPayment(row, null) }, 'Add payment')),
        el('td', { className: 'number' + (pending ? ' due' : '') }, rupees(pending)),
        joint ? null : el('td', {}, row.payments.length ? null : el('button', { type: 'button', className: 'danger small', onclick: () => removePlace(row, only, classes[0]) }, 'Remove')));
    }));
    $('totals').replaceChildren(...totals().map(([label, amount]) => el('tr', {}, el('td', {}, label), el('td', {}, '₹' + rupees(amount)))));
    $('combined').hidden = !joint;
    $('combinedList').replaceChildren(...(joint ? classes : []).map((klass) => el('li', {}, `${klass.course} · ${Records.classLabel(klass)} `,
      classes.length > 1 ? el('button', { type: 'button', className: 'link', onclick: (event) => separate(event.target, klass) }, 'Separate') : null)));
    $('combine').textContent = joint ? 'Add another class to these accounts…' : 'Make accounts together with…';
    renderChoices();
  }

  /** The lines below the table, on the page and in the PDF. The last one is the grand total. */
  function totals(account = current) {
    const { students, classes, joint } = account, paid = students.flatMap((row) => row.payments), by = (...modes) => sumOf(paid.filter((item) => modes.includes(item.mode)), (item) => item.amount);
    return [...(joint ? [...classes.map((klass, i) => [`Fees for ${titleOf(klass, account)}`, sumOf(students, (row) => row.places[i]?.fee || 0)]), ['Discount given', sumOf(students, (row) => row.discount)]] : []),
      ['Amount paid to Trust', by('UPI', 'Cash')], ...(paid.some((item) => item.mode === 'Cash*') ? [['Cash handed over (Cash*)', by('Cash*')]] : []),
      ['Amount with Lwks Br', by('LWKS')], ['Pending by student', sumOf(students, (row) => Math.max(pendingOf(row), 0))],
      ['To be refunded by Trust', sumOf(students, (row) => Math.min(pendingOf(row), 0))],
      ['Total to be received', sumOf(students, dueOf)]];
  }

  /** Saves one change and reads the account again. Gives null, or the error when it was not saved. */
  function save(body, holder = document) { return lastSave = saveNow(body, holder); }
  async function saveNow(body, holder) {
    const { classId } = current;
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

  // ---------- Usual fees, usual discount and note ----------
  let feeFields = [], accountVersion = 0;
  function fillForm() {
    const { classes, joint, footnote } = current;
    feeFields = classes.map((klass) => ({ classId: klass.id, version: klass.version, fresher_fee: amountBox({ value: klass.fresher_fee || '' }), reviewer_fee: amountBox({ value: klass.reviewer_fee || '' }) }));
    $('feeFields').replaceChildren(...feeFields.flatMap((field, i) => {
      const about = joint ? ` · ${titleOf(classes[i])}` : '';
      return [el('label', {}, `Fee for freshers (₹)${about}`, field.fresher_fee), el('label', {}, `Fee for reviewers (₹)${about}`, field.reviewer_fee)];
    }));
    $('usualDiscount').hidden = !joint;
    accountForm.elements.discount.value = joint?.discount || '';
    accountForm.elements.footnote.value = footnote;
    accountVersion = joint?.version ?? 0;
  }
  /** True when something typed in the form is not saved yet. */
  function unsaved() {
    const differs = (box, value) => box.value.trim() !== String(value || '');
    return feeFields.some((field, i) => ['fresher_fee', 'reviewer_fee'].some((key) => differs(field[key], current.classes[i][key])))
      || differs(accountForm.elements.discount, current.joint?.discount) || accountForm.elements.footnote.value.trim() !== current.footnote.trim();
  }
  accountForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const { discount, footnote } = accountForm.elements;
    busy(accountForm.querySelector('[type=submit]'), async () => {
      const fees = feeFields.map((field) => ({ classId: field.classId, version: field.version, fresher_fee: field.fresher_fee.value, reviewer_fee: field.reviewer_fee.value }));
      const failed = await save({ action: 'saveAccount', classId: current.classId, version: accountVersion, fees, discount: discount.value, footnote: footnote.value });
      if (!failed) { fillForm(); fillFees(); }
    });
  });

  // ---------- Adding a student ----------
  let adds = [], discountTyped = false; // one line for each class: { klass, tick, type, fee, typed }
  const usualFee = (klass, type) => current.classes.find((row) => row.id === klass.id)[type + '_fee'];
  function fillFees() {
    for (const line of adds) if (!line.typed) line.fee.value = usualFee(line.klass, line.type.value) || '';
    fillDiscount();
  }
  /** The usual discount is for students who take two or more of the classes. */
  function fillDiscount() {
    const chosen = adds.filter((line) => line.tick.checked);
    if (!discountTyped) $('addDiscount').value = chosen.length > 1 && current.joint?.discount || '';
    for (const line of adds) line.type.disabled = line.fee.disabled = !line.tick.checked;
  }
  function clearAdd() {
    $('addName').value = '';
    discountTyped = false;
    adds = current.classes.map((klass) => {
      const line = { klass, typed: false, tick: el('input', { type: 'checkbox', checked: !current.joint || current.classes.length === 1 }), type: el('select', {}, option('fresher', 'Fresher'), option('reviewer', 'Reviewer')), fee: amountBox({}) };
      line.tick.onchange = fillDiscount;
      line.type.onchange = fillFees;
      line.fee.oninput = () => { line.typed = true; };
      return line;
    });
    $('addClasses').replaceChildren(...adds.map((line) => el('div', { className: current.joint ? 'grid line' : 'grid line two' },
      current.joint ? el('label', { className: 'check full-small' }, line.tick, titleOf(line.klass)) : null,
      el('label', {}, 'Attending as', line.type), el('label', {}, 'Fee (₹)', line.fee))));
    $('addDiscountLabel').hidden = !current.joint;
    fillFees();
  }
  $('addDiscount').oninput = () => { discountTyped = true; };
  $('addName').oninput = () => renderChoices();
  $('addForm').addEventListener('submit', (event) => event.preventDefault()); // Enter alone must not guess which student is meant

  const didBefore = (studentId, klass) => current.doneBefore.some((row) => row.student_id === studentId && row.class_id === klass.id);
  /** Adds a student of a combined account to one more of its classes, straight from the table. */
  function addToClass(button, row, klass) {
    const type = didBefore(row.student_id, klass) ? 'reviewer' : 'fresher', fee = usualFee(klass, type);
    const body = { action: 'addStudent', classId: current.classId, studentId: row.student_id, items: [{ classId: klass.id, type, fee }] };
    if (!row.discount_version && current.joint.discount) body.discount = Math.min(current.joint.discount, feesOf(row) + fee);
    busy(button, () => save(body));
  }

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
      const again = current.classes.filter((klass) => didBefore(student.id, klass)).map((klass) => klass.course);
      const done = again.length ? ` · has done ${current.joint ? [...new Set(again)].join(' and ') : 'this course'} before` : '';
      return el('button', { type: 'button', className: 'link', onclick: (event) => add(event.target, { studentId: student.id }) }, `Add ${student.name} · ${student.phone || 'no phone'}${done}`);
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
  function add(button, who) {
    const chosen = adds.filter((line) => line.tick.checked);
    if (!chosen.length) return void message(document, 'Tick the class or classes this student is joining.');
    const again = chosen.filter((line) => line.type.value === 'fresher' && didBefore(who.studentId, line.klass));
    if (again.length) {
      for (const line of again) line.type.value = 'reviewer';
      fillFees();
      return toast('Marked as reviewer. Check the fee, then select the name again.');
    }
    busy(button, async () => {
      const body = { action: 'addStudent', classId: current.classId, items: chosen.map((line) => ({ classId: line.klass.id, type: line.type.value, fee: line.fee.value })), ...who };
      const discount = $('addDiscount').value.trim();
      if (current.joint && (discount || (chosen.length > 1 && current.joint.discount))) body.discount = discount || 0; // 0 means: cleared by hand
      const failed = await save(body);
      if (failed?.result?.duplicates) {
        message(document);
        const here = new Set(current.students.map((row) => row.student_id));
        renderChoices([el('p', { className: 'message notice' }, 'The same name or phone number is already saved. Choose the saved student, or confirm that this is someone else.'),
          ...failed.result.duplicates.map((row) => here.has(row.id) || row.archived
            ? el('p', { className: 'help' }, `${row.name} · ${row.phone || 'no phone'} (${row.archived ? 'archived' : 'already in the table below'})`)
            : el('button', { type: 'button', className: 'link', onclick: (event) => add(event.target, { studentId: row.id }) }, `Add ${row.name} · ${row.phone || 'no phone'}`)),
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

  // ---------- Combining accounts ----------
  $('combine').onclick = () => {
    if (unsaved()) return void message(document, 'Select “Save fees and note” first.');
    message(document);
    message(combineDialog);
    combineForm.reset();
    const here = new Set(current.classes.map((klass) => klass.id)), time = (klass) => new Date(klass.start_date).getTime(), from = time(current.classes[0]);
    const free = lists.classes.filter((klass) => !here.has(klass.id)), near = free.filter((klass) => Math.abs(time(klass) - from) <= 31 * 864e5);
    const group = (label, rows) => rows.length ? el('optgroup', { label }, ...rows.map((klass) => option(klass.id, klass.label))) : null;
    combineForm.elements.otherId.replaceChildren(...[option('', 'Choose the other class'), group('Around the same dates', near), group('Other dates', free.filter((klass) => !near.includes(klass)))].filter(Boolean));
    $('combineDiscount').hidden = Boolean(current.joint);
    combineDialog.showModal();
  };
  combineForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const { otherId, discount } = combineForm.elements, { classId } = current;
    if (!otherId.value) return void message(combineDialog, 'Choose the other class.');
    busy(combineForm.querySelector('[type=submit]'), async () => {
      if (await save({ action: 'combine', classId, otherId: Number(otherId.value), discount: discount.value }, combineDialog)) return;
      combineDialog.close();
    });
  });
  function separate(button, klass) {
    if (unsaved()) return void message(document, 'Select “Save fees and note” first.');
    const last = current.classes.length === 2;
    if (!confirm(`Keep the accounts of ${titleOf(klass)} separately? Students and their fees stay in each class. Discounts for taking the classes together are removed${last ? ', and so is the combined note' : ''}.`)) return;
    busy(button, () => save({ action: 'separate', classId: klass.id }));
  }

  // ---------- Payments ----------
  function showPayment(row, item) {
    payment = { row, item };
    message(paymentDialog);
    $('paymentTitle').textContent = `${item ? 'Change payment' : 'Add payment'} · ${row.name}`;
    paymentForm.elements.paid_on.value = item?.paid_on ?? longDate();
    paymentForm.elements.paid_on.max = longDate();
    paymentForm.elements.amount.value = item?.amount ?? (Math.max(pendingOf(row), 0) || '');
    paymentForm.elements.mode.value = item?.mode ?? 'UPI';
    $('removePayment').hidden = !item;
    paymentDialog.showModal();
    paymentForm.elements.amount.select();
  }
  paymentForm.addEventListener('submit', (event) => { event.preventDefault(); savePayment(false); });
  function savePayment(allowDuplicate) {
    const { row, item } = payment, fields = paymentForm.elements;
    return busy(paymentForm.querySelector('[type=submit]'), async () => {
      const failed = await save({ action: 'savePayment', id: item?.id, version: item?.version, attendanceId: row.places.find(Boolean).id, paid_on: fields.paid_on.value, amount: fields.amount.value, mode: fields.mode.value, allowDuplicate }, paymentDialog);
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
        if (current && unsaved()) return void message(document, 'Select “Save fees and note” first, so that the file has the latest note.');
        await make();
      } catch (error) { console.error(error); message(document, `The file was not made: ${error.message}`); }
    });
  }
  /** The chosen account, read again because someone else may have added payments. */
  async function latest() {
    if (!current.students.length) return void message(document, 'Add a student first.');
    const { classId } = current;
    await open(classId);
    return current?.classId === classId ? current : null;
  }
  const day = (iso) => iso ? new Date(iso) : '';
  const feeText = (place) => place ? place.fee ?? 'Not set' : '';
  /** "A", "A and B" or "A, B and C" */
  const join = (texts) => texts.length > 1 ? `${texts.slice(0, -1).join(', ')} and ${texts.at(-1)}` : texts[0];
  const fileName = ({ classes }, type) => {
    const span = { start_date: classes[0].start_date, end_date: classes.map((klass) => klass.end_date || klass.start_date).sort().at(-1) };
    return `${join([...new Set(classes.map((klass) => klass.course))])} ${classDates(span)} accounts.${type}`.replace(/[\\/:*?"<>|]/g, ' ');
  };

  download($('makePdf'), async () => {
    const account = await latest();
    if (account) await ClassAccountsPdf.save(account, totals(account), { classNames: account.classes.map((klass) => titleOf(klass, account)), join, feesOf, dueOf, pendingOf, fileName: fileName(account, 'pdf') });
  });

  download($('makeExcel'), async () => {
    const account = await latest();
    if (!account) return;
    const { classes, students, joint } = account, most = Math.max(1, ...students.map((row) => row.payments.length));
    const numbers = Array.from({ length: most }, (_, i) => i), sum = (pick) => sumOf(students, pick), each = (label, pick) => [label, ...classes.map(pick)];
    downloadXlsx(fileName(account, 'xlsx'), [
      { name: 'Accounts', rows: [
        ['S No', 'Name', ...(joint ? [...classes.flatMap((klass) => [`${titleOf(klass, account)}: type`, `${titleOf(klass, account)}: fee`]), 'Total fees', 'Discount', 'Total to pay'] : ['Type', 'Total fee']),
          ...numbers.flatMap((i) => [`Date ${i + 1}`, `Amount ${i + 1}`, `Mode ${i + 1}`]), 'Total paid', 'Pending by student'],
        ...students.map((row, n) => [n + 1, row.name, ...row.places.flatMap((place) => [place ? typeName(place) : '', feeText(place)]), ...(joint ? [feesOf(row), row.discount, dueOf(row)] : []),
          ...numbers.flatMap((i) => { const item = row.payments[i]; return item ? [day(item.paid_on), item.amount, item.mode] : ['', '', '']; }), paidOf(row), pendingOf(row)]),
        ['', 'TOTAL', ...classes.flatMap((_, i) => ['', sum((row) => row.places[i]?.fee || 0)]), ...(joint ? [sum(feesOf), sum((row) => row.discount), sum(dueOf)] : []),
          ...numbers.flatMap((i) => ['', sum((row) => row.payments[i]?.amount || 0), '']), sum(paidOf), sum(pendingOf)],
      ] },
      { name: 'Totals', rows: [[joint ? 'Combined class accounts' : 'Class accounts', ''], each('Course', (klass) => klass.course), each('Dates', classDates), each('Trainer', (klass) => klass.trainer), each('Place', (klass) => klass.place), [], ...totals(account), [], ['Note', account.footnote]] },
    ]);
  });

  download($('allExcel'), async () => {
    const { accounts } = await api(null, '?all=1');
    if (!accounts.length) return void message(document, 'No class has fees or payments yet.');
    const lines = ['Discount given', 'Amount paid to Trust', 'Cash handed over (Cash*)', 'Amount with Lwks Br', 'Pending by student', 'To be refunded by Trust', 'Total to be received'];
    // A combined account is one line, with its classes joined by "+".
    const all = (account, pick) => account.classes.length > 1 ? account.classes.map(pick).join(' + ') : pick(account.classes[0]);
    const who = (row) => [code(row.student_id), row.name, row.phone], person = ['Student ID', 'Name', 'Phone'];
    const each = accounts.flatMap((account) => account.students.map((row) => ({ account, row, start: [all(account, (klass) => klass.id), all(account, (klass) => klass.course), day(account.classes[0].start_date), ...who(row)] })));
    const about = ['Class ID', 'Course', 'Class date', ...person];
    downloadXlsx(`All class accounts ${longDate()}.xlsx`, [
      { name: 'Accounts', rows: [['Class ID', 'Course', 'Start date', 'End date', 'Trainer', 'Place', 'Students', ...lines, 'Note'],
        ...accounts.map((account) => {
          const amounts = new Map(totals(account)), last = account.classes.map((klass) => klass.end_date).sort().at(-1);
          return [all(account, (klass) => klass.id), all(account, (klass) => klass.course), day(account.classes[0].start_date), day(last), all(account, (klass) => klass.trainer), all(account, (klass) => klass.place),
            account.students.length, ...lines.map((label) => amounts.get(label) ?? 0), account.footnote];
        })] },
      { name: 'Students', rows: [[...about, 'Total fees', 'Discount', 'Total to pay', 'Total paid', 'Pending by student'], ...each.map(({ row, start }) => [...start, feesOf(row), row.discount, dueOf(row), paidOf(row), pendingOf(row)])] },
      { name: 'Fees by class', rows: [[...about, 'Type', 'Fee'], ...each.flatMap(({ account, row }) => account.classes.flatMap((klass, i) => row.places[i]
        ? [[klass.id, klass.course, day(klass.start_date), ...who(row), typeName(row.places[i]), feeText(row.places[i])]] : []))] },
      { name: 'Payments', rows: [[...about, 'Paid on', 'Amount', 'Mode'], ...each.flatMap(({ row, start }) => row.payments.map((item) => [...start, day(item.paid_on), item.amount, item.mode]))] },
    ]);
  });
})();
