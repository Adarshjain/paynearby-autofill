// PayNearby login autofill.
//
// Runs only on the PayNearby sign-in page (neoauth-k8s.paynearby.in). It types
// the mobile number and password into the two boxes and stops there: you still
// click LOGIN yourself.
//
// The details themselves live in login-details.js, which loads just before this
// file.

(() => {
  const LOG = '[pn-autofill]';
  const details = typeof LOGIN === 'object' && LOGIN ? LOGIN : {};

  // Puts a value in a box the way typing does, so the page's own checks see it.
  function fill(input, value) {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function fillLogin() {
    if (!details.username || !details.password) return true;
    const form = document.getElementById('kc-form-login');
    const username = form ? form.querySelector('#username') : null;
    const password = form ? form.querySelector('#password') : null;
    if (!username || !password) return false;
    // Leave alone anything already typed in a box.
    if (!username.value) fill(username, details.username);
    if (!password.value) fill(password, details.password);
    console.log(LOG, 'login details filled in');
    return true;
  }

  // The form is normally there already; if not, wait for it for a short while.
  if (fillLogin()) return;
  const observer = new MutationObserver(() => {
    if (fillLogin()) observer.disconnect();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(() => observer.disconnect(), 10000);
})();
