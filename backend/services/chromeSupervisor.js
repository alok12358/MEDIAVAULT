const { spawn } = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs');
const axios = require('axios');

async function isCdpAvailable() {
  try {
    const res = await axios.get('http://127.0.0.1:9222/json/version', { timeout: 1500 });
    return res.status === 200;
  } catch (_) {
    return false;
  }
}

let chromeProc = null;

async function ensureChrome() {
  if (await isCdpAvailable()) return true;

  const isWin = process.platform === 'win32';
  let chromeExe = isWin ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : '/usr/bin/google-chrome';
  if (!isWin) {
    if (!fs.existsSync(chromeExe) && fs.existsSync('/usr/bin/chromium-browser')) chromeExe = '/usr/bin/chromium-browser';
    else if (!fs.existsSync(chromeExe) && fs.existsSync('/usr/bin/chromium')) chromeExe = '/usr/bin/chromium';
  }

  if (!fs.existsSync(chromeExe)) {
    return false;
  }

  const cdpDataDir = path.join(os.homedir(), '.mediavault-chrome-cdp');

  const args = [
    '--remote-debugging-port=9222',
    `--user-data-dir=${cdpDataDir}`,
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    'about:blank'
  ];

  try {
    chromeProc = spawn(chromeExe, args, {
      detached: true,
      stdio: 'ignore'
    });
    chromeProc.on('error', () => {});
    chromeProc.unref();
  } catch (_) {
    return false;
  }

  for (let i = 0; i < 15; i++) {
    await new Promise(r => setTimeout(r, 400));
    if (await isCdpAvailable()) {
      return true;
    }
  }
  return false;
}

module.exports = { ensureChrome, isCdpAvailable };

if (require.main === module) {
  ensureChrome().then(ok => console.log('Chrome ensured:', ok));
}
