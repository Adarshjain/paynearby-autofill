// PayNearby autofill: sends the AEPS location QR on WhatsApp.
//
// The portal page (bridge.js) hands over the QR image. This worker opens each
// number's chat in a WhatsApp Web tab, one number after another, and
// whatsapp.js attaches the image there and presses send. WhatsApp Web must be
// linked (logged in) in this Chrome.

// Who gets the QR: WhatsApp numbers with the country code, digits only,
// e.g. '91XXXXXXXXXX'. Empty: nothing is sent.
const QR_WHATSAPP_NUMBERS = ['918015777553', '918682084784'];

const PORTAL_ORIGIN = 'https://retailerportal.paynearby.in/';
const WHATSAPP_URL = 'https://web.whatsapp.com/';
const JOB_KEY = 'pnQrJob';
// A send that has not finished by then is given up (the QR expires in 2 minutes).
const JOB_TIMEOUT_MS = 3 * 60 * 1000;

function numbersToSend() {
  return QR_WHATSAPP_NUMBERS.map((n) => String(n).replace(/\D/g, '')).filter((n) => n.length >= 10);
}

// The job lives in session storage, because Chrome may stop this worker while
// WhatsApp Web loads.
async function loadJob() {
  const stored = await chrome.storage.session.get(JOB_KEY);
  const job = stored[JOB_KEY];
  if (job && Date.now() - job.startedAt > JOB_TIMEOUT_MS) {
    await finishJob(job, 'timed out');
    return null;
  }
  return job || null;
}

function saveJob(job) {
  return chrome.storage.session.set({ [JOB_KEY]: job });
}

function openChat(tabId, number) {
  return chrome.tabs.update(tabId, { url: `${WHATSAPP_URL}send?phone=${number}` });
}

async function whatsappTab() {
  const [existing] = await chrome.tabs.query({ url: `${WHATSAPP_URL}*` });
  if (existing) return existing.id;
  const created = await chrome.tabs.create({ url: 'about:blank', active: false });
  return created.id;
}

async function startJob(image, sourceTabId) {
  const numbers = numbersToSend();
  if (!numbers.length) return { ok: false, reason: 'no WhatsApp numbers set' };
  // A newer QR replaces one still being sent.
  const job = {
    image,
    caption: `PayNearby location QR, ${new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}. Scan within 2 minutes.`,
    numbers,
    index: 0,
    given: -1,
    sent: 0,
    failed: [],
    sourceTabId,
    tabId: await whatsappTab(),
    startedAt: Date.now(),
  };
  await saveJob(job);
  await openChat(job.tabId, numbers[0]);
  return { ok: true, count: numbers.length };
}

async function finishJob(job, reason) {
  await chrome.storage.session.remove(JOB_KEY);
  const failed = job.failed.concat(reason ? job.numbers.slice(job.index).map((n) => `${mask(n)}: ${reason}`) : []);
  const report = { type: 'pn-qr-done', sent: job.sent, failed };
  if (job.sourceTabId != null) chrome.tabs.sendMessage(job.sourceTabId, report).catch(() => {});
}

function mask(number) {
  return `…${number.slice(-4)}`;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const tab = sender.tab;
  if (!message || !tab) return false;

  // From the portal: a new QR to send.
  if (message.type === 'pn-qr' && String(sender.url || '').startsWith(PORTAL_ORIGIN)) {
    const image = String(message.image || '');
    if (!image.startsWith('data:image/png;base64,')) return false;
    startJob(image, tab.id).then(sendResponse, (error) => sendResponse({ ok: false, reason: error.message }));
    return true;
  }

  // From WhatsApp Web, once loaded: is there an image to send in this tab?
  if (message.type === 'pn-wa-ready') {
    loadJob().then(async (job) => {
      // `given` stops a reload of the tab from sending the same message twice.
      if (!job || job.tabId !== tab.id || job.index >= job.numbers.length || job.given === job.index) {
        sendResponse(null);
        return;
      }
      job.given = job.index;
      await saveJob(job);
      sendResponse({ number: job.numbers[job.index], image: job.image, caption: job.caption });
    });
    return true;
  }

  // From WhatsApp Web: how the send went. Then the next number, or the report.
  if (message.type === 'pn-wa-result') {
    loadJob().then(async (job) => {
      sendResponse(true);
      if (!job || job.tabId !== tab.id) return;
      const number = job.numbers[job.index];
      if (message.ok) job.sent += 1;
      else job.failed.push(`${mask(number)}: ${message.reason || 'not sent'}`);
      job.index += 1;
      if (job.index >= job.numbers.length) {
        await finishJob(job);
        return;
      }
      await saveJob(job);
      await openChat(job.tabId, job.numbers[job.index]);
    });
    return true;
  }
  return false;
});
