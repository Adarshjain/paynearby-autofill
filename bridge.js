// PayNearby autofill: passes messages between content.js, which runs in the
// page and cannot reach the extension, and the extension's worker
// (background.js). Used to send the AEPS location QR on WhatsApp.

window.addEventListener('message', (event) => {
  if (event.source !== window || !event.data || event.data.type !== 'pn-autofill-qr') return;
  const image = event.data.image;
  if (typeof image !== 'string' || !image.startsWith('data:image/png;base64,')) return;
  chrome.runtime.sendMessage({ type: 'pn-qr', image }, (answer) => {
    const reply = answer || { ok: false, reason: (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'no answer' };
    window.postMessage({ type: 'pn-autofill-qr-status', stage: 'started', ...reply }, location.origin);
  });
});

chrome.runtime.onMessage.addListener((message) => {
  if (message && message.type === 'pn-qr-done') {
    window.postMessage({ type: 'pn-autofill-qr-status', stage: 'done', sent: message.sent, failed: message.failed }, location.origin);
  }
});
