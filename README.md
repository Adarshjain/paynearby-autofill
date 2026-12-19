# PayNearby autofill

A personal Chrome extension for the PayNearby retailer portal
(retailerportal.paynearby.in).

- Login page: fills the mobile number and password (you click LOGIN).
- AEPS page: mobile number autofill, bank buttons, F3 / F5 / F6 shortcuts, and WITHDRAW (F5) / NEW / CLOSE (Esc) buttons on the result screen in place of the site's REPEAT / NEW / GO HOME.
- Top strip on every page: wallet balances and a GET DATA button.
- Account statement: opens on today, date range bar with APPLY & GET DATA
  (shows the range, copies its figures as JSON), and a withdrawal commission
  table.

## Set up

1. Fill in the mobile number and password in `login-details.js`.
2. Open `chrome://extensions`, turn on Developer mode, choose Load unpacked and
   pick this folder.
3. After any change to the files, press the reload button on the extension card.

The AEPS mobile number is set at the top of `content.js`.
