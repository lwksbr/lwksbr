// Helpers shared by students.html and class-accounts.html. Load it before the page's own script.
window.Records = (() => {
  'use strict';
  /** el('td', { className: 'x', onclick: fn }, 'text', child) - text is never treated as HTML. */
  function el(tag, props, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((child) => child !== null && child !== undefined));
    return node;
  }
  const option = (value, text) => el('option', { value: String(value) }, text);
  const simple = (text) => String(text || '').toLocaleLowerCase().replace(/\s+/g, ' ').trim();
  const code = (id) => 'S' + String(id).padStart(4, '0');
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function showDate(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-');
    return `${Number(d)} ${MONTHS[m - 1]} ${y}`;
  }
  function classDates(item) {
    if (!item.start_date) return 'Date not known';
    if (!item.end_date || item.end_date === item.start_date) return showDate(item.start_date);
    const [y1, m1, d1] = item.start_date.split('-'), [y2, m2] = item.end_date.split('-');
    const start = y1 !== y2 ? showDate(item.start_date) : m1 !== m2 ? `${Number(d1)} ${MONTHS[m1 - 1]}` : String(Number(d1));
    return `${start}–${showDate(item.end_date)}`;
  }
  const classLabel = (item) => [classDates(item), item.trainer, item.place].filter(Boolean).join(' · ');

  let toastTimer;
  function toast(text) {
    const box = document.getElementById('toast');
    box.textContent = text;
    if (box.matches(':popover-open')) box.hidePopover();
    box.showPopover(); // a popover is drawn above open dialogs
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => box.hidePopover(), 3500);
  }
  function message(dialog, ...content) {
    const box = dialog.querySelector('[data-message]');
    box.className = 'message';
    box.replaceChildren(...content);
    box.hidden = !content.length;
    if (content.length) box.scrollIntoView({ block: 'nearest' });
    return box;
  }

  class ApiError extends Error {
    constructor(text, result) { super(text); this.result = result; }
  }
  async function api(path, body, query = '') {
    let response, result;
    try {
      response = await fetch(path + query, body
        ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), redirect: 'manual' }
        : { cache: 'no-store', redirect: 'manual' });
      // Cloudflare Access answers with a redirect once the sign-in has run out.
      if (response.type === 'opaqueredirect') throw new ApiError('Your sign-in has ended. Reload the page and sign in again.', {});
      result = await response.json();
    } catch (error) {
      throw error instanceof ApiError ? error : new ApiError(body ? 'No answer from the server, so this may not be saved. Check the internet, reload the page and look before trying again.' : 'Could not reach the server. Check the internet and reload the page.', {});
    }
    if (!response.ok) throw new ApiError(result.error || 'Something went wrong.', result);
    return result;
  }

  /** Runs one save with its button switched off, so a double click cannot save twice. */
  async function busy(button, work) {
    button.disabled = true;
    try { await work(); } finally { button.disabled = false; }
  }

  const longDate = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  function matchStudent(student, text) {
    if (!text) return true;
    const digits = text.replace(/[\s+()-]/g, '');
    if (/^\d{4,}$/.test(digits)) return student.find.includes(digits) || (digits.length > 10 && student.find.includes(digits.slice(-10)));
    return text.split(' ').every((word) => student.find.includes(word));
  }

  /**
   * Shows #gate until a permitted person has signed in, then calls load() and shows #app.
   * clear() must forget every record. See sign-in-status.js for the event.
   */
  function whenSignedIn(load, clear) {
    let signedInAs = '';
    const byId = (id) => document.getElementById(id);
    function gate(title, text) {
      byId('gateTitle').textContent = title;
      byId('gateText').textContent = text;
      byId('gate').hidden = false;
      byId('app').hidden = true;
    }
    document.addEventListener('signinstatus', async ({ detail }) => {
      if (detail.state === 'in' && detail.email === signedInAs) return; // the same person came back to this tab
      signedInAs = '';
      clear();
      document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close());
      if (detail.state === 'out') return gate('Sign in required', 'Use the Sign in button at the top of this page.');
      if (detail.state !== 'in') return gate('Sign-in could not be checked', detail.error || 'Check the internet connection and reload the page.');
      gate('Loading records…', 'Please wait.');
      try {
        await load();
        signedInAs = detail.email;
        byId('gate').hidden = true;
        byId('app').hidden = false;
      } catch (error) { gate('These records are not available', error.message); }
    });
  }

  return { el, option, simple, code, showDate, classDates, classLabel, toast, message, ApiError, api, busy, longDate, matchStudent, whenSignedIn };
})();
