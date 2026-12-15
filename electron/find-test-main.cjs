const { app, BrowserWindow } = require('electron');

let windowRef;
let timer;
app.whenReady().then(async () => {
  windowRef = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  timer = setTimeout(() => { console.error('FIND_TEST_FAIL timeout'); app.exit(1); }, 10000);
  windowRef.webContents.on('found-in-page', (_event, result) => {
    if (!result.finalUpdate) return;
    clearTimeout(timer);
    const passed = result.matches === 3;
    console.info(`FIND_TEST_${passed ? 'PASS' : 'FAIL'} matches=${result.matches}`);
    windowRef.close();
    app.quit();
    if (!passed) process.exitCode = 1;
  });
  await windowRef.loadURL('data:text/html,<main><p>needle one</p><p>needle two</p><p>needle three</p></main>');
  windowRef.webContents.findInPage('needle');
}).catch((error) => {
  console.error(`FIND_TEST_FAIL ${error instanceof Error ? error.name : 'Error'}`);
  app.exit(1);
});

app.on('will-quit', () => clearTimeout(timer));
