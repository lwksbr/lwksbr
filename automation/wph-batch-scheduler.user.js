// ==UserScript==
// @name         WPHF Batch Scheduler (Instructor)
// @namespace    lwksbr.batch-automation
// @version      1.9.0
// @description  Takes the batch details from the Batch Scheduler web page and schedules a batch, as an instructor or as an organiser, on the Organiser Portal step by step: login, create batch, venue, registration end times, control switches.
// @match        https://organisers.worldpranichealing.com/*
// @match        *://*/batch-scheduler*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        unsafeWindow
// @grant        GM_info
// @grant        GM_openInTab
// ==/UserScript==

(function () {
  'use strict';

  // On the Batch Scheduler web page, only tell the page that the script is installed.
  if (location.hostname !== 'organisers.worldpranichealing.com') {
    if (!/\/batch-scheduler(\.html)?$/i.test(location.pathname)) return;
    const version = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || 'yes';
    const mark = () => {
      if (!document.documentElement) return false;   // too early: the page has no root element yet
      document.documentElement.setAttribute('data-wph-script', version);
      document.dispatchEvent(new Event('wph-script-ready'));
      return true;
    };
    document.addEventListener('DOMContentLoaded', mark);
    if (!mark()) {
      const wait = setInterval(() => { if (mark()) clearInterval(wait); }, 20);
    }
    return;
  }

  /* ------------------------------------------------------------------ *
   * Settings / state (kept inside Tampermonkey, not in the site's storage)
   * ------------------------------------------------------------------ */
  const DEFAULTS = {
    fromDate: '',            // yyyy-mm-dd, empty = tomorrow (IST)
    toDate: '',              // yyyy-mm-dd, empty = from + 1
    role: 'Instructor',      // schedule the batch as: Instructor or Organiser
    instructor: '',          // only for Organiser: who teaches the class
    course: 'Basic Pranic Healing',
    country: 'India',
    state: 'Assam',
    city: 'Guwahati',
    town: 'Guwahati',
    venue: 'Advika Tower',
    classFee: '7500',        // Fresher row 1
    lateFee: '8500',         // Fresher row 2 (late registration)
    reviewerFee: '2000',     // Reviewer rows 1 and 2
    email: '',               // optional: only used if the browser did not autofill
    password: '',
  };
  const COURSES = ['Basic Pranic Healing', 'Advanced Pranic Healing'];
  const ROLES = ['Instructor', 'Organiser'];
  // The portal's “Select Instructor” choices for each course. Keep the same list in batch-scheduler.html.
  const INSTRUCTORS = {
    'Basic Pranic Healing': ['Arnab Bhattacharjee', 'Deepak Agarwalla', 'Jyotismita Bordoloi', 'Namita Kothari', 'Nidhi Saraogi', 'Ram Dhakal'],
    'Advanced Pranic Healing': ['Namita Kothari', 'Nidhi Saraogi', 'Ram Dhakal'],
  };

  /** Today's date in India (IST), as yyyy-mm-dd, whatever the computer's own time zone. */
  const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

  const K_SETTINGS = 'wph_settings';
  const K_JOB = 'wph_job';
  const K_LOG = 'wph_log';
  const K_INCOMING = 'wph_incoming';
  const K_BEAT = 'wph_beat';       // last time the running job's tab was known to be open

  const getSettings = () => Object.assign({}, DEFAULTS, GM_getValue(K_SETTINGS, {}));
  const saveSettings = (s) => GM_setValue(K_SETTINGS, s);
  const getJob = () => GM_getValue(K_JOB, null);
  const setJob = (j) => (j ? GM_setValue(K_JOB, j) : GM_deleteValue(K_JOB));

  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

  /*
   * A job belongs to the tab it was started in and ends when that tab is closed or left.
   * The tab id sits in sessionStorage: it survives page changes in the tab, not closing it.
   */
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2);
  const TAB = (() => {
    try {
      const id = sessionStorage.getItem('wph_tab') || newId();
      sessionStorage.setItem('wph_tab', id);
      return id;
    } catch (_) { return newId(); }
  })();
  const BEAT_MAX = 60 * 1000;      // longest page change we allow before the job counts as abandoned
  const myJob = () => { const j = getJob(); return j && j.tab === TAB ? j : null; };
  const startJob = (step, settings) => {
    GM_setValue(K_BEAT, Date.now());
    setJob({ id: newId(), tab: TAB, step, settings, started: Date.now() });
  };
  let runId = null;                // id of the job the runner is working on now
  const stopped = () => { const j = myJob(); return !!runId && !(j && j.id === runId); };

  const sleep = async (ms) => {
    await new Promise((r) => setTimeout(r, ms));
    if (stopped()) throw new Error('stopped');
  };

  /* ------------------------------------------------------------------ *
   * Date helpers
   * ------------------------------------------------------------------ */
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (n) => String(n).padStart(2, '0');
  const parseISO = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const ddmmyyyy = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  const portalDateTime = (d, time) => `${pad(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()} ${time}`;

  function resolveDates(s) {
    const from = s.fromDate ? parseISO(s.fromDate) : addDays(parseISO(todayIST()), 1);
    const to = s.toDate ? parseISO(s.toDate) : addDays(from, 1);
    return {
      from, to,
      offlineEnd: portalDateTime(to, '11:59 PM'),
      onlineEnd: portalDateTime(from, '09:00 AM'),
      feeDayStart: portalDateTime(to, '12:00 AM'),          // fee row 2 / 4
      feeDayEnd: portalDateTime(to, '11:59 PM'),
      feeEarlyEnd: portalDateTime(addDays(to, -1), '11:59 PM'), // fee row 1 / 3
    };
  }

  /** Returns a message if the settings cannot be used, otherwise ''. */
  function settingsProblem(st) {
    const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
    if (!isDate(st.fromDate)) return 'No batch details yet. Fill the form on the Batch Scheduler page and press “Open portal & schedule”.';
    if (st.fromDate === todayIST()) return 'From date cannot be today (IST). Please choose a later date.';
    if (st.fromDate < todayIST()) return 'From date is in the past (IST). Please choose a later date.';
    if (st.toDate && !isDate(st.toDate)) return 'To date is not a valid date.';
    if (st.toDate && st.toDate < st.fromDate) return 'To date is before From date.';
    if (!COURSES.includes(st.course)) return 'Please choose Basic or Advanced Pranic Healing.';
    if (!ROLES.includes(st.role)) return 'Please choose to schedule as an Instructor or as an Organiser.';
    if (st.role === 'Organiser' && !INSTRUCTORS[st.course].includes(st.instructor)) return `Please choose an instructor for ${st.course}.`;
    if (![st.classFee, st.lateFee, st.reviewerFee].every((v) => /^\d{1,6}$/.test(String(v || '')))) return 'Please fill all three fees as whole numbers.';
    for (const k of ['venue', 'country', 'state', 'city', 'town']) {
      if (!st[k] || String(st[k]).length > 80) return `Please fill ${k} (up to 80 characters).`;
    }
    return '';
  }

  /*
   * Data sent from the Batch Scheduler web page arrives in the address as
   * https://organisers.worldpranichealing.com/#wph-run=<base64url JSON>.
   * Read it as early as possible (before any login redirect) and remove it from the address.
   */
  (function captureIncoming() {
    const m = location.hash.match(/wph-run=([A-Za-z0-9_-]+)/);
    if (!m) return;
    try {
      const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
      const json = decodeURIComponent(escape(atob(b64 + '==='.slice((b64.length + 3) % 4))));
      const data = JSON.parse(json);
      const allowed = ['fromDate', 'toDate', 'role', 'instructor', 'course', 'classFee', 'lateFee', 'reviewerFee', 'venue', 'country', 'state', 'city', 'town'];
      const st = Object.assign({}, DEFAULTS, { email: getSettings().email, password: getSettings().password });
      for (const k of allowed) if (data[k] !== undefined) st[k] = String(data[k]).trim();
      GM_setValue(K_INCOMING, { st, at: Date.now() });
    } catch (_) {
      GM_setValue(K_INCOMING, { error: 'The link from the Batch Scheduler page could not be read.', at: Date.now() });
    }
    try { history.replaceState(null, '', location.pathname + location.search); } catch (_) { /* ignore */ }
  })();

  /* ------------------------------------------------------------------ *
   * DOM helpers
   * ------------------------------------------------------------------ */
  const PANEL_ID = 'wph-panel';
  const visible = (el) => !!el && !el.closest('#' + PANEL_ID) &&
    !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length) &&
    getComputedStyle(el).visibility !== 'hidden';
  const norm = (t) => (t || '').replace(/\s+/g, ' ').trim().toLowerCase();

  async function waitFor(fn, what, timeout = 20000, every = 250) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (stopped()) throw new Error('stopped');
      try { const r = fn(); if (r) return r; } catch (_) { /* keep waiting */ }
      await sleep(every);
    }
    throw new Error('Timed out waiting for: ' + what);
  }

  /** Visible clickable element whose text contains `text` (case-insensitive). */
  function findClickable(text, selector = 'a, button, [role="button"], input[type="submit"], .btn, li, div, span') {
    const t = norm(text);
    const els = [...document.querySelectorAll(selector)].filter(visible);
    // Prefer the smallest (most specific) element that matches.
    const hits = els.filter((el) => norm(el.innerText || el.value).includes(t));
    hits.sort((a, b) => (a.innerText || '').length - (b.innerText || '').length);
    return hits[0] || null;
  }

  function fire(el, ...types) {
    for (const type of types) el.dispatchEvent(new Event(type, { bubbles: true }));
  }

  /** Set an input's value so that jQuery, AngularJS, React and Vue all notice. */
  function setInputValue(el, value) {
    el.focus();
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    fire(el, 'input', 'change');
    const $ = W.jQuery;
    if ($) { try { $(el).trigger('input').trigger('change'); } catch (_) { /* ignore */ } }
  }

  function blur(el) { fire(el, 'blur'); el.blur && el.blur(); }

  /** Choose an option in a <select> (also works when it is wrapped by select2/chosen). */
  function setSelectByText(sel, text) {
    const t = norm(text);
    const opt = [...sel.options].find((o) => norm(o.text) === t) ||
                [...sel.options].find((o) => norm(o.text).includes(t));
    if (!opt) return false;
    sel.value = opt.value;
    opt.selected = true;
    fire(sel, 'input', 'change');
    const $ = W.jQuery;
    if ($) { try { $(sel).val(opt.value).trigger('change'); } catch (_) { /* ignore */ } }
    return true;
  }

  const hasOption = (sel, text) => [...sel.options].some((o) => norm(o.text) === norm(text));

  /** Find the input that belongs to a label text such as "Offline Registration End DateTime". */
  function inputByLabel(labelText) {
    const t = norm(labelText);
    const labels = [...document.querySelectorAll('label, th, td, div, span, p, h5, h6, strong, b')]
      .filter((el) => visible(el) && norm(el.innerText) === t);
    for (const lab of labels) {
      if (lab.htmlFor) { const f = document.getElementById(lab.htmlFor); if (f) return f; }
      let box = lab;
      for (let i = 0; i < 4 && box; i++) {
        box = box.parentElement;
        if (!box) break;
        const inputs = [...box.querySelectorAll('input:not([type=hidden]), textarea')].filter(visible);
        if (inputs.length === 1) return inputs[0];
        if (inputs.length > 1) {
          const after = inputs.find((inp) => lab.compareDocumentPosition(inp) & Node.DOCUMENT_POSITION_FOLLOWING);
          if (after) return after;
        }
      }
    }
    return null;
  }

  /** If a confirmation popup (SweetAlert / bootstrap modal) shows up, accept it. */
  function acceptPopup() {
    const btn = [...document.querySelectorAll('.swal2-confirm, .swal-button--confirm, .sweet-alert button.confirm, .modal.show .btn-primary, .modal.in .btn-primary')]
      .find(visible);
    if (btn) { btn.click(); return true; }
    return false;
  }

  function clickVisibleButton(text) {
    const btn = [...document.querySelectorAll('button, input[type=submit], input[type=button], a.btn')]
      .filter(visible).find((b) => norm(b.innerText || b.value) === norm(text));
    if (!btn) return false;
    btn.click();
    return true;
  }

  /** Any visible element whose own text is exactly `text` (button, link, div…); smallest wins. */
  function findExact(text) {
    const t = norm(text);
    const hits = [...document.querySelectorAll('button, input[type=submit], input[type=button], a, div, span')]
      .filter((el) => visible(el) && norm(el.innerText || el.value) === t);
    const rank = (el) => (/^(BUTTON|INPUT)$/.test(el.tagName) ? 0 : el.tagName === 'A' ? 1 : 2);
    hits.sort((x, y) => rank(x) - rank(y) || x.querySelectorAll('*').length - y.querySelectorAll('*').length);
    return hits[0] || null;
  }

  /** Mouse-like click: some widgets (select2, chosen) react to mousedown/mouseup, not click. */
  function realClick(el) {
    for (const type of ['mousedown', 'mouseup', 'click']) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
    }
  }

  function key(el, k, code) {
    for (const type of ['keydown', 'keyup']) {
      el.dispatchEvent(new KeyboardEvent(type, { key: k, code: k, keyCode: code, which: code, bubbles: true }));
    }
  }

  /** Type text into a focused box the way a keyboard does (fires real input events). */
  async function typeText(el, text) {
    el.focus();
    if (el.select) el.select();
    let ok = false;
    try { ok = document.execCommand('insertText', false, text); } catch (_) { ok = false; }
    if (!ok || el.value !== text) setInputValue(el, text);
    // Some search boxes only listen to key events.
    el.dispatchEvent(new KeyboardEvent('keydown', { key: text.slice(-1), bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', { key: text.slice(-1), bubbles: true }));
    fire(el, 'input');
    await sleep(150);
  }

  /* ---- Dropdowns: native <select> or a searchable widget (select2 / chosen / bootstrap-select) ---- */
  const WIDGET = '.select2-container, .select2, .chosen-container, .bootstrap-select, .ss-main, .choices';

  function widgetFor(sel) {
    if (visible(sel)) return sel;
    let sib = sel.nextElementSibling;
    while (sib && !sib.matches(WIDGET) && sib.tagName !== 'SELECT') sib = sib.nextElementSibling;
    if (sib && sib.matches(WIDGET) && visible(sib)) return sib;
    const box = sel.closest(WIDGET) || sel.parentElement;
    const w = box && [box, ...box.querySelectorAll(WIDGET + ', .dropdown-toggle')].find((x) => x !== sel && visible(x));
    return w || null;
  }

  /** All dropdowns on the page in on-screen order, each { sel, ui }. */
  function dropdowns() {
    return [...document.querySelectorAll('select')]
      .filter((sel) => !sel.closest('#' + PANEL_ID))
      .map((sel) => ({ sel, ui: widgetFor(sel) }))
      .filter((d) => d.ui);
  }

  const shownText = (d) => norm(d.ui === d.sel ? (d.sel.selectedOptions[0] || {}).text : d.ui.innerText);
  const isChosen = (d, text) => norm((d.sel.selectedOptions[0] || {}).text) === norm(text) ||
    shownText(d) === norm(text) || shownText(d).startsWith(norm(text));

  const SEARCH_BOX = '.select2-search__field, .select2-search input, .select2-input, .chosen-search input, ' +
    '.chosen-search-input, .bs-searchbox input, .ss-search input, .choices__input--cloned, input[type=search]';
  const OPTION = '.select2-results__option, .select2-result, .select2-results li, .chosen-results li.active-result, ' +
    '.bootstrap-select .dropdown-menu li a, .bootstrap-select .dropdown-item, .ss-option, .choices__item--choice, [role=option]';

  /**
   * Open the dropdown, type `text` into its search box, and pick the first matching option.
   * Falls back to setting the hidden <select> directly.
   */
  async function pickOption(d, text, label) {
    if (isChosen(d, text)) { log(`${label}: already “${text}”.`); return; }

    if (d.ui === d.sel) {                       // plain browser dropdown
      await waitFor(() => setSelectByText(d.sel, text), `${label} option “${text}”`, 15000);
    } else {
      const opener = d.ui.querySelector('.select2-selection, .select2-choice, .chosen-single, .chosen-choices, .dropdown-toggle, .ss-single-selected, .choices__inner') || d.ui;
      opener.scrollIntoView({ block: 'center' });
      realClick(opener);
      await sleep(400);
      const $ = W.jQuery;
      if (![...document.querySelectorAll(OPTION)].some(visible) && $ && $(d.sel).data('select2')) {
        try { $(d.sel).select2('open'); } catch (_) { /* ignore */ }
        await sleep(300);
      }
      const box = [...document.querySelectorAll(SEARCH_BOX)].find((x) => visible(x)) ||
        (document.activeElement && document.activeElement.tagName === 'INPUT' && !document.activeElement.closest('#' + PANEL_ID) ? document.activeElement : null);
      if (box) await typeText(box, text);

      const t = norm(text);
      const opt = await waitFor(() => {
        const list = [...document.querySelectorAll(OPTION)].filter((o) => visible(o) &&
          !/searching|no results|loading|please enter/i.test(o.innerText) && norm(o.innerText).includes(t));
        return list.find((o) => norm(o.innerText) === t) || list[0];
      }, `${label} option “${text}” in the list`, 15000);
      realClick(opt);
      await sleep(400);
      if (!isChosen(d, text) && box) { key(box, 'Enter', 13); await sleep(400); }
      if (!isChosen(d, text)) setSelectByText(d.sel, text);   // last resort
    }
    await sleep(300);
    if (!isChosen(d, text)) throw new Error(`${label}: could not select “${text}” (shows “${shownText(d)}”).`);
    log(`${label}: ${text} ✓`);
  }

  /** Set a date box (bootstrap-datepicker, jQuery UI, or plain text). */
  async function setDateBox(inp, date, label) {
    const want = ddmmyyyy(date);
    const $ = W.jQuery;
    if ($) {
      try {
        if ($.fn.datepicker && ($(inp).data('datepicker') || $(inp).hasClass('hasDatepicker'))) {
          $(inp).datepicker('setDate', date);
        } else if ($(inp).data('daterangepicker')) {
          $(inp).data('daterangepicker').setStartDate(want);
        }
      } catch (_) { /* fall through */ }
    }
    if (inp.value !== want) {
      inp.removeAttribute('readonly');
      await typeText(inp, want);
      fire(inp, 'change');
    }
    key(inp, 'Escape', 27);
    blur(inp);
    if ($ && $.fn.datepicker) { try { $(inp).datepicker('hide'); } catch (_) { /* ignore */ } }
    await sleep(300);
    if (inp.value !== want) throw new Error(`${label} date: could not set ${want} (shows “${inp.value}”).`);
    log(`${label} date: ${want} ✓`);
  }

  /** Write the form's fields to the log so a failure can be diagnosed from a screenshot. */
  function dumpForm() {
    const desc = (el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.name ? '[name=' + el.name + ']' : ''}` +
      `${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}`;
    const items = [...document.querySelectorAll('input, select, button')]
      .filter((el) => !el.closest('#' + PANEL_ID) && el.type !== 'hidden')
      .slice(0, 25)
      .map((el) => `${desc(el)}${visible(el) ? '' : ' (hidden)'}${el.value ? ' = ' + String(el.value).slice(0, 25) : ''}`);
    log('Page fields: ' + items.join(' | ') + (W.jQuery ? ' | jQuery ✓' : ' | no jQuery'));
  }

  /** The open bootstrap-material-datetimepicker popup (green header, calendar / clock, Cancel / OK). */
  const openPicker = () => [...document.querySelectorAll('.dtp')].find((el) => visible(el) && el.querySelector('.dtp-btn-ok'));

  /**
   * Set a "20 Dec 2026 04:39 AM" style box.
   * The portal's picker only saves on OK, so: put the target value in the box, open the picker
   * (it reads the box), then press OK through date → hour → minute.
   */
  async function setDateTimeBox(inp, val, label, closeOn) {
    inp.scrollIntoView({ block: 'center' });
    await sleep(300);
    const same = () => norm(inp.value) === norm(val);

    // 1) Material picker route
    if (document.activeElement === inp) inp.blur();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, val);
    inp.focus();
    fire(inp, 'focus');
    const $ = W.jQuery;
    let dtp = await waitFor(openPicker, 'date picker', 1500).catch(() => null);
    if (!dtp && $) { try { $(inp).trigger('focus').trigger('click'); } catch (_) { /* ignore */ } dtp = await waitFor(openPicker, 'date picker', 1500).catch(() => null); }
    if (dtp) {
      for (let i = 0; i < 5 && openPicker(); i++) {
        const ok = openPicker().querySelector('.dtp-btn-ok');
        await sleep(350 + Math.round(Math.random() * 250));
        realClick(ok);
        await sleep(350);
      }
      if (openPicker()) { const c = openPicker().querySelector('.dtp-btn-cancel, .dtp-close a'); if (c) realClick(c); }
      inp.blur();
      await sleep(300);
    } else {
      // 2) Any other picker / plain text box
      if ($) { try { const p = $(inp).data('DateTimePicker'); if (p) p.date(val); } catch (_) { /* ignore */ } }
      if (!same()) { inp.removeAttribute('readonly'); await typeText(inp, val); fire(inp, 'change'); }
      blur(inp);
      realClick(closeOn || document.body); // no Escape: it would close the dialog
      await sleep(400);
    }
    if (!same()) {                       // last resort
      setInputValue(inp, val);
      blur(inp);
      await sleep(300);
    }
    if (!same()) throw new Error(`${label}: could not set “${val}” (shows “${inp.value}”).`);
    log(`${label}: ${inp.value} ✓${dtp ? ' (picker OK)' : ''}`);
  }

  /** Input under a label, searching only inside `root` (e.g. the Update Fee dialog). */
  function inputIn(root, labelText) {
    const t = norm(labelText);
    const lab = [...root.querySelectorAll('label, div, span, p, strong, b, h5, h6')].find((el) => visible(el) && norm(el.innerText) === t);
    let box = lab;
    for (let i = 0; i < 4 && box && box !== root; i++) {
      box = box.parentElement;
      const inputs = [...box.querySelectorAll('input:not([type=hidden])')].filter(visible);
      if (inputs.length === 1) return inputs[0];
      if (inputs.length > 1) return inputs.find((x) => lab.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING);
    }
    return null;
  }

  /** Fee rows grouped by table: [[fresher1, fresher2], [reviewer1, reviewer2]]. */
  function feeTables() {
    const tables = [...document.querySelectorAll('table')].filter((t) => visible(t) && !t.closest('#' + PANEL_ID) &&
      /fees amount/i.test(t.innerText));
    return tables.map((t) => [...t.querySelectorAll('tbody tr, tr')]
      .filter((tr, i, all) => all.indexOf(tr) === i && visible(tr) && tr.querySelector('button, a.btn, a') &&
        /\d{4}/.test(tr.innerText) && !tr.querySelector('th')));
  }

  function editButtonIn(row) {
    const btns = [...row.querySelectorAll('button, a.btn, a')].filter(visible);
    const isDelete = (b) => /danger|delete|remove|trash/i.test(b.className + ' ' + b.innerHTML + ' ' + (b.title || ''));
    return btns.find((b) => !isDelete(b) && /edit|pencil|info|primary/i.test(b.className + ' ' + b.innerHTML + ' ' + (b.title || ''))) ||
      btns.find((b) => !isDelete(b));
  }

  /** Open a fee row's edit dialog, set dates, click Update Slab. */
  async function editFeeRow(tableIdx, rowIdx, name, start, end, amount) {
    // The table reloads after each save, so give the row time to appear. A missing row is an error:
    // going on would report "All done" for a batch with a wrong fee.
    const row = await waitFor(() => (feeTables()[tableIdx] || [])[rowIdx], `${name} in the fees table`, 10000).catch(() => null);
    if (!row) {
      if (stopped()) throw new Error('stopped');
      throw new Error(`Fees: ${name} was not found, so its fee was NOT set. Add or fix that row by hand, then press Continue on this page to finish the rest.`);
    }
    const btn = editButtonIn(row);
    if (!btn) throw new Error(`Fees: edit (pen) button not found for ${name}.`);
    row.scrollIntoView({ block: 'center' });
    await sleep(500);
    btn.click();
    const modal = await waitFor(() => [...document.querySelectorAll('.modal, [role=dialog], .modal-dialog')]
      .find((m) => visible(m) && /update fee|update slab/i.test(m.innerText)), 'Update Fee box', 10000);
    await sleep(700);
    const title = modal.querySelector('.modal-title, .modal-header, h4, h3') || modal;
    if (start) {
      const si = await waitFor(() => inputIn(modal, 'Start Date'), 'Start Date in Update Fee box', 5000);
      await setDateTimeBox(si, start, `${name} start`, title);
    }
    const ei = await waitFor(() => inputIn(modal, 'End Date'), 'End Date in Update Fee box', 5000);
    await setDateTimeBox(ei, end, `${name} end`, title);
    if (amount) {
      for (const lab of ['Fees Amount', 'Minimum Registration Amount']) {
        const box = await waitFor(() => inputIn(modal, lab), `${lab} in Update Fee box`, 5000);
        box.scrollIntoView({ block: 'center' });
        await typeText(box, String(amount));
        fire(box, 'change');
        blur(box);
        await sleep(300);
        if (box.value !== String(amount)) throw new Error(`${name}: could not set ${lab} to ${amount} (shows “${box.value}”).`);
      }
    }
    await sleep(400);
    const upd = [...modal.querySelectorAll('button, input[type=submit], a.btn')].find((b) => visible(b) && /update slab/i.test(b.innerText || b.value));
    if (!upd) throw new Error('Fees: “Update Slab” button not found.');
    realClick(upd);
    // Wait for the dialog to close; if it stays open, report its error text.
    const closed = await waitFor(() => !visible(modal) || !document.contains(modal), 'Update Fee box to close', 8000).catch(() => false);
    acceptPopup();
    if (!closed) {
      const err = [...modal.querySelectorAll('.alert, .text-danger, .error, .help-block, .invalid-feedback')].filter(visible)
        .map((e) => e.innerText.trim()).filter(Boolean).join(' / ');
      throw new Error(`Fees: ${name} was not saved${err ? ': ' + err : ' (Update Fee box stayed open)'}.`);
    }
    log(`Fees: ${name} → ${start ? start + ' – ' : 'end '}${end}${amount ? ', ₹' + amount : ''} ✓`);
    await sleep(1500 + Math.round(Math.random() * 500)); // let the table refresh
  }

  const WHATSAPP_URL = 'https://api.whatsapp.com/send?phone=917578039696&text=';

  /** The WhatsApp message: class name, dates as dd-Mmm-yy, and the class link. */
  function whatsAppMessage(s, code) {
    const d = resolveDates(s);
    const short = (x) => `${pad(x.getDate())}-${MONTHS[x.getMonth()]}-${pad(x.getFullYear() % 100)}`;
    return [
      s.course,
      `${short(d.from)} to ${short(d.to)}`,
      '',
      `https://mcks.ph/${code}`,
      '',
      'Copy this link and share it anywhere.',
    ].join('\n');
  }

  /** Click the “Click To Copy” icon next to Public Link and catch the text it copies. */
  async function copyPublicLink() {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    await sleep(1200);
    const pub = findClickable('Public Link', 'a');
    // The copy icon: an element with a copy-ish class/title right after "Public Link".
    const cands = [...document.querySelectorAll('a, button, i, span, svg')].filter((el) => visible(el) &&
      /copy|clipboard|clone/i.test((el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className) + ' ' +
        (el.title || '') + ' ' + (el.getAttribute('data-original-title') || '') + ' ' + (el.getAttribute('data-clipboard-text') ? 'clipboard' : '')));
    const near = (el) => (pub ? Math.abs(el.getBoundingClientRect().top - pub.getBoundingClientRect().top) +
      Math.abs(el.getBoundingClientRect().left - pub.getBoundingClientRect().right) : 0);
    cands.sort((a, b) => near(a) - near(b));
    const icon = cands[0];
    if (!icon) throw new Error('Copy icon next to “Public Link” not found.');
    const target = icon.closest('a, button, [data-clipboard-text], [onclick]') || icon;

    // 1) The link may be written on the icon itself.
    for (const el of [target, icon]) {
      for (const at of ['data-clipboard-text', 'data-link', 'data-url', 'data-copy', 'data-text', 'href']) {
        const v = el.getAttribute && el.getAttribute(at);
        if (v && /^https?:\/\//.test(v)) { realClick(target); return v; }
      }
    }
    // 2) Catch what the click copies.
    let caught = '';
    const onCopy = (e) => {
      const sel = String(window.getSelection ? window.getSelection() : '');
      const ae = document.activeElement;
      caught = caught || (e.clipboardData && e.clipboardData.getData('text/plain')) || sel ||
        (ae && (ae.tagName === 'TEXTAREA' || ae.tagName === 'INPUT') ? ae.value : '');
    };
    document.addEventListener('copy', onCopy, true);
    const clip = W.navigator && W.navigator.clipboard;
    const origWrite = clip && clip.writeText;
    if (clip && origWrite) {
      try { clip.writeText = function (t) { caught = caught || String(t); return origWrite.apply(clip, arguments); }; } catch (_) { /* read-only */ }
    }
    // Copy icons often build a hidden box holding the link, select it and copy: watch for that box.
    const isLink = (v) => typeof v === 'string' && /^\s*https?:\/\/\S+\s*$/.test(v);
    const mo = new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        for (const el of [n, ...n.querySelectorAll('textarea, input')]) {
          if ((el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') && isLink(el.value)) caught = caught || el.value.trim();
        }
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });
    const doc = W.document;
    const origExec = doc.execCommand;
    try {
      doc.execCommand = function (cmd) {
        if (/copy/i.test(cmd)) {
          const ae = doc.activeElement;
          const v = (ae && 'value' in ae && isLink(ae.value)) ? ae.value : String(doc.getSelection ? doc.getSelection() : '');
          if (isLink(v)) caught = caught || v.trim();
        }
        return origExec.apply(doc, arguments);
      };
    } catch (_) { /* ignore */ }
    realClick(target);
    await sleep(800);
    mo.disconnect();
    try { delete doc.execCommand; if (doc.execCommand !== origExec) doc.execCommand = origExec; } catch (_) { /* ignore */ }
    document.removeEventListener('copy', onCopy, true);
    if (clip && origWrite) { try { clip.writeText = origWrite; } catch (_) { /* ignore */ } }
    if (caught) return caught.trim();
    // 3) Read the clipboard (the browser may ask for permission once).
    try { const t = await navigator.clipboard.readText(); if (/^https?:\/\//.test(t.trim())) return t.trim(); } catch (_) { /* denied */ }
    return '';
  }

  async function sendWhatsAppLink(s) {
    log('Copying the class link…');
    const link = await copyPublicLink();
    if (!link) throw new Error('Could not read the copied link. Click the copy icon by hand and send it on WhatsApp.');
    const code = link.replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop();
    if (!code) throw new Error('Copied link has no code after the last “/”: ' + link);
    const url = WHATSAPP_URL + encodeURIComponent(whatsAppMessage(s, code));
    log(`Link: ${link} → code ${code}. Opening WhatsApp in a new tab…`);
    finishing = true;              // this tab change is ours: do not treat it as leaving the job
    if (typeof GM_openInTab === 'function') GM_openInTab(url, { active: true, insert: true });
    else window.open(url, '_blank');
  }

  /* ------------------------------------------------------------------ *
   * Steps
   * ------------------------------------------------------------------ */
  const LOGIN_FAILED = 'Login did not go through. It was tried once and will not be tried again. ' +
    'Sign in by hand (click into the password box first), then press Continue.';

  async function stepLogin(s) {
    log('Logging in…');
    const email = await waitFor(() => [...document.querySelectorAll('input[type=email], input[name*=email i], input[type=text]')].find(visible), 'email field');
    const pass = await waitFor(() => [...document.querySelectorAll('input[type=password]')].find(visible), 'password field');
    await sleep(800); // give the browser's autofill a moment
    if (!email.value && s.email) setInputValue(email, s.email);
    if (!pass.value && s.password) setInputValue(pass, s.password);
    const btn = await waitFor(() => findClickable('Login to Dashboard', 'button, input[type=submit], a'), 'Login button');
    btn.click();
    log('Login clicked. Waiting for the portal…');
    // A successful login leaves this page. Still here after 20 s: it failed, so stop instead of trying again.
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      if (![...document.querySelectorAll('input[type=password]')].some(visible)) return;
    }
    throw new Error(LOGIN_FAILED);
  }

  async function stepOpenCreateBatch() {
    log('Clicking “Create Batch”…');
    const link = findClickable('Create Batch', 'a');
    if (link) link.click(); else location.href = '/prescheduleBatch';
  }

  const formPath = (s) => `/schedule${s.role}Batch`;   // /scheduleInstructorBatch or /scheduleOrganiserBatch

  async function stepChooseRole(s) {
    log(`Clicking “Schedule batch as a ${s.role}”…`);
    const cardText = new RegExp('schedule\\s+batch\\s+as\\s+a?n?\\s*' + s.role, 'i');
    const card = await waitFor(() => {
      const hits = [...document.querySelectorAll('a, div')].filter((el) => visible(el) &&
        cardText.test(el.innerText || ''));
      hits.sort((a, b) => a.innerText.length - b.innerText.length);
      return hits.find((h) => h.tagName === 'A') || hits.find((h) => h.closest('a')) || hits[0];
    }, `${s.role} card`, 10000).catch(() => null);
    if (card) (card.closest('a') || card).click(); else location.href = formPath(s);
  }

  /** Organiser form only: the “Select Instructor” dropdown, which fills itself after the course is chosen. */
  async function pickInstructor(s, courseDd) {
    const dd = await waitFor(() => dropdowns().find((x) => x.sel !== courseDd.sel && hasOption(x.sel, s.instructor)),
      `“${s.instructor}” in the Select Instructor list for ${s.course}`, 15000);
    await pickOption(dd, s.instructor, 'Instructor');
  }

  async function stepScheduleForm(s) {
    const d = resolveDates(s);
    log(`Filling schedule form: ${ddmmyyyy(d.from)} → ${ddmmyyyy(d.to)}, ${s.course}${s.role === 'Organiser' ? ', instructor ' + s.instructor : ''}`);
    try {
      // --- Dates: the two visible dd/mm/yyyy boxes (From, To)
      const dateInputs = await waitFor(() => {
        const list = [...document.querySelectorAll('input')].filter((i) => visible(i) && /^\d{2}\/\d{2}\/\d{4}$/.test(i.value));
        return list.length >= 2 ? list : null;
      }, 'date boxes');
      await setDateBox(dateInputs[0], d.from, 'From');
      await setDateBox(dateInputs[1], d.to, 'To');
      if (dateInputs[0].value !== ddmmyyyy(d.from)) await setDateBox(dateInputs[0], d.from, 'From'); // range pickers can nudge it
      document.body.click();
      await sleep(300);

      // --- Dropdowns in screen order: Course, Country, State, City
      const all = await waitFor(() => { const l = dropdowns(); return l.length >= 4 ? l : null; }, 'the 4 dropdowns (course, country, state, city)');
      const courseDd = all.find((x) => [...x.sel.options].some((o) => /pranic|arhatic|kriyashakti/i.test(o.text)) ||
        /pranic|arhatic/i.test(shownText(x))) || all[0];
      await pickOption(courseDd, s.course, 'Course');
      if (s.role === 'Organiser') {
        await sleep(1500); // the instructor list reloads after the course
        await pickInstructor(s, courseDd);
      }

      const place = dropdowns().filter((x) => x.sel !== courseDd.sel);
      const ci = place.findIndex((x) => hasOption(x.sel, s.country) || shownText(x) === norm(s.country));
      if (ci < 0 || place.length < ci + 3) throw new Error('Could not find the Country / State / City dropdowns.');
      await pickOption(place[ci], s.country, 'Country');
      await sleep(800);
      const stateDd = dropdowns().filter((x) => x.sel !== courseDd.sel)[ci + 1];
      await pickOption(stateDd, s.state, 'State');
      await sleep(1200); // city list loads after the state
      let cityDd = dropdowns().filter((x) => x.sel !== courseDd.sel)[ci + 2];
      if (cityDd.sel.options.length <= 1) {
        // State was already set, so the city list may never have loaded: nudge the state box.
        log('City list empty, reloading it from the state…');
        fire(stateDd.sel, 'change');
        if (W.jQuery) { try { W.jQuery(stateDd.sel).trigger('change'); } catch (_) { /* ignore */ } }
        await waitFor(() => cityDd.sel.options.length > 1, 'city list to load', 10000).catch(() => null);
        cityDd = dropdowns().filter((x) => x.sel !== courseDd.sel)[ci + 2];
      }
      await pickOption(cityDd, s.city, 'City');

      // --- Town
      const town = await waitFor(() => [...document.querySelectorAll('input')].find((i) => visible(i) &&
        /town/i.test((i.placeholder || '') + (i.name || '') + (i.id || ''))), 'Town box');
      await typeText(town, s.town);
      fire(town, 'change');
      blur(town);
      await sleep(400);
      if (town.value !== s.town) throw new Error(`Town: could not type “${s.town}”.`);
      log(`Town: ${s.town} ✓`);

      // --- A late reload of the instructor list falls back to its first name: check again before Submit
      if (s.role === 'Organiser') await pickInstructor(s, courseDd);

      // --- Submit (the green button)
      log('Clicking Submit…');
      const submit = await waitFor(() => findExact('Submit'), 'Submit button', 5000);
      submit.scrollIntoView({ block: 'center' });
      await sleep(300);
      realClick(submit);
      await sleep(1500);
      acceptPopup();

      // If we are still here after a few seconds, report the page's error message.
      const start = location.pathname;
      for (let i = 0; i < 16 && location.pathname === start; i++) await sleep(500);
      if (location.pathname === start) {
        const err = [...document.querySelectorAll('.alert-danger, .alert-error, .text-danger, .error, .invalid-feedback, .help-block, .swal2-html-container, .toast-message')]
          .filter(visible).map((e) => e.innerText.trim()).filter(Boolean).join(' / ');
        throw new Error('Still on the form after Submit' + (err ? ': ' + err : '.'));
      }
    } catch (e) {
      if (e.message !== 'stopped') dumpForm();
      throw e;
    }
  }

  async function stepOpenEdit() {
    log('Batch created. Clicking “Edit Batch Details”…');
    const btn = await waitFor(() => findClickable('Edit Batch Details', 'a, button'), 'Edit Batch Details button');
    btn.click();
  }

  async function stepEditBatch(s) {
    const d = resolveDates(s);

    // ---------------- Contact details → venue
    await waitFor(() => findClickable('Contact Details', 'a, li, button'), 'Contact Details tab');
    const contactTab = findClickable('Contact Details', 'a');
    if (contactTab && !/contact_details/.test(location.hash)) { contactTab.click(); await sleep(800); }

    const venue = await waitFor(() => inputByLabel('Search Venue') ||
      [...document.querySelectorAll('input')].find((i) => visible(i) && /venue|location|search/i.test(i.placeholder || i.name || i.id || '')),
    'Search Venue field');
    // Scroll down to the venue box, then pause 2–3 s (random) like a person would.
    venue.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const pause = 2000 + Math.round(Math.random() * 1000);
    log(`Waiting ${(pause / 1000).toFixed(1)} s, then typing venue “${s.venue}” slowly…`);
    await sleep(pause);

    const want = norm(s.venue);
    // Suggestion rows: Google's .pac-item, or any list row under the box that starts with the venue text.
    const suggestions = () => {
      const pac = [...document.querySelectorAll('.pac-container .pac-item')].filter(visible);
      if (pac.length) return pac;
      const top = venue.getBoundingClientRect().bottom - 2;
      return [...document.querySelectorAll('li, a, [role=option], .dropdown-item, div, span')]
        .filter((el) => el !== venue && !el.contains(venue) && visible(el) &&
          el.getBoundingClientRect().top >= top && el.getBoundingClientRect().top < top + 400 &&
          norm(el.innerText).startsWith(want) && el.querySelectorAll('li, div').length < 3)
        .sort((x, y) => x.getBoundingClientRect().top - y.getBoundingClientRect().top);
    };
    // "Selected Venue" panel gets the address once a suggestion is chosen.
    const venueChosen = () => {
      const lab = [...document.querySelectorAll('label, div, span, td, th')].find((el) => visible(el) && norm(el.innerText) === 'selected venue');
      let box = lab && lab.parentElement;
      for (let i = 0; i < 3 && box && !norm(box.innerText).replace('selected venue', '').trim(); i++) box = box.parentElement;
      return !!box && norm(box.innerText).replace('selected venue', '').includes(want.split(' ')[0]);
    };

    const typeSlowly = async (text) => {
      venue.focus();
      for (const ch of text) {
        venue.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
        let ok = false;
        try { ok = document.execCommand('insertText', false, ch); } catch (_) { ok = false; }
        if (!ok) {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(venue, venue.value + ch);
          venue.dispatchEvent(new Event('input', { bubbles: true }));
        }
        venue.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true }));
        await sleep(150 + Math.round(Math.random() * 200));
      }
    };

    venue.focus();
    venue.select && venue.select();
    try { document.execCommand('delete'); } catch (_) { /* ignore */ }
    if (venue.value) setInputValue(venue, '');
    await typeSlowly(s.venue);

    // Wait for the list; if it does not appear, retype the last letter to wake it up (up to 3 times).
    let list = [];
    for (let attempt = 0; attempt < 4 && !list.length; attempt++) {
      list = await waitFor(() => { const l = suggestions(); return l.length ? l : null; }, 'venue suggestions', 6000).catch(() => []);
      if (!list.length && attempt < 3) {
        log('No suggestions yet, retyping the last letter…');
        venue.focus();
        venue.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', keyCode: 8, bubbles: true }));
        try { document.execCommand('delete'); } catch (_) { /* ignore */ }
        if (norm(venue.value) === want) setInputValue(venue, s.venue.slice(0, -1));
        await sleep(400);
        await typeSlowly(s.venue.slice(-1));
      }
    }
    if (!list.length) throw new Error('No venue suggestions appeared after typing “' + s.venue + '”.');
    const first = list[0];
    log('Selecting first suggestion: ' + first.innerText.replace(/\s+/g, ' ').trim().slice(0, 80));
    await sleep(400 + Math.round(Math.random() * 400));

    // Google's list picks with ArrowDown + Enter; other lists with a click.
    venue.focus();
    key(venue, 'ArrowDown', 40);
    await sleep(250);
    key(venue, 'Enter', 13);
    await sleep(1200);
    if (!venueChosen()) {
      const again = suggestions()[0] || first;
      if (document.contains(again)) { realClick(again); await sleep(1200); }
    }
    log(venueChosen() ? 'Venue selected ✓' : 'Venue picked (could not confirm the Selected Venue box; check it).');
    await sleep(1000); // "click update after a gap of one second"
    if (!clickVisibleButton('Update')) throw new Error('Update button (Contact Details) not found');
    log('Contact details updated.');
    await sleep(2000);

    // ---------------- Registration
    log('Opening Registration tab…');
    (await waitFor(() => findClickable('Registration', 'a'), 'Registration tab')).click();
    const offline = await waitFor(() => inputByLabel('Offline Registration End DateTime'), 'Offline Registration End field');
    const online = await waitFor(() => inputByLabel('Online Registration End DateTime'), 'Online Registration End field');
    await setDateTimeBox(offline, d.offlineEnd, 'Offline Registration End');
    await setDateTimeBox(online, d.onlineEnd, 'Online Registration End');
    document.body.click();
    log(`Offline end: ${d.offlineEnd} · Online end: ${d.onlineEnd}`);
    await sleep(500);
    if (!clickVisibleButton('Update')) throw new Error('Update button (Registration) not found');
    log('Registration updated.');
    await sleep(2000);

    // ---------------- Fees: rows 2 and 4 first (the To day), then rows 1 and 3 (end the day before)
    log('Opening Fees…');
    const feesTab = findClickable('Fees', 'a') || findClickable('Accounting', 'a');
    if (feesTab) feesTab.click();
    await sleep(1200);
    if (!/\/fees/i.test(location.hash) && /edit\//i.test(location.hash)) {
      location.hash = location.hash.replace(/edit\/[^/?]+/, 'edit/fees');
    }
    await waitFor(() => feeTables().some((t) => t.length), 'Fees tables (Fresher / Reviewer)', 15000);
    await sleep(800);
    const names = ['Fresher', 'Reviewer'];
    const tableCount = Math.max(names.length, feeTables().length); // both tables are required
    for (let t = 0; t < tableCount; t++) {
      await editFeeRow(t, 1, `${names[t] || 'Table ' + (t + 1)} row 2`, d.feeDayStart, d.feeDayEnd, t === 0 ? s.lateFee : s.reviewerFee);
    }
    for (let t = 0; t < tableCount; t++) {
      await editFeeRow(t, 0, `${names[t] || 'Table ' + (t + 1)} row 1`, null, d.feeEarlyEnd, t === 0 ? s.classFee : s.reviewerFee);
    }
    log('Fees updated.');

    // ---------------- Control: all switches on
    log('Opening Control tab…');
    (await waitFor(() => findClickable('Control', 'a'), 'Control tab')).click();
    await waitFor(() => findClickable('Show In Schedule', 'label, div, span, p, h5, h6, strong'), 'Control switches');
    await sleep(800);
    const panel = findClickable('Control Details', 'div, h3, h4, h5')?.closest('.panel, .card, .tab-pane, .box') || document;
    const boxes = [...panel.querySelectorAll('input[type=checkbox]')].filter((c) => !c.closest('#' + PANEL_ID) &&
      (visible(c) || visible(c.parentElement)));
    let switched = 0;
    for (const cb of boxes) {
      if (cb.checked) continue;
      const target = visible(cb) ? cb : (cb.closest('label') || cb.parentElement);
      target.click();
      await sleep(600);
      if (!cb.checked) { cb.checked = true; fire(cb, 'change'); }
      switched++;
      acceptPopup();
      await sleep(600);
    }
    log(`Control: ${boxes.length} switch(es) found, ${switched} turned on.`);
    if (clickVisibleButton('Update')) { log('Control updated.'); await sleep(1500); }

    // ---------------- Share link → WhatsApp
    await sendWhatsAppLink(s);
  }

  /* ------------------------------------------------------------------ *
   * Runner: works out the next step from the page we are on
   * ------------------------------------------------------------------ */
  let running = false;
  let finishing = false;   // the WhatsApp tab is being opened as the last step
  let leaving = false;     // this page is being replaced by the next one (not a tab change)

  function endJob(why) {
    setJob(null);
    setStatus('Stopped');
    log(why);
  }

  /** On page load: drop a job left behind by a closed tab. */
  function endAbandonedJob() {
    const job = getJob();
    if (!job) return;
    const fresh = Date.now() - GM_getValue(K_BEAT, 0) < BEAT_MAX;
    if (job.tab === TAB && fresh) return;
    if (job.tab !== TAB && fresh && document.hidden) return; // opened in the background; the job's own tab is still in front
    endJob('The previous job was ended because its portal tab was closed or left. Press Continue, or send the batch again from the Batch Scheduler page.');
  }

  function onHidden() {
    if (!document.hidden || leaving || finishing || !myJob()) return;
    endJob('■ Stopped: you left the portal tab. Check what was already done on the portal before you press Continue.');
  }

  async function resume() {
    const job = myJob();
    if (!job || running) return;
    if (document.hidden) { onHidden(); return; }
    running = true;
    runId = job.id;
    const s = Object.assign({}, DEFAULTS, job.settings);
    const path = location.pathname;
    try {
      const loginBox = [...document.querySelectorAll('input[type=password]')].some(visible);
      if (/\/login/i.test(path) || loginBox) {
        if (job.loginTried) throw new Error(LOGIN_FAILED); // back on the login page after trying
        setJob({ ...job, loginTried: true });
        await stepLogin(s);
      } else if (/\/schedule(Instructor|Organiser)Batch/i.test(path)) {
        if (job.step !== 'submitted' && !path.toLowerCase().includes(formPath(s).toLowerCase())) {
          // The other role's form is open: go to the right one, once.
          if (job.formOpened) throw new Error(`The portal did not open the ${s.role} form.`);
          setJob({ ...job, formOpened: true });
          log(`Opening the ${s.role} form…`);
          location.href = formPath(s);
        } else if (job.step === 'submitted') { log('Waiting for the new batch page…'); }
        else { setJob({ ...job, step: 'submitted' }); await stepScheduleForm(s); }
      } else if (/\/prescheduleBatch/i.test(path)) {
        await stepChooseRole(s);
      } else if (/\/batch\/\d+/i.test(path) && job.step === 'submitted') {
        setJob({ ...job, step: 'editing', batchId: path.match(/\d+/)[0] });
        await stepOpenEdit();
      } else if (/\/batching/i.test(path) && job.step === 'editing') {
        await stepEditBatch(s);
        setJob(null);
        log('✅ All done for batch ' + (job.batchId || '') + '.');
        setStatus('Done');
      } else if (job.step === 'start') {
        await stepOpenCreateBatch();
      } else {
        log('Waiting… (step: ' + job.step + ')');
      }
    } catch (e) {
      if (e.message !== 'stopped' && !stopped()) {
        log('❌ ' + e.message);
        log('Stopped. Fix this step by hand and press Continue, or send the batch again from the Batch Scheduler page.');
        setJob(null);
        setStatus('Error');
      } else if (!getJob()) setStatus('Stopped');
    } finally {
      const done = runId;
      running = false;
      finishing = false;
      runId = null;
      const next = myJob();
      if (next && next.id !== done) setTimeout(resume, 0); // Stop, then Continue while the old run was ending
    }
  }

  /* ------------------------------------------------------------------ *
   * Panel: status, progress log, Continue and Stop.
   * The batch details come only from the Batch Scheduler web page.
   * ------------------------------------------------------------------ */
  function log(msg) {
    const lines = GM_getValue(K_LOG, []);
    const t = new Date().toLocaleTimeString();
    lines.push(`[${t}] ${msg}`);
    GM_setValue(K_LOG, lines.slice(-60));
    renderLog();
    console.log('[WPH Batch]', msg);
  }
  function renderLog() {
    const box = document.getElementById('wph-log');
    if (box) { box.textContent = GM_getValue(K_LOG, []).join('\n'); box.scrollTop = box.scrollHeight; }
  }
  function setStatus(t) { const el = document.getElementById('wph-status'); if (el) el.textContent = t; }

  /** The batch details as short lines, for the panel and the confirmation boxes. */
  function batchLines(st) {
    const d = resolveDates(st);
    return [
      `Schedule as: ${st.role}`,
      ...(st.role === 'Organiser' ? [`Instructor: ${st.instructor}`] : []),
      `Course: ${st.course}`,
      `Dates: ${ddmmyyyy(d.from)} to ${ddmmyyyy(d.to)}`,
      `Place: ${st.town}, ${st.city}, ${st.state} · Venue: ${st.venue}`,
      `Fees: class ₹${st.classFee}, late ₹${st.lateFee}, reviewer ₹${st.reviewerFee}`,
      `Registration ends: offline ${d.offlineEnd}, online ${d.onlineEnd}`,
    ];
  }

  /** Show the batch details last received from the web page. */
  function renderBatch() {
    const box = document.getElementById('wph-batch');
    if (!box) return;
    const st = getSettings();
    box.textContent = st.fromDate ? batchLines(st).join('\n')
      : 'No batch details yet. Fill the form on the Batch Scheduler page and press “Open portal & schedule”.';
  }

  /** Carry on after a stop, with the details last received from the web page. */
  function continueBatch() {
    if (myJob()) { log('Already running.'); return; }
    const st = getSettings();
    const problem = settingsProblem(st);
    if (problem) { alert('Batch Scheduler: ' + problem); return; }
    // On a batch page already? Carry on with that batch instead of creating a new one.
    const onEdit = /\/batching/i.test(location.pathname);
    const onBatch = /\/batch\/\d+/i.test(location.pathname);
    const step = onEdit ? 'editing' : onBatch ? 'submitted' : 'start';
    const ask = step === 'start' ? 'Create a NEW batch with these details?' : 'Continue with the batch open on this page, using these details?';
    if (!confirm([ask, '', ...batchLines(st)].join('\n'))) return;
    GM_setValue(K_LOG, []);
    startJob(step, st);
    setStatus('Running');
    log(step === 'start' ? 'Started.' : 'Started: continuing with the batch open on this page.');
    resume();
  }

  function buildPanel() {
    if (document.getElementById(PANEL_ID)) return;
    const wrap = document.createElement('div');
    wrap.id = PANEL_ID;
    wrap.innerHTML = `
<style>
#${PANEL_ID}{position:fixed;right:16px;bottom:16px;z-index:2147483647;width:330px;font:13px/1.4 system-ui,Segoe UI,Arial,sans-serif;color:#222;background:#fff;border:1px solid #c9b6c9;border-radius:10px;box-shadow:0 8px 30px rgba(0,0,0,.25)}
#${PANEL_ID} header{display:flex;align-items:center;justify-content:space-between;padding:8px 12px;background:#4a1f3d;color:#fff;border-radius:10px 10px 0 0;cursor:pointer}
#${PANEL_ID} header b{font-size:14px}
#${PANEL_ID} .body{padding:10px 12px;max-height:70vh;overflow-y:auto;overflow-x:hidden}
#${PANEL_ID}.min .body{display:none}
#${PANEL_ID} .btns{display:flex;gap:6px;margin-top:10px}
#${PANEL_ID} button{flex:1;padding:7px;border:0;border-radius:6px;font:inherit;font-weight:600;cursor:pointer}
#${PANEL_ID} .go{background:#2a9d8f;color:#fff}#${PANEL_ID} .stop{background:#e76f51;color:#fff}#${PANEL_ID} .clr{background:#eee;flex:0 0 60px}
#wph-batch{white-space:pre-wrap;font-size:12px}
#wph-log{margin-top:8px;height:120px;overflow:auto;white-space:pre-wrap;background:#f7f3f7;border-radius:6px;padding:6px;font:11px/1.35 Consolas,monospace}
</style>
<header id="wph-head"><b>⚡ Batch Scheduler <small style="opacity:.7;font-weight:400">v${typeof GM_info !== 'undefined' ? GM_info.script.version : ''}</small></b><span id="wph-status">${myJob() ? 'Running' : 'Ready'}</span></header>
<div class="body">
  <div id="wph-batch"></div>
  <div class="btns">
    <button class="go" id="wph-go" title="Carry on after a stop">▶ Continue</button>
    <button class="stop" id="wph-stop">■ Stop</button>
    <button class="clr" id="wph-clr" title="Clear log">Clear</button>
  </div>
  <div id="wph-log"></div>
</div>`;
    document.body.appendChild(wrap);

    const $id = (i) => document.getElementById(i);
    if (GM_getValue('wph_min', false) && !myJob()) wrap.classList.add('min');
    $id('wph-head').onclick = () => { wrap.classList.toggle('min'); GM_setValue('wph_min', wrap.classList.contains('min')); };
    $id('wph-go').onclick = continueBatch;
    $id('wph-stop').onclick = () => { setJob(null); setStatus('Stopped'); log('Stopped by you.'); };
    $id('wph-clr').onclick = () => { GM_setValue(K_LOG, []); renderLog(); };
    renderBatch();
    renderLog();
  }

  /** Data from the Batch Scheduler web page: confirm, then start. */
  function handleIncoming() {
    const inc = GM_getValue(K_INCOMING, null);
    if (!inc) return;
    GM_deleteValue(K_INCOMING);
    if (Date.now() - inc.at > 5 * 60 * 1000) return;           // stale
    if (inc.error) { log('❌ ' + inc.error); return; }
    const st = inc.st;
    const problem = settingsProblem(st);
    if (problem) { log('❌ From the web page: ' + problem); alert('Batch Scheduler: ' + problem); return; }
    if (getJob() && !confirm('A batch is already being scheduled. Stop it and start this new one?')) return;
    const ok = confirm(['Schedule this batch on the Organiser Portal?', '', ...batchLines(st)].join('\n'));
    if (!ok) { log('Batch from the web page was not started (you chose Cancel).'); return; }
    saveSettings(st);
    GM_setValue(K_LOG, []);
    startJob('start', st);
    document.getElementById(PANEL_ID).classList.remove('min');
    renderBatch();
    setStatus('Running');
    log('Started from the Batch Scheduler web page.');
  }

  function main() {
    endAbandonedJob();
    buildPanel();
    handleIncoming();
    resume();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(main, 300));
  else setTimeout(main, 300);
  // The edit page uses #/hash routes, and some pages swap content without reloading.
  window.addEventListener('hashchange', () => setTimeout(resume, 600));
  window.addEventListener('pagehide', () => { leaving = true; });   // comes before visibilitychange when the page changes
  window.addEventListener('pageshow', () => { leaving = false; });
  document.addEventListener('visibilitychange', onHidden);
  let lastPath = location.pathname;
  setInterval(() => {
    if (myJob()) GM_setValue(K_BEAT, Date.now());
    if (!document.body) return;
    if (!document.getElementById(PANEL_ID)) buildPanel();
    if (location.pathname !== lastPath) { lastPath = location.pathname; setTimeout(resume, 800); }
  }, 1000);
})();
