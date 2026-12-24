# Saldo — private expense tracker for Germany

Saldo is a private expense tracker for Germany. You add every expense by hand on your phone or laptop. For each expense Saldo stores the amount, the expense name, where you spent it, the category, how it was split, the payment method and a note. Saldo keeps your data on your device or in your private account, syncs between phone and laptop, and shows clear insights about your spending.

The app UI is in English. Amounts and dates use German formats (12,50 € and DD.MM.YYYY). There is no AI service and no receipt scanning: nothing is read from photos and no expense goes to an AI service. On the hosted website your data is stored in your private account (Cloudflare D1 through Freebuff Sites); on the local version it stays on your computer.

## Use Saldo on your phone (hosted website, no computer needed)

Saldo also runs as a hosted website. You only need the browser on your phone:

1. Open **https://saldo-receipt-scanner-46zihu.freebuff.site** on your phone or laptop.
2. Tap **Sign in with Freebuff** and sign in with your Freebuff account.
3. Tap **Add expense**, fill in the form, then tap **Add expense**. Use **Save & add another** to enter several entries quickly.

The hosted site keeps your expenses, categories and budgets in your private account (Cloudflare D1, keyed to your sign-in) and syncs them between your phone and laptop. On another device, sign in with the same Freebuff account and your data is there. To sign out, open **Data → Account & sync → Sign out**.

Build and deploy notes for the hosted site are in [SITE.md](SITE.md). The local version below still works without an account.

## What you can add for one expense

| Field | What it does |
| --- | --- |
| **Amount you paid** | The full amount of the bill. Accepts `12,50` and `12.50`. |
| **Expense name** | What you bought or paid for, e.g. `banana milk`, `coffee` or `rent`. It becomes the title of the entry in lists, search and CSV export. If you leave it empty, Saldo shows the store name instead. |
| **Where did you spend?** | Store name, restaurant or online platform (e.g. REWE, Café Mint, Amazon). Suggestions come from your own past entries. When an entry has an expense name, the store name is shown on the line below it. |
| **Place type** | **In store**, **Online** or **Other**. Use it to filter expenses and to see online vs. in-store spending in Insights. |
| **Date** | DD.MM.YYYY, with quick buttons for Today and Yesterday. Future dates are only allowed for recurring plans. |
| **Category** | Tap one of the category chips. The default list has 23 standard categories: Rent (Miete), Utilities, Internet & Phone, Rundfunkbeitrag, Insurance, Subscriptions, Groceries, Toiletries (Drogerie), Cosmetics (Kosmetik), Eating Out, Transport (incl. Deutschlandticket), Health, Household, Clothing, Electronics, Shopping, Leisure & Fun, Sports & Fitness, Travel, Education, Gifts & Donations, Pets and Other. Add your own on the Categories page. |
| **Split this expense?** | Choose **Only me**, or **Split with others** and fill in how many people share the bill (including you). If you enter 4 for a 23,57 € bill, Saldo counts only **5,89 €** (1/4) in your spending. The full 23,57 € stays saved in the entry and shows under the share. |
| **Payment method** | Cash, Debit card, Credit card, PayPal or Bank transfer. |
| **Repeat** | None, Monthly, Quarterly or Yearly. Saldo then adds each due occurrence automatically, once. |
| **Note** | Optional free text, up to 400 characters. |

You can edit any expense later. In the edit dialog you can also **Duplicate** an entry or delete it (with an **Undo** button in the toast).

## Other things Saldo does

- **Overview**: monthly total of your everyday spending, comparison with last month and the 6-month average at the same point in the month, daily average and projected month-end total, a separate **Fixed bills** section for rent, electricity, internet and health insurance, a **Total bills** block right below it that adds all fixed bills and all other spending into one overall amount, week bars (Monday to Sunday), budget watch, recent expenses and categories that are rising. Fixed bills are left out of your everyday spending total and are shown on their own.
- **Expenses**: search by expense name, store, category or note; filter by month, category, place type and payment method; sort by date or by your share (highest or lowest); group by day; edit, duplicate and delete.
- **Insights**: category changes ranked by increase, spending by category (donut), 12-month trend, top places, where you spent (in store / online / other), fixed vs. variable costs, budgets and a short plain-language summary. Fixed bills (rent, electricity, internet, health insurance) are shown on Overview, where the Total bills block adds them to your other spending, and are left out of everyday spending totals, the trend and charts.
- **Categories**: add, rename, recolour and delete categories, mark fixed costs, and set a monthly budget per category. Budget warnings start at 80 % and turn red at 100 %. Expenses in Rent (Miete), Utilities (Nebenkosten, electricity), Internet & Phone and Insurance count as fixed bills: they appear separately on Overview and do not add to your everyday spending total; the Total bills block adds them to your other spending. Split expenses still count only your share in your spending.
- **Recurring expenses**: rent, subscriptions and similar plans repeat monthly, quarterly or yearly. Each plan keeps its own expense name, place type and split, and you can pause, resume, edit or delete it at any time.
- **Import bank CSV**: bring in a German bank export (semicolons, comma decimals, DD.MM.YYYY). Match the columns, check the preview, skip income and duplicates automatically. An optional expense-name column is supported. Categories are suggested from places you have used before.
- **Export and backup**: CSV with expense name, full amount, my share, split count and place type; JSON backup with categories, budgets, recurring plans and settings. Restore a backup from the Data page.
- **Sample data**: load twelve months of example expenses, budgets and recurring plans, and remove them in one click.
- **Light and dark theme**, keyboard shortcuts (`N` new expense, `/` search, `Esc` close dialog), and a home-screen icon when you open the hosted site on your phone.

## Start on your computer

Needs Node.js 20 or newer.

```bash
cd expense-tracker
npm install
npm start
```

Open **http://localhost:3000** on the same computer.

- `npm start` listens on `127.0.0.1` only. Your data stays on this computer.
- Without the server you can also open `index.html` directly: everything except phone sync works, and data stays in this browser.

## Use Saldo on your phone with the local server

1. Connect the phone and the computer to the same Wi-Fi network.
2. Run `npm run start:lan` on the computer.
3. The terminal prints a private phone link such as `http://192.168.1.20:3000/?key=…`. Open it on the phone **once**.
4. On the phone, bookmark Saldo and add it to your home screen. Changes sync with the laptop when you save, switch back to the app, or reload.

Notes:

- The private link sets a cookie for one year. Other devices on the same Wi-Fi cannot open the app or the API without it. Only use `start:lan` on a network you trust, and do not open the port to the internet.
- The phone and the laptop share one saved state through the local server. If both devices save at almost the same time, Saldo merges the changes instead of overwriting them: new expenses, categories and plans from both sides are kept, and if the same entry was edited on both sides the last local save wins.

## Where data lives

- `data/state.json` — all expenses, categories, recurring plans and settings (shared by phone and laptop).
- `data/.access-token` — the secret for the phone link. Delete it while Saldo is stopped to get a new link.
- The browser also keeps a copy in local storage, so you can open the HTML file directly without the server.

Use **Data → Export** to download a CSV for spreadsheets or a JSON backup. Restore a JSON backup from the Data page.

## Tests

```bash
npm test
```

The test suite covers the core helpers in `core.js` (categories and the one-time catalog upgrade, place types, split shares and rounding, budgets, recurring plans, CSV import/export, backup and sync merge, sample data) and the local HTTP server (static file safety, state sync with conflict detection, legacy state upgrade, LAN link protection).

Hosted site: `node site/build.mjs` builds `site/public` (app, core, styles, icons) and `site/dist/worker.js` (auth + core + D1 state). `npm run site:dev` builds and runs the Worker locally with Wrangler on http://localhost:8787. See [SITE.md](SITE.md).
