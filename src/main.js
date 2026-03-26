const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const path   = require('path');
const fs     = require('fs');
const http   = require('http');
const urlMod = require('url');

// Load .env from project root (works both in dev and when packaged)
const envPath = app.isPackaged
  ? path.join(process.resourcesPath, '.env')
  : path.join(__dirname, '..', '.env');
require('dotenv').config({ path: envPath });

const { google } = require('googleapis');

const USER_DATA  = app.getPath('userData');
const DB_PATH    = path.join(USER_DATA, 'data.json');
const PDF_DIR    = path.join(USER_DATA, 'invoices');
const AUTH_PATH  = path.join(USER_DATA, 'auth.json');

const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.send'];

// ── DB ───────────────────────────────────────────────────────
function ensureDirs() {
  if (!fs.existsSync(PDF_DIR)) fs.mkdirSync(PDF_DIR, { recursive: true });
}

function defaultDB() {
  return {
    settings: {
      studioName:   "Actor's Take Self-Tape Studio@Mississauga",
      yourName:     'Soma Narayanan',
      yourEmail:    '',
      yourAddress:  'Unit 5906, 3900 Confederation Pkwy\nMississauga, ON, L5B0M3',
      hstNumber:    '71693 4815 RT0001',
      hstRate:      13,
      rates: { min30: 0, min60: 0, min90: 0, min120: 0, packaging: 0 },
      paymentNote:  'Interac e-Transfer to '
    },
    clients:  [],
    invoices: []
  };
}

function loadDB() {
  if (!fs.existsSync(DB_PATH)) {
    const d = defaultDB();
    fs.writeFileSync(DB_PATH, JSON.stringify(d, null, 2));
    return d;
  }
  try {
    return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  } catch(e) {
    return defaultDB();
  }
}

function saveDB(data) {
  fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2));
}

// ── OAuth helpers ─────────────────────────────────────────────
function makeOAuthClient(redirectUri) {
  return new google.auth.OAuth2(
    process.env.OAUTH_CLIENT_ID,
    process.env.OAUTH_CLIENT_SECRET,
    redirectUri || ''
  );
}

function loadTokens() {
  try { return fs.existsSync(AUTH_PATH) ? JSON.parse(fs.readFileSync(AUTH_PATH, 'utf8')) : null; }
  catch(e) { return null; }
}

function saveTokens(tokens) {
  fs.writeFileSync(AUTH_PATH, JSON.stringify(tokens, null, 2));
}

function getAuthedClient() {
  const tokens = loadTokens();
  if (!tokens?.refresh_token) return null;
  const client = makeOAuthClient();
  client.setCredentials(tokens);
  client.on('tokens', newTokens => saveTokens({ ...loadTokens(), ...newTokens }));
  return client;
}

// ── Window ───────────────────────────────────────────────────
let mainWin;

function createWindow() {
  mainWin = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#0c0c0c',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0c0c0c', symbolColor: '#666', height: 38 },
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });
  mainWin.loadFile(path.join(__dirname, 'index.html'));
}

app.whenReady().then(() => { ensureDirs(); createWindow(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// ── IPC ──────────────────────────────────────────────────────
ipcMain.handle('load-data', () => loadDB());

ipcMain.handle('save-settings', (_, settings) => {
  const db = loadDB();
  db.settings = settings;
  saveDB(db);
  return { ok: true };
});

ipcMain.handle('get-clients', () => {
  const db = loadDB();
  return db.clients;
});

ipcMain.handle('save-invoice', (_, invoiceData) => {
  const db = loadDB();

  // Upsert client — prefer lookup by ID (preserves edits to name/email/phone)
  let client = invoiceData.clientId
    ? db.clients.find(c => c.id === invoiceData.clientId)
    : db.clients.find(c => c.email.toLowerCase() === invoiceData.clientEmail.toLowerCase());

  if (!client) {
    // startAt: first invoice # for this client (e.g. 15 means they had 14 prior invoices elsewhere)
    const priorCount = invoiceData.startAt > 1 ? invoiceData.startAt - 1 : 0;
    client = {
      id: Date.now().toString(),
      name:  invoiceData.clientName,
      email: invoiceData.clientEmail,
      phone: invoiceData.clientPhone || '',
      invoiceCount: priorCount
    };
    db.clients.push(client);
  } else {
    // Always persist whatever the user had in the fields at submit time
    client.name  = invoiceData.clientName;
    client.email = invoiceData.clientEmail;
    client.phone = invoiceData.clientPhone || '';
  }
  client.invoiceCount = (client.invoiceCount || 0) + 1;

  // Invoice number: FIRSTNAME-001
  const firstName = client.name.trim().split(' ')[0].toUpperCase();
  const num = String(client.invoiceCount).padStart(3, '0');
  const invoiceNumber = `${firstName}-${num}`;

  const invoice = {
    id:           Date.now().toString(),
    clientId:     client.id,
    clientName:   client.name,
    clientEmail:  client.email,
    number:       invoiceNumber,
    date:         invoiceData.date,
    sessionDate:  invoiceData.sessionDate,
    projects:     invoiceData.projects,
    packaging:    invoiceData.packaging,
    subtotal:     invoiceData.subtotal,
    hst:          invoiceData.hst,
    total:        invoiceData.total,
    pdfPath:      ''
  };

  db.invoices.push(invoice);
  saveDB(db);
  return { ok: true, invoiceNumber, invoiceId: invoice.id, clientId: client.id };
});

ipcMain.handle('choose-folder', async () => {
  const result = await dialog.showOpenDialog(mainWin, {
    properties: ['openDirectory', 'createDirectory'],
    title: 'Choose invoice output folder'
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('generate-pdf', async (_, { invoiceId, html }) => {
  const db = loadDB();
  const invoice = db.invoices.find(i => i.id === invoiceId);
  if (!invoice) return { ok: false, error: 'Invoice not found' };

  // Determine output directory: configured path (+ year subfolder) or default
  const baseDir = db.settings.invoicePath || PDF_DIR;
  const yearDir = path.join(baseDir, new Date().getFullYear().toString());
  if (!fs.existsSync(yearDir)) fs.mkdirSync(yearDir, { recursive: true });

  // Render HTML in a hidden window and print to PDF
  const pdfWin = new BrowserWindow({
    show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true }
  });

  await pdfWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));

  const pdfBuffer = await pdfWin.webContents.printToPDF({
    pageSize: 'A4',
    printBackground: true,
    marginType: 0,
    margins: { top: 0, bottom: 0, left: 0, right: 0 }
  });

  pdfWin.close();

  const fileName = `${invoice.number}_${invoice.clientName.replace(/\s+/g, '_')}.pdf`;
  const pdfPath  = path.join(yearDir, fileName);
  fs.writeFileSync(pdfPath, pdfBuffer);

  // Update invoice record with path
  invoice.pdfPath = pdfPath;
  saveDB(db);

  return { ok: true, pdfPath };
});

ipcMain.handle('get-auth-status', () => {
  const tokens = loadTokens();
  return { authenticated: !!(tokens?.refresh_token) };
});

ipcMain.handle('start-auth', () => {
  return new Promise((resolve) => {
    let oauthClient;

    const server = http.createServer(async (req, res) => {
      const parsed = urlMod.parse(req.url, true);
      if (!parsed.query.code) { res.end(); return; }

      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html><body style="font-family:sans-serif;padding:2rem;font-family:sans-serif"><h2>✓ Authorization complete</h2><p>You can close this tab and return to the app.</p></body></html>');
      server.close();

      try {
        const { tokens } = await oauthClient.getToken(parsed.query.code);
        saveTokens(tokens);
        resolve({ ok: true });
      } catch(e) {
        resolve({ ok: false, error: e.message });
      }
    });

    // Port 0 = OS picks a free port automatically — no conflicts ever
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const redirectUri = `http://127.0.0.1:${port}`;
      oauthClient = makeOAuthClient(redirectUri);
      const authUrl = oauthClient.generateAuthUrl({
        access_type: 'offline',
        prompt: 'consent',
        scope: GMAIL_SCOPES
      });
      shell.openExternal(authUrl);
    });

    server.on('error', e => resolve({ ok: false, error: e.message }));
  });
});

ipcMain.handle('revoke-auth', () => {
  if (fs.existsSync(AUTH_PATH)) fs.unlinkSync(AUTH_PATH);
  return { ok: true };
});

ipcMain.handle('send-email', async (_, { to, subject, body, pdfPath, pdfName }) => {
  const authClient = getAuthedClient();
  if (!authClient) return { ok: false, needsAuth: true };

  try {
    const gmail    = google.gmail({ version: 'v1', auth: authClient });
    const boundary = `boundary_${Date.now()}`;
    const pdfB64   = fs.readFileSync(pdfPath).toString('base64');
    const bodyB64  = Buffer.from(body).toString('base64');

    const subjectEncoded = `=?UTF-8?B?${Buffer.from(subject).toString('base64')}?=`;

    const mime = [
      `To: ${to}`,
      `Subject: ${subjectEncoded}`,
      `MIME-Version: 1.0`,
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      ``,
      `--${boundary}`,
      `Content-Type: text/plain; charset=utf-8`,
      `Content-Transfer-Encoding: base64`,
      ``,
      bodyB64,
      ``,
      `--${boundary}`,
      `Content-Type: application/pdf; name="${pdfName}"`,
      `Content-Disposition: attachment; filename="${pdfName}"`,
      `Content-Transfer-Encoding: base64`,
      ``,
      pdfB64,
      ``,
      `--${boundary}--`
    ].join('\r\n');

    await gmail.users.messages.send({
      userId: 'me',
      requestBody: { raw: Buffer.from(mime).toString('base64url') }
    });

    return { ok: true };
  } catch(e) {
    console.error('[send-email]', e);
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('show-pdf', (_, pdfPath) => {
  shell.openPath(pdfPath);
  return { ok: true };
});

ipcMain.handle('show-in-folder', (_, pdfPath) => {
  shell.showItemInFolder(pdfPath);
  return { ok: true };
});

ipcMain.handle('get-invoices', () => {
  const db = loadDB();
  return db.invoices.slice().reverse();
});

ipcMain.handle('delete-invoice', (_, invoiceId) => {
  const db = loadDB();
  const inv = db.invoices.find(i => i.id === invoiceId);
  if (inv && inv.pdfPath && fs.existsSync(inv.pdfPath)) {
    fs.unlinkSync(inv.pdfPath);
  }
  db.invoices = db.invoices.filter(i => i.id !== invoiceId);
  saveDB(db);
  return { ok: true };
});
