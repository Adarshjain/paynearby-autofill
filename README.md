# PayNearby autofill

A personal Chrome extension for the PayNearby retailer portal
(retailerportal.paynearby.in).

- Login page: fills the mobile number and password (you click LOGIN).
- AEPS page: mobile number autofill, bank buttons, F3 / F5 / F6 shortcuts, the site's REPEAT plus WITHDRAW (F5) / NEW (F2) / CLOSE (Esc) on the result screen in place of its NEW / GO HOME, F2 for a new customer on the form; the amount chips (₹500, ...) leave the cursor in the amount field; the Cash deposit option is hidden; the
  Aadhaar number is shown in full (in the field and on the scan and result screens).
- Top strip on every page: wallet balances, GET DATA, and SETTLE (opens Withdraw
  to bank, chooses NEFT and fills the settlement balance in whole rupees; you
  press WITHDRAW).
- Account statement: opens on today, date range bar with APPLY & GET DATA
  (shows the range, copies its figures as JSON), and a withdrawal commission
  table.

## Set up

1. Fill in the mobile number and password in `login-details.js`.
2. Open `chrome://extensions`, turn on Developer mode, choose Load unpacked and
   pick this folder.
3. After any change to the files, press the reload button on the extension card.

The AEPS mobile number is set at the top of `content.js`.
