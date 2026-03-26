# Actor's Take Invoice
Invoicing desktop app for Actor's Take Self-Tape Studio @ Mississauga.

## First-time setup

You need Node.js installed (you already have this from your Expo work).

### 1. Install dependencies
Open a terminal in this folder and run:
```
npm install
```

### 2. Run in development (to test before building)
```
npm start
```
This opens the app directly — no install needed. Use this to test everything first.

### 3. Build the Windows installer (.exe)
```
npm run build
```
This creates a `dist/` folder with a `.exe` setup file.
Double-click it to install like any normal Windows app — it adds a Start Menu shortcut and Desktop icon.

---

## How to use

1. **Go to Settings first** — fill in your email, rates (30min / 1hr / 1.5hr / 2hr / packaging), and payment info (e.g. "Interac e-Transfer to soma@email.com")
2. **New Invoice** — enter client name + email, add projects (each with duration), toggle packaging if needed
3. **Generate PDF & Send** — creates the PDF, saves it to your AppData/invoices folder, opens Gmail compose pre-filled
4. Attach the PDF manually from the invoices folder before sending (Gmail compose will already have the email body filled in)

## Invoice numbering
Each client gets their own sequential numbering:
- First invoice for Jane Smith → `JANE-001`
- Second invoice for Jane Smith → `JANE-002`
- First invoice for Michael Jones → `MICHAEL-001`

## Where are my files?
- **Invoices (PDFs):** `%AppData%\actors-take-invoice\invoices\`
- **Data (JSON):** `%AppData%\actors-take-invoice\data.json`

## Notes
- All data is stored locally on your machine — nothing is sent to any server
- The app uses your default browser to open Gmail compose
- PDF is generated from the invoice HTML template built into the app
