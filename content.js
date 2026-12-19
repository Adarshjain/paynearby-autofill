// PayNearby autofill.
// The portal is a single-page Angular app, so this script loads on every portal
// page. The AEPS helpers act only while the address is /aeps; the reports part
// at the end acts on the top strip of every page and on the account statement.

const CONFIG = {
  path: '/aeps',
  mobileNumber: '7010545627',
};

const LOG = '[paynearby-autofill]';

// The page's Angular runtime (zone.js) replaces addEventListener and shares one
// real listener per event between everyone who asks. For keydown on the
// document that shared listener is passive, so preventDefault() would be
// ignored and F5 would still reload. zone.js keeps the browser's original
// function under this name; use it so our listeners are our own.
const nativeAddEventListener =
  EventTarget.prototype.__zone_symbol__addEventListener || EventTarget.prototype.addEventListener;

// One fill per visit to /aeps, so the field is left alone once the page has
// moved on (or if you edit the number yourself).
let doneForThisVisit = false;

function onAepsPage() {
  return location.pathname === CONFIG.path || location.pathname.startsWith(CONFIG.path + '/');
}

function isVisible(el) {
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

// The mobile number field is the 10-digit input in the "Customer details" card
// whose label reads "Mobile number".
function findMobileInput() {
  const inputs = document.querySelectorAll('lib-aeps-main .customer-details input[maxlength="10"]');
  for (const input of inputs) {
    const field = input.closest('mat-form-field');
    const label = field ? field.textContent : '';
    if (/mobile number/i.test(label) && isVisible(input) && !input.disabled && !input.readOnly) {
      return input;
    }
  }
  return null;
}

// Angular ignores a plain `input.value = x`. Use the native setter and fire the
// `input` event its form control listens for.
function setValue(input, value) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  input.focus();
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

// The page has no button for this step: it moves on to the Aadhaar and bank
// details when Enter is released in the mobile number field.
function pressEnter(input) {
  input.dispatchEvent(
    new KeyboardEvent('keyup', {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
    }),
  );
}

function tryFill() {
  if (!onAepsPage()) {
    doneForThisVisit = false;
    return;
  }
  if (doneForThisVisit) return;

  const input = findMobileInput();
  if (!input) return;

  doneForThisVisit = true;
  if (input.value) {
    console.log(LOG, 'mobile field already has a value, leaving it alone');
    return;
  }
  setValue(input, CONFIG.mobileNumber);
  pressEnter(input);
  console.log(LOG, 'filled the mobile number and proceeded');
}

// ---- Aadhaar step: Enter copies the real number and moves to the bank search ----

function fieldLabel(input) {
  const field = input.closest ? input.closest('mat-form-field') : null;
  return field ? field.textContent : '';
}

function isAadhaarInput(el) {
  return (
    el instanceof HTMLInputElement &&
    el.matches('lib-aeps-main .customer-details input') &&
    /aadhaar/i.test(fieldLabel(el))
  );
}

function findBankSearchInput() {
  return document.querySelector('lib-aeps-main .bank-details mat-form-field input');
}

// The field shows XXXX-XXXX-1234; the page's input mask keeps the digits that
// were really typed. That mask object lives in Angular's own data on the
// element, which is why this script runs in the page's world ("world": "MAIN"
// in the manifest). Returns the 12 digits, or null if they cannot be read.
function readAadhaar(input) {
  const { mask, control } = aadhaarInternals(input);
  const fromMask = mask ? mask.actualValue.replace(/\D/g, '') : '';
  if (fromMask.length === 12) return fromMask;

  // Fallback: the form control behind the field holds the unmasked digits too.
  const fromForm = control ? String(control.value ?? '') : '';
  return /^\d{12}$/.test(fromForm) ? fromForm : null;
}

// The page's input mask and Angular form control for the Aadhaar field.
function aadhaarInternals(input) {
  const view = input.__ngContext__;
  if (!Array.isArray(view)) return { mask: null, control: null };
  const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

  const mask = view.find(
    (x) =>
      isObject(x) &&
      typeof x.actualValue === 'string' &&
      x._elementRef &&
      x._elementRef.nativeElement === input,
  );
  const directive = view.find(
    (x) => isObject(x) && x.form && x.valueAccessor && x.valueAccessor._maskService === mask,
  );
  return { mask: mask || null, control: directive ? directive.form : null };
}

// ---- Aadhaar shown in full on the AEPS page ----

// The site's Aadhaar fields (here and in its 2FA dialogs) use this mask.
const AADHAAR_FIELD = 'input[mask="0000-0000-9999"]';
const SHOWN_MARK = '__pnAadhaarShown';

// The screen object that owns an Aadhaar field: the nearest one up the page
// that has the site's show/hide switch, `hideRawAadhar`.
function aadhaarOwner(input) {
  for (let el = input.parentElement; el; el = el.parentElement) {
    const comp = componentOf(el);
    if (comp && typeof comp === 'object' && 'hideRawAadhar' in comp) return comp;
  }
  return null;
}

// Fields: the site hides the digits while `hideRawAadhar` is true (the eye
// button only shows them while held). Pin it to false, then write the value
// again so the field redraws with the digits.
function showAadhaarFields() {
  const zoneHost = findAepsComponent();
  for (const input of document.querySelectorAll(AADHAAR_FIELD)) {
    const comp = aadhaarOwner(input);
    if (!comp || comp[SHOWN_MARK]) continue;
    comp[SHOWN_MARK] = true;
    Object.defineProperty(comp, 'hideRawAadhar', { configurable: true, get: () => false, set: () => {} });
    const { mask, control } = aadhaarInternals(input);
    for (const target of [mask, mask && mask._maskService]) {
      if (target && 'hiddenInput' in target) target.hiddenInput = false;
    }
    const redraw = () => {
      if (control && typeof control.setValue === 'function') control.setValue(control.value, { emitEvent: false });
    };
    if (zoneHost) runInAngular(zoneHost, redraw);
    else redraw();
  }
}

// Text: the scan and result screens print "**** **** 1234" (or ********1234)
// from the number typed on the form. Put the whole number in its place.
const MASKED_AADHAAR = /([*X]{4})([\s-]?)([*X]{4})([\s-]?)(\d{4})(?!\d)/g;

// The screen object for a component's host element, or null.
function componentOf(el) {
  const view = el ? el.__ngContext__ : null;
  if (!Array.isArray(view)) return null;
  const own = view.find((item) => Array.isArray(item) && item[0] === el);
  return own ? own[8] : null;
}

// Full numbers the page holds right now: the one typed on the AEPS form, and
// the ones the open dialogs were given (`data.aadhar_no` or `datamodel.aadhar_no`).
function knownAadhaars() {
  const values = [];
  const comp = findAepsComponent();
  if (comp && comp.aadharModel) values.push(comp.aadharModel.value);
  for (const dialog of document.querySelectorAll('mat-dialog-container')) {
    const owner = componentOf(dialog.firstElementChild);
    if (!owner) continue;
    for (const holder of [owner.data, owner.datamodel]) {
      if (holder && typeof holder === 'object') values.push(holder.aadhar_no);
    }
  }
  return values.map((v) => String(v ?? '').replace(/\D/g, '')).filter((v) => v.length === 12);
}

function showAadhaarText() {
  const numbers = knownAadhaars();
  if (!numbers.length) return;
  for (const root of document.querySelectorAll('lib-aeps-main, mat-dialog-container')) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!/[*X]{4}/.test(node.data)) continue;
      const shown = node.data.replace(MASKED_AADHAAR, (match, a, sep1, b, sep2, last4) => {
        const digits = numbers.find((n) => n.endsWith(last4));
        return digits ? digits.slice(0, 4) + sep1 + digits.slice(4, 8) + sep2 + last4 : match;
      });
      if (shown !== node.data) node.data = shown;
    }
  }
}

function syncAadhaarShown() {
  if (!onAepsPage()) return;
  showAadhaarFields();
  showAadhaarText();
}

// Writing through the form control lets the page's mask hide the digits the
// same way it does when they are typed.
function fillAadhaar(input, digits) {
  const { control } = aadhaarInternals(input);
  if (!control || typeof control.setValue !== 'function') {
    console.warn(LOG, 'could not reach the Aadhaar form control; nothing filled');
    return;
  }
  control.setValue(digits);
  control.markAsDirty();
  console.log(LOG, 'filled the Aadhaar number from the clipboard');
}

// Selects the whole value so the next key typed replaces it. A mouse click
// places its caret after the focus event, so select again once that is done.
function selectValue(input) {
  input.select();
  setTimeout(() => {
    if (document.activeElement === input) input.select();
  }, 0);
}

// When the Aadhaar field gets focus:
// - if it has a value, select it;
// - if it is empty and the clipboard holds exactly 12 digits (spaces and dashes
//   between them are allowed), fill the field with them and select that.
// Chrome asks once for permission to read the clipboard on this site.
nativeAddEventListener.call(
  document,
  'focusin',
  async (event) => {
    const input = event.target;
    if (!onAepsPage() || !isAadhaarInput(input)) return;
    if (input.value) {
      selectValue(input);
      return;
    }

    let text;
    try {
      text = await navigator.clipboard.readText();
    } catch (error) {
      console.warn(LOG, 'could not read the clipboard:', error);
      return;
    }
    const digits = text.trim().replace(/[\s-]/g, '');
    if (!/^\d{12}$/.test(digits)) return;
    // The read is asynchronous: skip if the field was left or typed in meanwhile.
    if (document.activeElement !== input || input.value) return;
    fillAadhaar(input, digits);
    selectValue(input);
  },
  true,
);

// Set when Enter goes down on a complete Aadhaar number, so the focus moves on
// key release, after the page has seen the whole key press.
let moveToBankOnKeyup = false;

nativeAddEventListener.call(
  document,
  'keydown',
  (event) => {
    if (event.key !== 'Enter' || event.repeat || !onAepsPage() || !isAadhaarInput(event.target)) return;
    const digits = readAadhaar(event.target);
    if (!digits) {
      console.warn(LOG, 'Aadhaar number is not 12 digits yet, or could not be read; nothing copied');
      return;
    }
    moveToBankOnKeyup = true;
    navigator.clipboard.writeText(digits).then(
      () => console.log(LOG, 'copied the Aadhaar number'),
      (error) => console.warn(LOG, 'could not copy the Aadhaar number:', error),
    );
  },
  true,
);

nativeAddEventListener.call(
  document,
  'keyup',
  (event) => {
    if (event.key !== 'Enter' || !moveToBankOnKeyup) return;
    moveToBankOnKeyup = false;
    const bankSearch = findBankSearchInput();
    if (bankSearch) bankSearch.focus();
    else console.warn(LOG, 'bank search field not found');
  },
  true,
);

// ---- Bank step: our own quick buttons above the site's bank list ----

// Button label -> the site's bank. `refId` is the site's id for the bank and is
// the value of that bank's radio button; `name` is the site's name for it.
const BANKS = [
  { label: 'BOI', refId: '3332', name: 'BANK OF INDIA' },
  { label: 'Canara', refId: '3330', name: 'CANARA BANK' },
  { label: 'CUB', refId: '6532', name: 'CITY UNION BANK LIMITED' },
  { label: 'Post', refId: '7696', name: 'INDIA POST PAYMENT BANK' },
  { label: 'Indian', refId: '4561', name: 'INDIAN BANK' },
  { label: 'Overseas', refId: '3389', name: 'INDIAN OVERSEAS BANK' },
  { label: 'Cudd', refId: '7723', name: 'THE CUDDALORE DISTRICT CENTRAL COOPERATIVE BANK' },
  { label: 'PNB', refId: '3329', name: 'PUNJAB NATIONAL BANK' },
  { label: 'RBL', refId: '7690', name: 'Ratnakar Bank' },
  { label: 'State', refId: '3121', name: 'STATE BANK OF INDIA' },
];

const BANK_BAR_CLASS = 'pn-autofill-banks';

const BANK_BAR_CSS = `
.${BANK_BAR_CLASS} { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 16px 12px; }
.${BANK_BAR_CLASS} button {
  font: inherit; font-size: 12px; line-height: 1; padding: 6px 10px; cursor: pointer;
  color: #1f2a44; background: #fff; border: 1px solid #b9c0cf; border-radius: 14px;
}
.${BANK_BAR_CLASS} button:hover { background: #eef2fb; border-color: #2f5bd3; }
/* The site gives its bank list a fixed height. With our bar above it the list
   would run past the bottom of the card, so let it take the space left over. */
.bank-details:has(> .${BANK_BAR_CLASS}) { display: flex; flex-direction: column; }
.bank-details:has(> .${BANK_BAR_CLASS}) > * { flex-shrink: 0; }
.bank-details:has(> .${BANK_BAR_CLASS}) > .bank-list-content { height: auto; flex: 1 1 0; min-height: 0; }
`;

function findBankRadio(refId) {
  return document.querySelector(
    `lib-aeps-main .bank-details mat-radio-button input[type="radio"][value="${refId}"]`,
  );
}

function waitFor(find, timeoutMs) {
  return new Promise((resolve) => {
    const deadline = Date.now() + timeoutMs;
    const check = () => {
      const found = find();
      if (found || Date.now() > deadline) resolve(found || null);
      else setTimeout(check, 50);
    };
    check();
  });
}

// Selects the bank the same way a click on the site's own radio button does,
// so the page reveals the next section itself.
async function selectBank(bank) {
  let radio = findBankRadio(bank.refId);
  if (!radio) {
    // The site only renders banks that match the search box, so clear it.
    const search = findBankSearchInput();
    if (search && search.value) setValue(search, '');
    radio = await waitFor(() => findBankRadio(bank.refId), 2000);
  }
  if (!radio) {
    console.warn(LOG, `bank not found in the site's list: ${bank.name} (${bank.refId})`);
    return;
  }
  radio.click();
  console.log(LOG, 'selected', bank.name);
}

function buildBankBar() {
  const bar = document.createElement('div');
  bar.className = BANK_BAR_CLASS;
  const style = document.createElement('style');
  style.textContent = BANK_BAR_CSS;
  bar.appendChild(style);
  for (const bank of BANKS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = bank.label;
    button.title = bank.name;
    button.addEventListener('click', () => selectBank(bank));
    bar.appendChild(button);
  }
  return bar;
}

// Keeps the button bar between the search field and the site's list for as
// long as the list is on the page.
function syncBankBar() {
  const card = onAepsPage() ? document.querySelector('lib-aeps-main .bank-details') : null;
  const list = card ? card.querySelector(':scope > .bank-list-content') : null;
  const bar = document.querySelector(`.${BANK_BAR_CLASS}`);
  if (!list) {
    if (bar) bar.remove();
    return;
  }
  if (bar && bar.nextElementSibling === list) return;
  if (bar) bar.remove();
  card.insertBefore(buildBankBar(), list);
}

// ---- Transaction step: function key shortcuts, Enter to proceed, and the
// ---- "Confirm and Verify" dialog that PROCEED opens ----

// The site's transaction options, matched by the text on their radio buttons.
const TRANSACTIONS = {
  withdrawal: /cash withdrawal/i,
  balance: /balance and statement/i,
};

// Key -> what it does. `dialogOption` is the entry to pick in the dialog's
// dropdown, matched by its text. These keys are taken over on the AEPS page, so
// F5 does not reload it. Ctrl/Cmd/Alt/Shift combinations are left to the browser.
const SHORTCUTS = {
  F5: { transaction: 'withdrawal' },
  F3: { transaction: 'balance', dialogOption: /balance enquiry/i },
  F6: { transaction: 'balance', dialogOption: /mini statement/i },
};

// How long to wait for SCAN to become clickable after the dialog opens. It
// stays disabled until the site has found the fingerprint device.
const SCAN_WAIT_MS = 15000;

function findTransactionRadio(pattern) {
  const radios = document.querySelectorAll('lib-aeps-main .transaction-details mat-radio-button');
  for (const radio of radios) {
    if (pattern.test(radio.textContent)) return radio.querySelector('input[type="radio"]');
  }
  return null;
}

function findAmountInput() {
  const inputs = document.querySelectorAll('lib-aeps-main .transaction-details mat-form-field input');
  for (const input of inputs) {
    if (/amount/i.test(fieldLabel(input)) && isVisible(input)) return input;
  }
  return null;
}

// The main PROCEED button under the three cards.
function findProceedButton() {
  return document.querySelector('lib-aeps-main .proceed-btn button');
}

function proceedIsEnabled() {
  const button = findProceedButton();
  return Boolean(button) && !button.disabled;
}

// Clicks PROCEED only if the site has enabled it. Returns whether it clicked.
function clickProceed() {
  if (!proceedIsEnabled()) return false;
  findProceedButton().click();
  console.log(LOG, 'clicked PROCEED');
  return true;
}

function findDialog() {
  return document.querySelector('mat-dialog-container');
}

function findScanButton(dialog) {
  return (
    dialog.querySelector('button.ds_scan_button') ||
    [...dialog.querySelectorAll('button')].find((b) => /^scan$/i.test(b.textContent.trim())) ||
    null
  );
}

// Picks an entry in the dialog's dropdown by its text, the way a click would.
// Returns true only once the dropdown really shows that entry.
async function chooseDialogOption(dialog, pattern) {
  const select = await waitFor(() => dialog.querySelector('mat-select'), 3000);
  if (!select) {
    console.warn(LOG, 'no dropdown found in the dialog');
    return false;
  }
  const shownText = () => {
    const value = select.querySelector('.mat-select-value-text');
    return value ? value.textContent.trim() : '';
  };
  if (pattern.test(shownText())) return true;

  (select.querySelector('.mat-select-trigger') || select).click();
  const option = await waitFor(
    () =>
      [...document.querySelectorAll('.cdk-overlay-container mat-option')].find((o) =>
        pattern.test(o.textContent),
      ) || null,
    2000,
  );
  if (!option) {
    console.warn(LOG, 'dropdown entry not found:', String(pattern));
    return false;
  }
  option.click();
  return Boolean(await waitFor(() => pattern.test(shownText()), 2000));
}

// After PROCEED: wait for the dialog, pick the dropdown entry if one is asked
// for, then click SCAN as soon as the site enables it. SCAN is never clicked if
// the dropdown could not be set, so the wrong transaction cannot be sent.
async function confirmInDialog(dialogOption) {
  // Timings go to the console, to show where the wait after PROCEED goes.
  const started = performance.now();
  const elapsed = () => `${Math.round(performance.now() - started)} ms after PROCEED`;
  const dialog = await waitFor(findDialog, 5000);
  if (!dialog) {
    console.warn(LOG, 'the dialog did not open after PROCEED');
    return;
  }
  console.log(LOG, 'dialog open', elapsed());
  if (dialogOption && !(await chooseDialogOption(dialog, dialogOption))) {
    console.warn(LOG, 'could not set the dropdown; SCAN not clicked');
    return;
  }
  if (dialogOption) console.log(LOG, 'dropdown set', elapsed());

  const scan = await waitFor(() => {
    if (!dialog.isConnected) return 'closed';
    const button = findScanButton(dialog);
    return button && !button.disabled ? button : null;
  }, SCAN_WAIT_MS);
  if (scan === 'closed') return;
  if (!scan) {
    console.warn(LOG, 'SCAN did not become enabled (is the fingerprint device connected?); not clicked');
    return;
  }
  scan.click();
  console.log(LOG, 'clicked SCAN', elapsed());
}

// F5: choose Cash withdrawal and put the cursor in the amount field.
async function startWithdrawal() {
  const radio = findTransactionRadio(TRANSACTIONS.withdrawal);
  if (!radio || radio.disabled) {
    console.warn(LOG, 'Cash withdrawal is not available yet (select a bank first)');
    return;
  }
  if (!radio.checked) radio.click();
  if (!(await focusAmount())) console.warn(LOG, 'amount field did not appear');
}

// Puts the cursor in the amount field once it is on the page. Returns whether
// the field appeared.
async function focusAmount() {
  const amount = await waitFor(findAmountInput, 2000);
  if (!amount) return false;
  amount.focus();
  amount.select();
  return true;
}

// Selecting a bank (with our buttons or the site's own list) reveals the
// transaction pane with Cash withdrawal chosen; move the cursor to its amount
// field. Capture phase, because the site stops this event from bubbling.
nativeAddEventListener.call(
  document,
  'change',
  (event) => {
    if (!onAepsPage() || !(event.target instanceof HTMLInputElement)) return;
    if (!event.target.matches('lib-aeps-main .bank-details input[type="radio"]')) return;
    focusAmount();
  },
  true,
);

// F3 / F6: choose Balance and Statement, click PROCEED once it is enabled, then
// pick the dropdown entry in the dialog and click SCAN.
async function startBalance(dialogOption) {
  const radio = findTransactionRadio(TRANSACTIONS.balance);
  if (!radio || radio.disabled) {
    console.warn(LOG, 'Balance and Statement is not available yet (select a bank first)');
    return;
  }
  if (!radio.checked) radio.click();
  const enabled = await waitFor(proceedIsEnabled, 2000);
  if (!enabled || !clickProceed()) {
    console.warn(LOG, 'PROCEED is not enabled (is the Aadhaar number filled?); nothing clicked');
    return;
  }
  await confirmInDialog(dialogOption);
}

// One flow at a time, so a double press cannot click PROCEED or SCAN twice.
let flowRunning = false;

async function runFlow(flow) {
  if (flowRunning) return;
  flowRunning = true;
  try {
    await flow();
  } finally {
    flowRunning = false;
  }
}

nativeAddEventListener.call(
  document,
  'keydown',
  (event) => {
    const shortcut = SHORTCUTS[event.key];
    if (!shortcut || !onAepsPage() || !document.querySelector('lib-aeps-main')) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    // Always swallow the key here, so F5 never reloads a half-filled form.
    event.preventDefault();
    if (event.repeat) return;
    if (findDialog()) {
      // On the result screen F5 does our WITHDRAW; otherwise keys wait for the dialog.
      if (shortcut.transaction === 'withdrawal' && findResultScreen()) runFlow(withdrawSameCustomer);
      return;
    }

    if (shortcut.transaction === 'withdrawal') runFlow(startWithdrawal);
    else runFlow(() => startBalance(shortcut.dialogOption));
  },
  true,
);

// Enter in the amount field clicks PROCEED, if the site has enabled it, and
// then SCAN in the dialog that opens.
nativeAddEventListener.call(
  document,
  'keydown',
  (event) => {
    if (event.key !== 'Enter' || event.repeat || !onAepsPage()) return;
    if (event.target !== findAmountInput()) return;
    event.preventDefault();
    runFlow(async () => {
      if (!clickProceed()) {
        console.warn(LOG, 'PROCEED is not enabled; nothing clicked');
        return;
      }
      await confirmInDialog(null);
    });
  },
  true,
);

// ---- Result screen: our WITHDRAW, NEW and CLOSE in place of the site's buttons ----

// The site shows the result inside the dialog that PROCEED opened. Its own
// buttons end it by closing that dialog with a result the AEPS page acts on:
// NEW and GO HOME close it with { status: true }, which clears the whole form
// (GO HOME then also leaves the page). A dialog closed with an empty result
// makes the page do nothing, so the form keeps its values.
//
// Our buttons are copies of the site's REPEAT, NEW and GO HOME, so they look
// the same, and take their places; the site's three stay on the page, hidden,
// because that is how the result screen is recognised.

// Marks our copies (an attribute, which the site does not rewrite).
const OUR_BUTTON_ATTR = 'data-pn-autofill';

// A button of the site's (not one of ours) whose text matches.
function buttonWithText(root, pattern) {
  return (
    [...root.querySelectorAll('button')].find(
      (b) => !b.hasAttribute(OUR_BUTTON_ATTR) && pattern.test(b.textContent.trim()),
    ) || null
  );
}

// The dialog while it shows a result: the one with the site's REPEAT and NEW buttons.
function findResultScreen() {
  const dialog = findDialog();
  if (!dialog || !buttonWithText(dialog, /^repeat$/i) || !buttonWithText(dialog, /^new$/i)) return null;
  return dialog;
}

function findAepsComponent() {
  const comp = findComponent('lib-aeps-main');
  return comp && comp.dialog && Array.isArray(comp.dialog.openDialogs) ? comp : null;
}

// Closes the result dialog with an empty result and waits until it is gone.
// Only that dialog: any other (such as the site's location check) is left to
// the site. Returns whether it closed.
async function closeResultDialog(comp) {
  const screen = findResultScreen();
  const ref = comp.dialog.openDialogs.find((r) => {
    const container = r._containerInstance && r._containerInstance._elementRef;
    return container && container.nativeElement === screen;
  });
  if (!screen || !ref) return false;
  runInAngular(comp, () => ref.close({}));
  return Boolean(await waitFor(() => !screen.isConnected, 3000));
}

// WITHDRAW: close the dialog, keep the customer, choose Cash withdrawal and put
// the cursor in the amount field.
async function withdrawSameCustomer() {
  const comp = findAepsComponent();
  if (!comp) {
    console.warn(LOG, 'AEPS page not found; nothing closed');
    return;
  }
  if (!(await closeResultDialog(comp))) {
    console.warn(LOG, 'the dialog did not close');
    return;
  }
  await startWithdrawal();
}

// NEW: what the site's own NEW does (clear the form), then the same steps as
// opening the page: fill the mobile number and press Enter, which brings up the
// Aadhaar field. Works from the result screen, or from the form when no dialog
// is open. If the cleared form does not appear, reload the page instead.
async function newCustomer() {
  // Last resort only, with the reason in the console.
  const reload = (reason) => {
    console.warn(LOG, `NEW: ${reason}, reloading the page`);
    location.reload();
  };
  const comp = findAepsComponent();
  if (!comp || typeof comp.resetData !== 'function') {
    reload('AEPS form not found');
    return;
  }
  if (findResultScreen()) {
    if (!(await closeResultDialog(comp))) {
      reload('the result dialog did not close');
      return;
    }
  } else if (findDialog()) {
    // Some other dialog of the site's is open: leave it alone.
    return;
  }
  try {
    runInAngular(comp, () => comp.resetData());
  } catch (error) {
    // resetData clears the form first and fetches the wallet balance last, so
    // a late error still leaves a clean form.
    console.warn(LOG, 'NEW: the page reported an error while clearing the form', error);
  }
  // The mobile field, usable again (the site locks it once a customer is found).
  // If the form has unlocked it but the field on screen is still locked, match
  // the screen to the form.
  const mobile = await waitFor(() => {
    const found = findMobileInput();
    if (found) return found;
    const control = comp.customerMobileModel;
    const locked = document.querySelector('lib-aeps-main .customer-details input[maxlength="10"][disabled]');
    if (locked && control && !control.disabled && /mobile number/i.test(fieldLabel(locked))) locked.disabled = false;
    return null;
  }, 3000);
  if (!mobile) {
    reload('the mobile number field did not come back');
    return;
  }
  if (mobile.value) setValue(mobile, '');
  doneForThisVisit = false;
  tryFill();
  console.log(LOG, 'NEW: form cleared and mobile number filled');
}

// CLOSE: close the dialog and leave the form exactly as it is.
async function closeResult() {
  const comp = findAepsComponent();
  if (!comp || !(await closeResultDialog(comp))) console.warn(LOG, 'the dialog did not close');
}

// Keys: Esc on the result screen does our CLOSE (the site does not let Esc
// close this dialog itself). F2 does our NEW, on the result screen or the form.
nativeAddEventListener.call(
  document,
  'keydown',
  (event) => {
    if (!onAepsPage() || !document.querySelector('lib-aeps-main')) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (event.key === 'Escape' && findResultScreen()) {
      event.preventDefault();
      if (!event.repeat) runFlow(closeResult);
    } else if (event.key === 'F2') {
      event.preventDefault();
      if (!event.repeat) runFlow(newCustomer);
    }
  },
  true,
);

// Which site button each of ours copies, its label, what it does.
const RESULT_BUTTONS = [
  // The site's REPEAT stays as well (scan again for the same customer).
  { copies: /^repeat$/i, label: 'WITHDRAW', title: 'Same customer, cash withdrawal (F5)', flow: withdrawSameCustomer, keepSite: true },
  { copies: /^new$/i, label: 'NEW', title: 'New customer (F2)', flow: newCustomer },
  { copies: /^go home$/i, label: 'CLOSE', title: 'Close and keep the page as it is (Esc)', flow: closeResult },
];

// The AEPS page's Cash deposit option, hidden: only Cash withdrawal and
// Balance and Statement are used.
function syncDepositOption() {
  if (!onAepsPage()) return;
  for (const radio of document.querySelectorAll('lib-aeps-main .transaction-details mat-radio-button')) {
    if (/cash deposit/i.test(radio.textContent)) hideElement(radio);
  }
}

// Puts the label on a copied button: replaces the text where the site's label
// was, keeping the button's inner structure (and so its look).
function setButtonLabel(button, label) {
  const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
  let labelled = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent.trim()) continue;
    node.textContent = labelled ? '' : label;
    labelled = true;
  }
  if (!labelled) button.textContent = label;
}

// Hides one of the site's elements. An inline style, because the site
// rewrites the classes of its buttons when it redraws them, which would drop a
// class of ours. Applied again on every check, so a redraw cannot bring it back.
function hideElement(el) {
  if (el.style.getPropertyValue('display') !== 'none') el.style.setProperty('display', 'none', 'important');
}

// On the result screen: put a copy of the site's REPEAT / NEW / GO HOME, with
// our label and action, right after each, and hide the site's NEW and GO HOME.
function syncResultBar() {
  const screen = onAepsPage() ? findResultScreen() : null;
  if (!screen) return;
  for (const spec of RESULT_BUTTONS) {
    const site = buttonWithText(screen, spec.copies);
    if (!site) continue;
    if (!spec.keepSite) hideElement(site);
    const next = site.nextElementSibling;
    if (next && next.hasAttribute(OUR_BUTTON_ATTR)) continue;
    const ours = site.cloneNode(true);
    ours.style.removeProperty('display');
    ours.setAttribute(OUR_BUTTON_ATTR, '');
    ours.removeAttribute('id');
    ours.disabled = false;
    ours.title = spec.title;
    setButtonLabel(ours, spec.label);
    ours.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      runFlow(spec.flow);
    });
    site.after(ours);
  }
}

// ---- Top strip: wallet balances and Get Data, on every page ----

const STATEMENT_PATH = '/history/reports/ledger/account-statement';
// Set when Get Data is clicked on another page and cleared on arrival, so
// today's data is fetched only when you came through that button.
const GET_DATA_FLAG = 'pn-autofill-get-data';
const TOP_BAR_CLASS = 'pn-autofill-top';

// Our items sit at the right end of the helpdesk strip above the menu (the
// menu row itself has no room left at ordinary window widths). The strip is
// made 7px taller so they are readable and the menu row 7px shorter (as short
// as its contents allow), because the page below is laid out for a header of
// exactly this total height.
const TOP_BAR_CSS = `
app-header mat-toolbar-row.helpbar { height: 27px !important; }
app-header mat-toolbar-row.navbar { height: 41px !important; }
.${TOP_BAR_CLASS} { display: flex; align-items: center; gap: 14px; margin-left: 14px; font-size: 15px; line-height: 1; color: #1f2a44; }
.${TOP_BAR_CLASS} button { font: inherit; line-height: 1; cursor: pointer; border: 0; border-radius: 4px; }
.${TOP_BAR_CLASS} .pn-balance { display: flex; gap: 16px; padding: 4px 6px; color: inherit; background: transparent; }
.${TOP_BAR_CLASS} .pn-balance:hover { background: rgba(31, 42, 68, 0.08); }
.${TOP_BAR_CLASS} .pn-balance b { margin-left: 5px; font-weight: 700; }
.${TOP_BAR_CLASS} .pn-balance.pn-loading { opacity: 0.55; }
.${TOP_BAR_CLASS} .pn-get { padding: 6px 16px; font-size: 13px; font-weight: 600; color: #fff; background: #4c9a2a; }
.${TOP_BAR_CLASS} .pn-get:hover { background: #3f8222; }
`;

// GET DATA in the top strip: today's data. On the account statement it runs
// straight away, from any other page it goes there first.
function startGetData() {
  if (location.pathname === STATEMENT_PATH && findRangeBar()) {
    const today = todayIso();
    setBarRange(today, today);
    getData(today, today);
    return;
  }
  sessionStorage.setItem(GET_DATA_FLAG, '1');
  location.assign(STATEMENT_PATH);
}

// -- Wallet balances --

// What the balance button shows. status is 'loading', 'ready' or 'failed';
// main and settlement are null until the first answer.
let balance = { status: 'loading', main: null, settlement: null };
// The site's balance object we last looked at, to notice when the site's own
// wallet menu fetches a newer one.
let seenBalance = null;
let refreshingBalance = false;
// The page the balance was last fetched on: it is fetched again on every page change.
let balancePath = null;

function renderBalance() {
  const button = document.querySelector(`.${TOP_BAR_CLASS} .pn-balance`);
  if (!button) return;
  button.classList.toggle('pn-loading', balance.status === 'loading');
  button.replaceChildren();
  if (balance.status === 'failed') {
    button.textContent = 'Balance not available, click to retry';
    return;
  }
  if (balance.main === null) {
    button.textContent = 'Getting balance…';
    return;
  }
  const part = (label, value) => {
    const span = document.createElement('span');
    span.append(label);
    const amount = document.createElement('b');
    amount.textContent = formatRupees(value);
    span.appendChild(amount);
    button.appendChild(span);
  };
  part('Main Ledger', balance.main);
  part('Settlement Ledger', balance.settlement);
}

// The site holds an amount as a number or as text. null if it is neither.
function toAmount(value) {
  const amount = typeof value === 'number' ? value : Number(String(value ?? '').replace(/,/g, '').trim() || NaN);
  return Number.isFinite(amount) ? amount : null;
}

// Takes over the balance the site's header is holding. A value that cannot be
// read as an amount is shown as a failure, never as 0.
function adoptBalance(header) {
  seenBalance = header.agentBalance;
  const main = toAmount(seenBalance.main);
  const settlement = toAmount(seenBalance.trade);
  const readable = main !== null && settlement !== null;
  balance = readable ? { status: 'ready', main, settlement } : { status: 'failed', main: null, settlement: null };
  renderBalance();
}

// Asks the server for the balances the same way the site's wallet menu does
// (through the header's own getAgentBalance), then shows them.
async function refreshBalance() {
  const header = findComponent('app-header');
  const service = header ? header.agentService : null;
  const usable =
    header && typeof header.getAgentBalance === 'function' && service && typeof service.getBalance === 'function';
  if (!usable || refreshingBalance) return;
  refreshingBalance = true;
  balance = { ...balance, status: 'loading' };
  renderBalance();

  const before = header.agentBalance;
  let failed = false;
  // The site turns a failed request into a balance of 0, which would look
  // like a real balance. Listen in on this one request so a failure can be
  // shown as a failure, then put the site's own function back.
  const askServer = service.getBalance;
  const wasOwn = Object.prototype.hasOwnProperty.call(service, 'getBalance');
  service.getBalance = function (...args) {
    const answer = askServer.apply(this, args);
    return {
      subscribe: (observer) =>
        answer.subscribe({
          next: (value) => observer.next(value),
          error: (err) => {
            failed = true;
            observer.error(err);
          },
        }),
    };
  };
  try {
    runInAngular(header, () =>
      Promise.resolve(header.getAgentBalance()).catch(() => {
        failed = true;
      }),
    );
  } catch (err) {
    failed = true;
  } finally {
    if (wasOwn) service.getBalance = askServer;
    else delete service.getBalance;
  }

  await waitFor(() => failed || header.agentBalance !== before, 15000);
  refreshingBalance = false;
  if (!failed && header.agentBalance && header.agentBalance !== before) {
    adoptBalance(header);
  } else {
    seenBalance = header.agentBalance;
    balance = { status: 'failed', main: null, settlement: null };
    renderBalance();
    console.warn(LOG, 'could not get the wallet balance');
  }
}

function buildTopBar() {
  const wrap = document.createElement('div');
  wrap.className = TOP_BAR_CLASS;
  const style = document.createElement('style');
  style.textContent = TOP_BAR_CSS;
  wrap.appendChild(style);

  const balanceButton = document.createElement('button');
  balanceButton.type = 'button';
  balanceButton.className = 'pn-balance';
  balanceButton.title = 'Click to refresh';
  balanceButton.addEventListener('click', refreshBalance);
  wrap.appendChild(balanceButton);

  const getButton = document.createElement('button');
  getButton.type = 'button';
  getButton.className = 'pn-get';
  getButton.textContent = 'GET DATA';
  getButton.title = "Get today's data from both ledgers";
  getButton.addEventListener('click', startGetData);
  wrap.appendChild(getButton);

  const settleButton = document.createElement('button');
  settleButton.type = 'button';
  settleButton.className = 'pn-get';
  settleButton.textContent = 'SETTLE';
  settleButton.title = 'Withdraw to bank: settlement balance (whole rupees) by NEFT, ready for you to press WITHDRAW';
  settleButton.addEventListener('click', () => runFlow(startSettle));
  wrap.appendChild(settleButton);
  return wrap;
}

// -- Settle: fill in Withdraw to bank, never press WITHDRAW --

const SETTLE_PATH = '/mtb';

function findWithdrawToBank() {
  return document.querySelector('app-withdraw-to-bank');
}

function findSettleAmountInput() {
  const page = findWithdrawToBank();
  const input = page ? page.querySelector('input[placeholder="Amount"]') : null;
  return input && isVisible(input) ? input : null;
}

// The site's choose-bank dialog's parts, matched by their text.
function findBankDialog() {
  return document.querySelector('mat-dialog-container app-choose-bank-dialog');
}

// SETTLE: go to Withdraw to bank, choose NEFT for the bank account shown there,
// and put the settlement balance, without paise, in the amount field. WITHDRAW
// is left for you to press.
async function startSettle() {
  const fail = (text) => {
    console.warn(LOG, text);
    showToast(text);
  };

  // A full page load of /mtb shows a blank page, so open it the way the site's
  // wallet menu does ("Withdraw to bank" calls this with 'mtb').
  if (location.pathname !== SETTLE_PATH) {
    const header = findComponent('app-header');
    if (!header || typeof header.navigateToWallet !== 'function') {
      fail('Settle: could not open Withdraw to bank');
      return;
    }
    runInAngular(header, () => header.navigateToWallet('mtb'));
  }
  const amountInput = await waitFor(findSettleAmountInput, 10000);
  if (!amountInput) {
    fail('Settle: Withdraw to bank did not open');
    return;
  }

  // The latest balance: wait for the fetch the page change starts, or fetch now.
  if (refreshingBalance) await waitFor(() => !refreshingBalance, 16000);
  else await refreshBalance();
  if (balance.status !== 'ready') {
    fail('Settle: could not get the settlement balance');
    return;
  }
  const amount = Math.floor(balance.settlement);
  if (!(amount > 0)) {
    fail('Settle: nothing to settle');
    return;
  }

  // CHANGE -> open the account's row -> NEFT -> SELECT BANK.
  const page = findWithdrawToBank();
  const change = buttonWithText(page, /^change$/i);
  if (!change) {
    fail('Settle: CHANGE not found');
    return;
  }
  change.click();
  const dialog = await waitFor(findBankDialog, 5000);
  if (!dialog) {
    fail('Settle: the Change bank dialog did not open');
    return;
  }
  const panels = [...dialog.querySelectorAll('mat-expansion-panel')];
  // With more than one account, use the one the page was showing (by its last 4 digits).
  const shown = (page.textContent.match(/\*{2,}\s*(\d{4})/) || [])[1];
  const panel =
    panels.length === 1 ? panels[0] : panels.find((p) => shown && p.textContent.replace(/\s/g, '').includes(shown));
  if (!panel) {
    fail('Settle: choose the bank account yourself');
    return;
  }
  if (!panel.classList.contains('mat-expanded')) {
    const header = panel.querySelector('mat-expansion-panel-header');
    if (header) header.click();
  }
  const neft = await waitFor(() => {
    const radio = panel.querySelector('input[type="radio"][value="NEFT"]');
    return radio && isVisible(radio) ? radio : null;
  }, 3000);
  if (!neft) {
    fail('Settle: NEFT option not found');
    return;
  }
  if (!neft.checked) neft.click();
  if (!(await waitFor(() => neft.checked, 2000))) {
    fail('Settle: could not choose NEFT');
    return;
  }
  const select = buttonWithText(panel, /^select bank$/i);
  if (!select || select.disabled) {
    fail('Settle: SELECT BANK not available');
    return;
  }
  select.click();
  if (!(await waitFor(() => !findBankDialog(), 5000))) {
    fail('Settle: the Change bank dialog did not close');
    return;
  }

  // The amount goes in last, so changing the bank cannot clear it.
  const input = findSettleAmountInput();
  if (!input) {
    fail('Settle: amount field not found');
    return;
  }
  setValue(input, String(amount));
  console.log(LOG, 'settle ready: NEFT, amount', amount);
}

// Keeps our items in the top strip, fetches the balances when a page opens,
// and follows the site's own wallet menu when it fetches newer ones.
function syncTopBar() {
  const strip = document.querySelector('app-header mat-toolbar-row.helpbar');
  if (!strip) return;
  if (!strip.querySelector(`.${TOP_BAR_CLASS}`)) {
    strip.appendChild(buildTopBar());
    renderBalance();
  }
  const header = findComponent('app-header');
  if (!header) return;
  if (balancePath !== location.pathname) {
    balancePath = location.pathname;
    refreshBalance();
  } else if (!refreshingBalance && header.agentBalance && header.agentBalance !== seenBalance) {
    adoptBalance(header);
  }
}

// ---- Reports: on the account statement, an always-visible date range with
// ---- one APPLY & GET DATA button ----

// -- What the data means --

// The two ledgers, by the number the site sends to its server for each.
const LEDGERS = { main: 0, settlement: 6 };

// How each ledger line is counted, decided by its remarks. The first rule that
// matches wins. `field` is the figure the amount is added to (null: the line is
// left out on purpose), `column` is which side of the line to read. `net` marks
// amounts the portal pays after its deduction: they are raised back to the full
// amount, and the difference is added to tdsTotal.
const WITHDRAWAL_REMARKS = /^AEPS_CashWithdrawal_Amount_CR/i;

const LINE_RULES = [
  { remarks: WITHDRAWAL_REMARKS, field: 'withdrawals', column: 'credit' },
  { remarks: /^AEPS_CashWithdrawal_NetCommission_CR/i, field: 'withdrawalComission', column: 'credit', net: true },
  // A customer paying cash into a bank account: the wallet goes down.
  { remarks: /^AEPS_CashDeposit_Amount_DR/i, field: 'deposits', column: 'debit' },
  { remarks: /^AEPS_CashDeposit_NetCommission_CR/i, field: 'depositComission', column: 'credit', net: true },
  { remarks: /^AEPS_MiniStatement_NetCommission_CR/i, field: 'bonus', column: 'credit', net: true },
  { remarks: /ServiceCharge/i, field: 'chargesPaid', column: 'debit' },
  // The fee for registering a new fingerprint device (first seen 16 Dec 2026).
  { remarks: /DeviceRegistrationCharge/i, field: 'chargesPaid', column: 'debit' },
  // A service charge the portal gives back.
  { remarks: /FeeWaiver/i, field: 'feeWaiver', column: 'credit' },
  // Money sent out to the bank account: not part of the copied data.
  { remarks: /MoveToBank_.*_Amount/i, field: null },
  // Money moved between the two ledgers: it never leaves the PayNearby account.
  { remarks: /^MTW_/i, field: null },
];

// Commission and bonus arrive with 2% already deducted.
const NET_SHARE = 0.98;

// Rows asked for per request when collecting a ledger.
const LEDGER_PAGE_SIZE = 500;

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

// Turns the lines of both ledgers into the totals that get copied. The five
// totals the cashbook reads are worked out from the separate figures in
// `detail`:
//   principal = withdrawals − deposits
//   comission = withdrawal commission + deposit commission
//   charges   = service charges − fee waivers
function summariseLedgers(linesByLedger, fromDate, toDate) {
  const detail = {};
  const counts = {};
  for (const rule of LINE_RULES) {
    if (!rule.field) continue;
    detail[rule.field] = 0;
    counts[rule.field] = 0;
  }
  let tdsTotal = 0;
  const unmatched = [];
  for (const [ledger, lines] of Object.entries(linesByLedger)) {
    for (const line of lines) {
      const rule = LINE_RULES.find((r) => r.remarks.test(line.remarks || ''));
      if (!rule) {
        unmatched.push({ ledger, remarks: line.remarks, credit: line.credit, debit: line.debit });
        continue;
      }
      if (!rule.field) continue;
      const amount = Number(line[rule.column]) || 0;
      counts[rule.field] += 1;
      if (rule.net) {
        const full = roundMoney(amount / NET_SHARE);
        detail[rule.field] += full;
        tdsTotal += full - amount;
      } else {
        detail[rule.field] += amount;
      }
    }
  }
  for (const key of Object.keys(detail)) detail[key] = roundMoney(detail[key]);
  return {
    source: 'paynearby',
    fromDate,
    toDate,
    principal: roundMoney(detail.withdrawals - detail.deposits),
    comission: roundMoney(detail.withdrawalComission + detail.depositComission),
    bonus: detail.bonus,
    charges: roundMoney(detail.chargesPaid - detail.feeWaiver),
    tdsTotal: roundMoney(tdsTotal),
    detail,
    counts,
    unmatched,
  };
}

// -- Our own commission on withdrawals --

// What we charge the customer for one withdrawal, by its amount: the first
// slab the amount is under. An amount under none of them (4700 and above) is
// charged TOP_SLAB_COMMISSION. This is shown on the page only, it is not part
// of the copied data.
const COMMISSION_SLABS = [
  { under: 550, commission: 10 },
  { under: 1200, commission: 20 },
  { under: 1700, commission: 30 },
  { under: 2200, commission: 40 },
  { under: 2700, commission: 50 },
  { under: 3200, commission: 60 },
  { under: 3700, commission: 70 },
  { under: 4200, commission: 80 },
  { under: 4700, commission: 90 },
];
const TOP_SLAB_COMMISSION = 100;

function slabCommission(amount) {
  const slab = COMMISSION_SLABS.find((s) => amount < s.under);
  return slab ? slab.commission : TOP_SLAB_COMMISSION;
}

// Every withdrawal in the collected lines, oldest first, with its commission,
// and the two totals.
function listWithdrawals(linesByLedger) {
  const rows = [];
  for (const lines of Object.values(linesByLedger)) {
    for (const line of lines) {
      const amount = Number(line.credit) || 0;
      if (!WITHDRAWAL_REMARKS.test(line.remarks || '') || amount <= 0) continue;
      rows.push({ time: String(line.transaction_date || ''), amount, commission: slabCommission(amount) });
    }
  }
  rows.sort((a, b) => a.time.localeCompare(b.time));
  return {
    rows,
    totalAmount: roundMoney(rows.reduce((sum, row) => sum + row.amount, 0)),
    totalCommission: rows.reduce((sum, row) => sum + row.commission, 0),
  };
}

// -- Talking to the page --

// The site's own object behind a part of the screen (an Angular component),
// found through the element it is drawn in.
function findComponent(selector) {
  const host = document.querySelector(selector);
  const parentView = host ? host.__ngContext__ : null;
  if (!Array.isArray(parentView)) return null;
  const view = parentView.find((item) => Array.isArray(item) && item[0] === host);
  return view ? view[8] : null;
}

// The site's own account statement screen object. It holds the dates, the
// chosen ledger and the service that asks the server for ledger lines.
function findStatementComponent() {
  const comp = findComponent('app-account-statement');
  const usable =
    comp &&
    typeof comp.getRetailerAS === 'function' &&
    comp.accountStatementService &&
    typeof comp.accountStatementService.getRetailerAccountStatement === 'function';
  return usable ? comp : null;
}

// Our code runs outside the page's Angular runtime, which would then not
// redraw the table when the answer comes back. Run the call inside it.
function runInAngular(comp, fn) {
  const overlay = (comp._bottomSheet && comp._bottomSheet._overlay) || (comp.dialog && comp.dialog._overlay);
  const zone = overlay ? overlay._ngZone : null;
  return zone && typeof zone.run === 'function' ? zone.run(fn) : fn();
}

// The report loads the last 30 days by itself when it opens. Wait for that
// first answer before asking for another range, so it cannot arrive late and
// replace the rows we asked for.
function statementHasLoaded() {
  return performance
    .getEntriesByType('resource')
    .some((entry) => /RetailerAccountStatement/i.test(entry.name));
}

// Shows a date range in the site's table for whichever ledger is selected, and
// keeps that range when the ledger is switched. The site resets to the last 30
// days on every switch by calling its getCurrentdate(); replacing that on this
// screen makes the switch load our range instead.
async function showRange(comp, fromDate, toDate) {
  // Carry on after 5 seconds even if the first load was not seen.
  await waitFor(statementHasLoaded, 5000);
  comp.getCurrentdate = function () {
    this.fromDate = fromDate;
    this.toDate = toDate;
  };
  runInAngular(comp, () => {
    comp.fromDate = fromDate;
    comp.toDate = toDate;
    const ledger = comp.selectedLedger === 2 ? LEDGERS.settlement : LEDGERS.main;
    comp.getRetailerAS(fromDate, toDate, 0, comp.pageSize || 100, ledger);
  });
}

// One page of a ledger, through the site's own service (so it is signed in the
// same way the page's own requests are). Rows are numbered from `start`.
function fetchLedgerPage(comp, ledger, fromDate, toDate, start, end) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the server did not answer in time')), 30000);
    comp.accountStatementService
      .getRetailerAccountStatement({
        fromDate,
        toDate,
        walletType: ledger,
        agentRefId: comp.environment.agentInfo.id,
        rowStartCount: start,
        rowEndCount: end,
      })
      .subscribe({
        next: (answer) => {
          clearTimeout(timer);
          resolve(answer && Array.isArray(answer.data) ? answer.data : []);
        },
        error: (err) => {
          clearTimeout(timer);
          reject(new Error('the server refused the request' + (err && err.status ? ` (${err.status})` : '')));
        },
      });
  });
}

// Every line of a ledger in the range, however many pages that takes. The
// site's own table stops at 100 lines.
async function fetchLedger(comp, ledger, fromDate, toDate) {
  const lines = [];
  for (let start = 0; ; start += LEDGER_PAGE_SIZE) {
    const page = await fetchLedgerPage(comp, ledger, fromDate, toDate, start, start + LEDGER_PAGE_SIZE);
    lines.push(...page);
    if (page.length < LEDGER_PAGE_SIZE) return lines;
  }
}

// -- The bar on the account statement --

const RANGE_BAR_CLASS = 'pn-autofill-range';

const RANGE_BAR_CSS = `
.${RANGE_BAR_CLASS} { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; }
.${RANGE_BAR_CLASS} label { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 13px; color: #4a5568; }
.${RANGE_BAR_CLASS} input[type="date"] {
  font: inherit; font-size: 13px; padding: 6px 8px; color: #1f2a44; background: #fff;
  border: 1px solid #b9c0cf; border-radius: 4px;
}
.${RANGE_BAR_CLASS} button {
  font: inherit; font-size: 13px; font-weight: 600; line-height: 1; padding: 10px 16px; cursor: pointer;
  border-radius: 4px; border: 1px solid #4c9a2a; color: #4c9a2a; background: #fff;
}
.${RANGE_BAR_CLASS} button.pn-primary { color: #fff; background: #4c9a2a; }
.${RANGE_BAR_CLASS} button:disabled { opacity: 0.5; cursor: default; }
.${RANGE_BAR_CLASS} .pn-status { flex-basis: 100%; text-align: right; font-size: 12px; min-height: 16px; color: #4a5568; }
.${RANGE_BAR_CLASS} .pn-status.pn-error { color: #c0392b; }
/* Our bar replaces the site's FILTER button and the popup behind it. */
app-account-statement .date-status-filter button.mat-menu-trigger { display: none !important; }
`;

function todayIso() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function findRangeBar() {
  return document.querySelector(`.${RANGE_BAR_CLASS}`);
}

function setStatus(text, isError) {
  const bar = findRangeBar();
  const status = bar ? bar.querySelector('.pn-status') : null;
  if (!status) return;
  status.textContent = text;
  status.classList.toggle('pn-error', Boolean(isError));
}

// The dates typed into the bar, or null (with a message) if they cannot be used.
function readBarRange() {
  const bar = findRangeBar();
  const fromDate = bar ? bar.querySelector('.pn-from').value : '';
  const toDate = bar ? bar.querySelector('.pn-to').value : '';
  if (!fromDate || !toDate) {
    setStatus('Choose both dates first.', true);
    return null;
  }
  if (fromDate > toDate) {
    setStatus('The From date is after the To date.', true);
    return null;
  }
  return { fromDate, toDate };
}

function setBarRange(fromDate, toDate) {
  const bar = findRangeBar();
  if (!bar) return;
  bar.querySelector('.pn-from').value = fromDate;
  bar.querySelector('.pn-to').value = toDate;
}

const TOAST_CLASS = 'pn-autofill-toast';

// A short message at the bottom of the page that goes away by itself.
function showToast(text) {
  document.querySelectorAll(`.${TOAST_CLASS}`).forEach((el) => el.remove());
  const toast = document.createElement('div');
  toast.className = TOAST_CLASS;
  toast.textContent = text;
  toast.style.cssText =
    'position:fixed;left:50%;bottom:32px;transform:translateX(-50%);z-index:100000;' +
    'padding:12px 20px;border-radius:6px;background:#1f2a44;color:#fff;font-size:14px;' +
    'box-shadow:0 4px 12px rgba(0,0,0,.25);';
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
}

const COPIED_TOAST = 'PayNearby data copied to clipboard';

// Last data collected, kept so the COPY button can put it on the clipboard if
// the browser refused to do it without a click.
let lastCopyText = '';

function showCopyButton(show) {
  const bar = findRangeBar();
  const copy = bar ? bar.querySelector('.pn-copy') : null;
  if (copy) copy.hidden = !show;
}

function describeSummary(summary, lineCount) {
  const parts = ['principal', 'comission', 'bonus', 'charges', 'tdsTotal']
    .map((key) => `${key} ${summary[key]}`)
    .join(', ');
  const extra = summary.unmatched.length ? ` ${summary.unmatched.length} line(s) not recognised.` : '';
  return `${lineCount} line(s): ${parts}.${extra}`;
}

// -- The withdrawal commission panel, under the bar --

const WITHDRAWALS_CLASS = 'pn-autofill-withdrawals';

const WITHDRAWALS_CSS = `
.${WITHDRAWALS_CLASS} {
  margin: 12px 0 16px; padding: 16px; background: #fff; color: #1f2a44;
  border: 1px solid #d5dae4; border-radius: 6px; font-size: 13px;
}
.${WITHDRAWALS_CLASS} h3 { margin: 0 0 12px; font-size: 15px; font-weight: 600; }
.${WITHDRAWALS_CLASS} h3 span { font-weight: 400; color: #4a5568; }
.${WITHDRAWALS_CLASS} .pn-layout { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 16px; }
.${WITHDRAWALS_CLASS} .pn-totals { display: flex; flex-wrap: wrap; gap: 12px; }
.${WITHDRAWALS_CLASS} .pn-total { min-width: 190px; padding: 12px 16px; border-radius: 6px; background: #f3f6fa; }
.${WITHDRAWALS_CLASS} .pn-total.pn-ours { background: #eaf5e4; }
.${WITHDRAWALS_CLASS} .pn-total.pn-deposit { background: #fdecea; }
.${WITHDRAWALS_CLASS} .pn-total.pn-deposit div, .${WITHDRAWALS_CLASS} .pn-total.pn-deposit strong { color: #c0392b; }
.${WITHDRAWALS_CLASS} .pn-total div { color: #4a5568; }
.${WITHDRAWALS_CLASS} .pn-total strong { display: block; margin-top: 4px; font-size: 22px; font-weight: 600; }
.${WITHDRAWALS_CLASS} .pn-list { flex: 1 1 360px; max-height: 320px; overflow: auto; border: 1px solid #e3e7ee; border-radius: 6px; }
.${WITHDRAWALS_CLASS} table { width: 100%; border-collapse: collapse; }
.${WITHDRAWALS_CLASS} th, .${WITHDRAWALS_CLASS} td { padding: 7px 12px; text-align: right; white-space: nowrap; }
.${WITHDRAWALS_CLASS} th:nth-child(-n+2), .${WITHDRAWALS_CLASS} td:nth-child(-n+2) { text-align: left; }
.${WITHDRAWALS_CLASS} th { position: sticky; top: 0; background: #f3f6fa; color: #4a5568; font-weight: 600; }
.${WITHDRAWALS_CLASS} td { border-top: 1px solid #edf0f5; font-variant-numeric: tabular-nums; }
.${WITHDRAWALS_CLASS} .pn-empty { margin: 0; color: #4a5568; }
.${WITHDRAWALS_CLASS} .pn-unmatched { margin-bottom: 16px; padding: 10px 12px; border-radius: 6px; background: #fdf3e1; }
.${WITHDRAWALS_CLASS} .pn-unmatched ul { margin: 6px 0 0; padding-left: 18px; }
`;

function formatRupees(value) {
  return '₹' + value.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

function formatDay(isoDate) {
  const day = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(day.getTime())) return isoDate;
  return day.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

// "9:59 am", with the day in front when the range covers more than one day.
function formatWhen(time, withDay) {
  const when = new Date(time);
  if (Number.isNaN(when.getTime())) return time;
  const clock = when.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  if (!withDay) return clock;
  return `${when.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${clock}`;
}

function removeWithdrawalsPanel() {
  document.querySelectorAll(`.${WITHDRAWALS_CLASS}`).forEach((el) => el.remove());
}

function panelEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Rupees with paise, and a minus sign for money going the other way.
function formatMoney(value) {
  const text = '₹' + Math.abs(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return value < 0 ? `− ${text}` : text;
}

// Lines no rule knows: they are in none of the totals, so they are listed.
const UNMATCHED_SHOWN = 10;

function buildUnmatched(unmatched) {
  const box = panelEl('div', 'pn-unmatched');
  box.appendChild(panelEl('strong', '', `${unmatched.length} line(s) not recognised and left out of the copied data:`));
  const list = box.appendChild(panelEl('ul'));
  for (const line of unmatched.slice(0, UNMATCHED_SHOWN)) {
    const credit = Number(line.credit) || 0;
    const amount = credit ? formatMoney(credit) : formatMoney(-(Number(line.debit) || 0));
    list.appendChild(panelEl('li', '', `${line.ledger} ledger · ${line.remarks} · ${amount}`));
  }
  if (unmatched.length > UNMATCHED_SHOWN) {
    list.appendChild(panelEl('li', '', `and ${unmatched.length - UNMATCHED_SHOWN} more`));
  }
  return box;
}

// Shows, between the bar and the site's table, our commission on the
// withdrawals and the amount deposited, replacing what an earlier run showed.
// Lines no rule knows are listed first.
function showDataPanel(summary, withdrawals, fromDate, toDate) {
  removeWithdrawalsPanel();
  const header = document.querySelector('app-account-statement .service-header');
  if (!header) return;
  const el = panelEl;

  const panel = el('div', WITHDRAWALS_CLASS);
  panel.appendChild(el('style', '', WITHDRAWALS_CSS));
  if (summary.unmatched.length) panel.appendChild(buildUnmatched(summary.unmatched));

  const manyDays = fromDate !== toDate;
  const deposits = summary.counts.deposits;
  const heading = el('h3', '', 'Withdrawal commission ');
  const days = manyDays ? `${formatDay(fromDate)} to ${formatDay(toDate)}` : formatDay(fromDate);
  const depositNote = deposits ? ` · ${deposits} deposit(s)` : '';
  heading.appendChild(el('span', '', `· ${days} · ${withdrawals.rows.length} withdrawal(s)${depositNote}`));
  panel.appendChild(heading);

  if (!withdrawals.rows.length && !deposits) {
    panel.appendChild(el('p', 'pn-empty', 'No withdrawals in this range.'));
    header.insertAdjacentElement('afterend', panel);
    return;
  }

  const layout = el('div', 'pn-layout');
  const totals = el('div', 'pn-totals');
  const total = (label, value, className) => {
    const box = el('div', `pn-total ${className}`);
    box.appendChild(el('div', '', label));
    box.appendChild(el('strong', '', formatRupees(value)));
    totals.appendChild(box);
  };
  total('Total amount withdrawn', withdrawals.totalAmount, '');
  // Deposits are rare: the box is there only on a day that has one.
  if (deposits) total('Total amount deposited', summary.detail.deposits, 'pn-deposit');
  total('Total commission', withdrawals.totalCommission, 'pn-ours');
  layout.appendChild(totals);
  if (!withdrawals.rows.length) {
    panel.appendChild(layout);
    header.insertAdjacentElement('afterend', panel);
    return;
  }

  const table = el('table');
  const headRow = el('tr');
  for (const title of ['#', 'Time', 'Amount', 'Commission']) headRow.appendChild(el('th', '', title));
  table.appendChild(el('thead')).appendChild(headRow);
  const body = table.appendChild(el('tbody'));
  withdrawals.rows.forEach((row, index) => {
    const tr = el('tr');
    tr.appendChild(el('td', '', String(index + 1)));
    tr.appendChild(el('td', '', formatWhen(row.time, manyDays)));
    tr.appendChild(el('td', '', formatRupees(row.amount)));
    tr.appendChild(el('td', '', formatRupees(row.commission)));
    body.appendChild(tr);
  });
  const list = el('div', 'pn-list');
  list.appendChild(table);
  layout.appendChild(list);
  panel.appendChild(layout);

  header.insertAdjacentElement('afterend', panel);
}

// Shows the chosen range in the site's table.
async function applyRange(fromDate, toDate) {
  const comp = await waitFor(findStatementComponent, 15000);
  if (!comp) {
    setStatus('The account statement did not load.', true);
    return null;
  }
  // The panel belongs to the range it was collected for.
  removeWithdrawalsPanel();
  setBarRange(fromDate, toDate);
  await showRange(comp, fromDate, toDate);
  return comp;
}

// APPLY & GET DATA on this page, or GET DATA in the top strip: show the
// range, collect both ledgers for it, show the figures and our commission on
// the withdrawals, and copy the totals as JSON.
let gettingData = false;

async function getData(fromDate, toDate) {
  if (gettingData) return;
  gettingData = true;
  showCopyButton(false);
  try {
    const comp = await applyRange(fromDate, toDate);
    if (!comp) return;
    setStatus('Getting data from both ledgers…');
    const [main, settlement] = await Promise.all([
      fetchLedger(comp, LEDGERS.main, fromDate, toDate),
      fetchLedger(comp, LEDGERS.settlement, fromDate, toDate),
    ]);
    const summary = summariseLedgers({ main, settlement }, fromDate, toDate);
    showDataPanel(summary, listWithdrawals({ main, settlement }), fromDate, toDate);
    const described = describeSummary(summary, main.length + settlement.length);
    lastCopyText = JSON.stringify(summary);
    try {
      await navigator.clipboard.writeText(lastCopyText);
      setStatus(`Copied. ${described}`);
      showToast(COPIED_TOAST);
    } catch (err) {
      // The browser only allows this while the page has focus.
      showCopyButton(true);
      setStatus(`Ready, but not copied yet: click COPY. ${described}`, true);
    }
    console.log(LOG, 'collected', fromDate, 'to', toDate, summary);
  } catch (err) {
    setStatus(`Could not get the data: ${err.message}`, true);
    console.warn(LOG, 'get data failed:', err);
  } finally {
    gettingData = false;
  }
}

function buildRangeBar(fromDate, toDate) {
  const bar = document.createElement('div');
  bar.className = RANGE_BAR_CLASS;
  const style = document.createElement('style');
  style.textContent = RANGE_BAR_CSS;
  bar.appendChild(style);

  const dateField = (text, className, value) => {
    const label = document.createElement('label');
    label.append(text);
    const input = document.createElement('input');
    input.type = 'date';
    input.className = className;
    input.value = value || '';
    label.appendChild(input);
    bar.appendChild(label);
  };
  dateField('From', 'pn-from', fromDate);
  dateField('To', 'pn-to', toDate);

  const button = (text, className, onClick) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = text;
    el.className = className;
    el.addEventListener('click', onClick);
    bar.appendChild(el);
    return el;
  };
  button('APPLY & GET DATA', 'pn-get pn-primary', () => {
    const range = readBarRange();
    if (range) getData(range.fromDate, range.toDate);
  });
  button('COPY', 'pn-copy', async () => {
    try {
      await navigator.clipboard.writeText(lastCopyText);
      showCopyButton(false);
      setStatus('Copied.');
      showToast(COPIED_TOAST);
    } catch (err) {
      setStatus('The browser did not allow copying.', true);
    }
  }).hidden = true;

  const status = document.createElement('div');
  status.className = 'pn-status';
  bar.appendChild(status);
  return bar;
}

// Set on the statement component once the page has been put on today, so a
// bar that is built again later keeps the range chosen since.
const OPENED_MARK = 'pnAutofillOpened';

// Keeps the bar where the site's FILTER button was. When the page opens, the
// bar and the table start on today (the site itself opens on the last 30
// days), and today's data is fetched as well if the top strip's GET DATA
// button brought us here.
function syncStatementBar() {
  if (location.pathname !== STATEMENT_PATH) return;
  const slot = document.querySelector('app-account-statement .date-status-filter');
  if (!slot || slot.querySelector(`.${RANGE_BAR_CLASS}`)) return;
  const comp = findStatementComponent();
  if (!comp) return;
  if (comp[OPENED_MARK]) {
    slot.insertBefore(buildRangeBar(comp.fromDate, comp.toDate), slot.firstChild);
    return;
  }
  comp[OPENED_MARK] = true;
  const today = todayIso();
  slot.insertBefore(buildRangeBar(today, today), slot.firstChild);

  if (sessionStorage.getItem(GET_DATA_FLAG)) {
    sessionStorage.removeItem(GET_DATA_FLAG);
    getData(today, today);
  } else {
    applyRange(today, today);
  }
}

// ---- AEPS location QR: sent on WhatsApp (see background.js for the numbers) ----

const QR_CANVAS = 'mat-dialog-container lib-qr-geofencing-verification canvas';
// The site redraws the QR every 15 seconds for 2 minutes, then stops and offers
// Try again, which starts another 2 minutes in the same dialog. One QR is sent
// per round: the first of the dialog, then the first after each Try again.
let qrDialog = null;
// Every QR sent from this dialog, so a stale one still on screen is never sent.
let qrSent = new Set();
let qrRoundSent = false;
let qrTimer = null;

// The site's QR screen object: `qrTimeout` is true while it shows Try again.
function qrExpired() {
  const comp = findComponent('lib-qr-geofencing-verification');
  return Boolean(comp && comp.qrTimeout);
}

function syncQrShare() {
  const canvas = onAepsPage() ? document.querySelector(QR_CANVAS) : null;
  if (!canvas) {
    qrDialog = null;
    return;
  }
  const dialog = canvas.closest('mat-dialog-container');
  if (dialog !== qrDialog) {
    qrDialog = dialog;
    qrSent = new Set();
    qrRoundSent = false;
  }
  if (qrExpired()) {
    // The next QR, after Try again, starts a new round.
    qrRoundSent = false;
    return;
  }
  if (qrTimer || qrRoundSent) return;
  // Give the QR a moment to finish drawing.
  qrTimer = setTimeout(() => {
    qrTimer = null;
    if (!qrExpired()) shareQr(canvas);
  }, 1000);
}

function shareQr(canvas) {
  if (!canvas.isConnected || !canvas.width || !canvas.height) return;
  let image;
  try {
    image = canvas.toDataURL('image/png');
  } catch (error) {
    console.warn(LOG, 'could not read the location QR', error);
    return;
  }
  const blank = document.createElement('canvas');
  blank.width = canvas.width;
  blank.height = canvas.height;
  if (image === blank.toDataURL('image/png') || qrSent.has(image)) return;
  qrSent.add(image);
  qrRoundSent = true;
  console.log(LOG, 'location QR shown, sending it on WhatsApp');
  window.postMessage({ type: 'pn-autofill-qr', image: paddedQr(canvas) }, location.origin);
}

// The QR at twice its size, with sharp edges, on a white border: phones read a
// QR more easily with a clear margin around it.
const QR_SCALE = 2;
const QR_BORDER = 48;

function paddedQr(canvas) {
  const out = document.createElement('canvas');
  out.width = canvas.width * QR_SCALE + QR_BORDER * 2;
  out.height = canvas.height * QR_SCALE + QR_BORDER * 2;
  const g = out.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, out.width, out.height);
  g.imageSmoothingEnabled = false;
  g.drawImage(canvas, QR_BORDER, QR_BORDER, canvas.width * QR_SCALE, canvas.height * QR_SCALE);
  return out.toDataURL('image/png');
}

// The QR can be drawn without the page changing around it, so look again now and then.
setInterval(syncQrShare, 3000);

// How the WhatsApp send went, from bridge.js.
window.addEventListener('message', (event) => {
  if (event.source !== window || !event.data || event.data.type !== 'pn-autofill-qr-status') return;
  const status = event.data;
  if (status.stage === 'started') {
    if (status.ok) showToast(`Location QR: sending on WhatsApp to ${status.count}`);
    else if (status.reason === 'no WhatsApp numbers set') console.log(LOG, 'location QR not sent: no WhatsApp numbers set in background.js');
    else showToast(`Location QR not sent on WhatsApp: ${status.reason}`);
    return;
  }
  const failed = Array.isArray(status.failed) ? status.failed : [];
  if (failed.length) console.warn(LOG, 'location QR not sent to:', failed);
  showToast(
    failed.length
      ? `Location QR sent on WhatsApp to ${status.sent}, failed for ${failed.length} (${failed.join('; ')})`
      : `Location QR sent on WhatsApp to ${status.sent}`,
  );
});

function sync() {
  tryFill();
  syncBankBar();
  syncResultBar();
  syncDepositOption();
  syncQrShare();
  syncAadhaarShown();
  syncTopBar();
  syncStatementBar();
}

// The app renders after load and changes route without reloading, so watch the
// DOM and re-check, at most once per animation frame.
let scheduled = false;
new MutationObserver(() => {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false;
    sync();
  });
}).observe(document.documentElement, { childList: true, subtree: true });

sync();
