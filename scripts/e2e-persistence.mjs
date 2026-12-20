import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ args: ['--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage','--disable-gpu'], executablePath: await chromium.executablePath(), headless: 'shell', userDataDir: '/tmp/e2e-profile' });
const page = await browser.newPage();
const t0 = Date.now(); const ts = () => ((Date.now()-t0)/1000).toFixed(1).padStart(5)+'s';
page.on('console', m => { const t=m.text(); if (!/React DevTools|HMR/.test(t)) console.log(ts(),'console.'+m.type(), t.slice(0,300)); });
page.on('pageerror', e => console.log(ts(),'PAGEERROR', String(e).slice(0,400)));
page.on('requestfailed', r => console.log(ts(),'REQFAILED', r.url(), r.failure()?.errorText));
const term = () => page.evaluate(() => document.querySelector('.xterm-rows')?.innerText || '');
const btn = (label) => page.evaluate(l => { const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim().includes(l) && !b.disabled); if(b){b.click(); return true} return false }, label);
const waitFor = async (re, ms) => { const end=Date.now()+ms; while(Date.now()<end){ const t=await term(); if(re.test(t)) return true; await sleep(1500);} return false; };
const type = async (cmd, wait=3500) => { await page.keyboard.type(cmd); await page.keyboard.press('Enter'); await sleep(wait); };
const phase = process.env.PHASE || 'first';
await page.goto('http://localhost:3000/', { waitUntil: 'load' });
await sleep(2500);
console.log(ts(),'isolated', await page.evaluate(()=>crossOriginIsolated), 'badge:', await page.evaluate(()=>document.querySelector('.stopped-badge')?.innerText));
console.log(ts(),'click start:', await btn('Download & start') || await btn('Start environment'));
if (phase==='first') {
  const ok = await waitFor(/press Enter|~ #/, 150000);
  console.log(ts(),'booted:', ok);
  if (ok) {
    await page.click('.xterm'); await page.keyboard.press('Enter'); await sleep(2000);
    await type('uname -m');
    await type('echo persisted-ok-12345 > /root-marker.txt; mkdir -p /mnt/x; echo hi > /mnt/x/a; sync; echo synced', 5000);
    await type('cat /root-marker.txt');
  }
} else {
  const ok = await waitFor(/press Enter|~ #/, 120000);
  console.log(ts(),'booted:', ok);
  if (ok) { await page.click('.xterm'); await page.keyboard.press('Enter'); await sleep(2000); await type('cat /root-marker.txt; ls /mnt/x'); }
}
console.log('--- TERMINAL TAIL ---\n' + (await term()).slice(-700));
console.log('banner:', await page.evaluate(()=>document.querySelector('.install-banner')?.innerText));
console.log('storage card:', await page.evaluate(()=>[...document.querySelectorAll('.info-card')].map(c=>c.innerText.replace(/\n/g,' | '))));
await browser.close();
