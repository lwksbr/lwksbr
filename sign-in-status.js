// Shows who is signed in, with a Sign in / Sign out button, inside <div data-sign-in></div>.
// Pages can react to the result by listening for the "signinstatus" event on document:
//   event.detail = { state: 'in' | 'out' | 'error', email, isAdmin, error }
// Who is an admin is decided by the server (functions/_admin.js), from the Cloudflare sign-in.
(() => {
  'use strict';
  const holder = document.querySelector('[data-sign-in]');
  if (!holder) return;

  const style = document.createElement('style');
  style.textContent = `
    [data-sign-in]{display:flex;justify-content:flex-end;align-items:center;gap:10px;min-height:36px;color:#fff;font-size:13px;line-height:1.4}
    [data-sign-in] span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    [data-sign-in] a{flex:none;padding:7px 14px;border:1px solid rgba(255,255,255,.75);border-radius:999px;color:#fff;font-weight:700;text-decoration:none}
    [data-sign-in] a:hover,[data-sign-in] a:focus-visible{background:#fff;color:#321239}`;
  document.head.append(style);
  holder.setAttribute('role', 'status');

  function show(text, button, href, newTab) {
    const label = document.createElement('span');
    label.textContent = label.title = text;
    holder.replaceChildren(label);
    if (!button) return;
    const link = document.createElement('a');
    link.href = href;
    link.textContent = button;
    if (newTab) { link.target = '_blank'; link.rel = 'noopener'; }
    holder.append(link);
  }

  async function readStatus() {
    try {
      const response = await fetch('/api/access-status', { redirect: 'manual', cache: 'no-store' });
      // Cloudflare Access answers a signed-out visitor with a redirect to its sign-in page.
      if (response.type === 'opaqueredirect' || response.status === 401) return { state: 'out' };
      const access = await response.json();
      if (!response.ok || !access.authenticated) return { state: 'error', error: access.error };
      return { state: 'in', email: access.email, isAdmin: access.isAdmin === true };
    } catch { return { state: 'error' }; }
  }

  let current = null, latest = 0;
  async function check() {
    const turn = ++latest, result = await readStatus();
    if (turn !== latest) return;
    if (result.state === 'error' && current && current.state !== 'error') return; // a brief network problem changes nothing
    current = result;
    const signIn = '/api/sign-in?return=' + encodeURIComponent(location.pathname + location.search);
    if (result.state === 'in') show('Signed in as ' + result.email, 'Sign out', '/cdn-cgi/access/logout', true);
    else show(result.state === 'out' ? 'Not signed in' : 'Sign-in could not be checked', 'Sign in', signIn);
    document.dispatchEvent(new CustomEvent('signinstatus', { detail: result }));
  }

  show('Checking sign-in…');
  check();
  // Signing out opens another tab, so check again when the visitor comes back to this one.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  window.addEventListener('pageshow', (event) => { if (event.persisted) check(); });
})();
