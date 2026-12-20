import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
const URL_ = process.env.URL_ || 'http://localhost:3000/qemu-test';
const WAIT = Number(process.env.WAIT || 45) * 1000;
const browser = await puppeteer.launch({
  args: ['--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage','--disable-gpu'],
  executablePath: await chromium.executablePath(),
  headless: 'shell',
});
const page = await browser.newPage();
const t0 = Date.now();
const ts = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(5) + 's';
page.on('console', m => console.log(ts(), 'console.' + m.type(), m.text().slice(0, 300)));
page.on('framenavigated', f => console.log(ts(), 'NAVIGATED', f.url()));
page.on('pageerror', e => console.log(ts(), 'PAGEERROR', String(e).slice(0, 400)));
page.on('requestfailed', r => console.log(ts(), 'REQFAILED', r.url(), r.failure()?.errorText));
page.on('response', r => {
  const u = r.url();
  if (u.includes('/emulator/') || u.includes('/qemu-test') || u.includes('vendor')) {
    const h = r.headers();
    console.log(ts(), 'RESP', r.status(), u.replace('http://localhost:3000', ''),
      'COEP=' + (h['cross-origin-embedder-policy'] || '-'), 'COOP=' + (h['cross-origin-opener-policy'] || '-'), 'CORP=' + (h['cross-origin-resource-policy'] || '-'));
  }
});
browser.on('targetcreated', t => console.log(ts(), 'TARGET+', t.type(), t.url().replace('http://localhost:3000', '')));
browser.on('targetdestroyed', t => console.log(ts(), 'TARGET-', t.type(), t.url().replace('http://localhost:3000', '')));
await page.goto(URL_, { waitUntil: 'load' });
console.log(ts(), 'isolated=', await page.evaluate(() => [crossOriginIsolated, typeof SharedArrayBuffer]));
await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.includes('Start QEMU'))?.click());

const getText = () => page.evaluate(() => document.querySelector('.xterm-rows')?.innerText || '');
const deadline = Date.now() + WAIT;
while (Date.now() < deadline && !(await getText()).includes('press Enter')) await new Promise(r => setTimeout(r, 2000));
console.log(ts(), 'prompt reached:', (await getText()).includes('press Enter'));
if ((await getText()).includes('press Enter')) {
  await page.click('.xterm');
  await page.keyboard.press('Enter');
  await new Promise(r => setTimeout(r, 3000));
  for (const cmd of ['uname -a', 'cat /etc/os-release | head -3', 'ls /']) {
    await page.keyboard.type(cmd); await page.keyboard.press('Enter');
    await new Promise(r => setTimeout(r, 4000));
  }
}

console.log(ts(),'URL',page.url()); console.log('--- TERMINAL TAIL ---\n'+(await getText()).slice(-1200)); const state = await page.evaluate(() => {
  const M = window.Module || {};
  return {
    calledRun: M.calledRun, runtimeInit: M.runtimeInitialized,
    unused: M.PThread?.unusedWorkers?.length, running: M.PThread?.runningWorkers?.length,
    workersLoaded: M.PThread?.unusedWorkers?.map(w => w.loaded),
    fsInit: M.FS?.init?.initialized,
    qemuInstance: !!window.qemuInstance,
    terminalText: document.querySelector('.xterm-rows')?.innerText?.slice(-900),
  };
});
console.log(ts(), 'STATE', JSON.stringify(state, null, 1));
await browser.close();
