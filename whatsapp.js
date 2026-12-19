// PayNearby autofill: on WhatsApp Web, sends the AEPS location QR that
// background.js has queued for this tab. On any other WhatsApp Web visit it
// does nothing.

const LOG = '[paynearby-autofill]';

function waitFor(find, timeoutMs) {
  return new Promise((resolve) => {
    const deadline = Date.now() + timeoutMs;
    const check = () => {
      const found = find();
      if (found || Date.now() > deadline) resolve(found || null);
      else setTimeout(check, 250);
    };
    check();
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isVisible(el) {
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

// The message box of the open chat.
function findComposeBox() {
  const box = document.querySelector('#main footer [contenteditable="true"]');
  return box && isVisible(box) ? box : null;
}

// WhatsApp says so when the number in the link has no WhatsApp account.
function invalidNumberShown() {
  return [...document.querySelectorAll('[role="dialog"]')].some((d) => /invalid/i.test(d.textContent));
}

// The login QR shows when WhatsApp Web is not linked.
function loginScreenShown() {
  return /log ?in to whatsapp|link with phone|scan.*(phone|qr)/i.test(document.body.innerText.slice(0, 3000)) && !document.querySelector('#side');
}

// The send button of the image preview: labelled "Send 1 selected" (older
// versions: "Send", or only a send icon). The chat's own send button, in the
// footer, is left out.
function findSendButton() {
  const candidates = [
    ...document.querySelectorAll('[role="button"][aria-label^="Send"], button[aria-label^="Send"]'),
    ...[...document.querySelectorAll('[data-icon="send"], [data-icon="wds-ic-send-filled"]')].map(
      (icon) => icon.closest('[role="button"], button') || icon,
    ),
  ];
  return candidates.find((el) => isVisible(el) && !el.closest('#main footer')) || null;
}

// A message still uploading shows a clock: "Pending" (older versions: a msg-time icon).
function uploadPending() {
  return (
    Boolean(document.querySelector('#main [data-icon="msg-time"]')) ||
    [...document.querySelectorAll('#main [aria-label]')].some((el) => /^pending$/i.test(el.getAttribute('aria-label').trim()))
  );
}

// The caption box of the image preview: an editable box outside the chat's footer.
function findCaptionBox() {
  return (
    [...document.querySelectorAll('[contenteditable="true"]')].find(
      (el) => isVisible(el) && !el.closest('#main footer') && !el.closest('#side'),
    ) || null
  );
}

async function sendImage(job) {
  const compose = await waitFor(() => findComposeBox() || (invalidNumberShown() && 'invalid') || null, 60000);
  if (compose === 'invalid') return { ok: false, reason: 'no WhatsApp account on this number' };
  if (!compose) return { ok: false, reason: loginScreenShown() ? 'WhatsApp Web is not linked' : 'the chat did not open' };

  // Paste the image into the message box, as Cmd+V would: WhatsApp opens its preview.
  const blob = await (await fetch(job.image)).blob();
  const file = new File([blob], 'paynearby-location-qr.png', { type: 'image/png' });
  const data = new DataTransfer();
  data.items.add(file);
  compose.focus();
  compose.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));

  const send = await waitFor(findSendButton, 15000);
  if (!send) return { ok: false, reason: 'the image preview did not open' };
  const caption = findCaptionBox();
  if (caption && job.caption) {
    caption.focus();
    document.execCommand('insertText', false, job.caption);
    await sleep(300);
  }
  (findSendButton() || send).click();

  // Wait until the image has left (no clock icon on it), so opening the next
  // chat cannot cut the upload short.
  await waitFor(() => !findSendButton(), 15000);
  await sleep(1500);
  if (!(await waitFor(() => !uploadPending(), 30000))) return { ok: false, reason: 'still uploading after 30 seconds' };
  return { ok: true };
}

chrome.runtime.sendMessage({ type: 'pn-wa-ready' }, async (job) => {
  if (chrome.runtime.lastError || !job || !job.number) return;
  let result;
  try {
    result = await sendImage(job);
  } catch (error) {
    result = { ok: false, reason: error.message };
  }
  console.log(LOG, 'location QR', result.ok ? 'sent' : `not sent: ${result.reason}`);
  chrome.runtime.sendMessage({ type: 'pn-wa-result', ...result });
});
