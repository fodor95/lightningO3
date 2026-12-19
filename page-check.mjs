// Headless check of the page in the installed Chrome. It saves a visit, so it wants a server of its own with an empty file:
//   .venv\Scripts\python server.py --port 8766 --db <new file>
// Needs puppeteer-core once: npm i --no-save puppeteer-core
// Usage: node page-check.mjs <empty folder for the browser profile and screenshots> [48 kHz wav played as the microphone]
// The wav is expected to say the demo sentence about patient 14 (s01 of the speech benchmark).
// O3_URL names another server. O3_FAKE_MAIL=1 says that server's e-mail goes to a fake mail server, so the check may
// press the send button. Never set it for a server that has a real mail account.
import puppeteer from 'puppeteer-core';
import http from 'node:http';
const [shots, wav] = process.argv.slice(2);
const URL = process.env.O3_URL || 'http://127.0.0.1:8766/';
const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];
if (wav) args.push(`--use-file-for-fake-audio-capture=${wav}%noloop`);
const ok = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); if (!cond) process.exitCode = 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const saved = async () => (await (await fetch(URL + 'visits')).json()).visits;
if ((await saved()).length) { console.log('STOP: this server already holds visits. Start one with --db <new file>.'); process.exit(1); }

// The server itself: who may call it, and what it does with silence and with junk.
const post = (path, headers, body) => new Promise((resolve, reject) => {
  const req = http.request(URL + path, { method: 'POST', headers }, (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode, body: d })); });
  req.on('error', reject); req.end(body);
});
const silence = Buffer.alloc(44 + 32000); // 1 s of 16 kHz mono silence
silence.write('RIFF', 0); silence.writeUInt32LE(36 + 32000, 4); silence.write('WAVEfmt ', 8); silence.writeUInt32LE(16, 16); silence.writeUInt16LE(1, 20);
silence.writeUInt16LE(1, 22); silence.writeUInt32LE(16000, 24); silence.writeUInt32LE(32000, 28); silence.writeUInt16LE(2, 32); silence.writeUInt16LE(16, 34);
silence.write('data', 36); silence.writeUInt32LE(32000, 40);
let r = await post('transcribe', { 'Content-Length': silence.length }, silence);
ok('silence gives empty text, no invented sentence', r.status === 200 && JSON.parse(r.body).text === '', r.body);
r = await post('transcribe', { 'Content-Length': silence.length, Origin: 'http://example.com' }, silence);
ok('another website is refused', r.status === 403);
r = await post('transcribe', { 'Content-Length': 9 }, 'not audio');
ok('junk is refused without a crash', r.status === 400);
r = await post('transcribe', { 'Content-Length': 21 * 1024 * 1024 }, '');
ok('oversized upload is refused before it is read', r.status === 413);
ok('only the three page files are served', (await fetch(URL + 'server.py')).status === 404 && (await fetch(URL + 'visits.db')).status === 404 && (await fetch(URL + 'extract.js')).status === 200);
const sentence = Buffer.from(JSON.stringify({ staff: 'A', data: '2026-12-16', sentence: 'Am fost la pacientul 14, i-am administrat morfină.' }));
r = await post('visits', { 'Content-Length': sentence.length }, sentence);
ok('the visit store refuses anything but form fields', r.status === 400 && (await saved()).length === 0);

const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, userDataDir: shots + '/profile', args });
const page = await browser.newPage();
await page.setViewport({ width: 700, height: 1100 });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('dialog', (d) => d.accept());
await page.goto(URL);
// A visit the earlier version kept in this browser: the page has to hand it to the server.
await page.evaluate(() => localStorage.setItem('o3', JSON.stringify({ staff: '[Asistent 2]', visits: [{ id: 5, staff: '[Asistent 2]', pacient: 3, data: '2026-11-30', start: '09:00', end: '09:20', durata: 20, tip: 'urgenta', loc: null, km: 7, insotitor: null }] })));
await page.reload();
await page.waitForFunction(() => !/visits/.test(localStorage.getItem('o3')), { timeout: 10000 });
let kept = await saved();
ok('a visit kept in the browser by the earlier version moves to the server', kept.length === 1 && kept[0].pacient === 3 && kept[0].km === 7 && (await page.evaluate(() => localStorage.getItem('o3'))) === '{"staff":"[Asistent 2]"}');
await fetch(URL + 'visits/' + kept[0].id, { method: 'DELETE' });
await page.evaluate(() => localStorage.clear()); await page.reload();
const val = (k) => page.$eval('#f-' + k, (e) => e.value);
const say = () => page.$eval('#say', (e) => e.textContent);
const warn = () => page.$eval('#warn', (e) => (e.hidden ? '' : e.innerText.trim()));
const type = (k, v) => page.$eval('#f-' + k, (e, x) => { e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); }, v);
const tell = async (text) => { await page.$eval('#text', (e, t) => { e.value = t; }, text); await page.click('#fill'); };
const today = await page.evaluate(() => isoToday());

await page.waitForFunction(() => /placa video|procesor/.test(document.querySelector('#stt').textContent), { timeout: 10000 });
console.log('speech line:', await page.$eval('#stt', (e) => e.textContent));
await tell('Am fost la pacientul paisprezece azi, de la zece la zece patruzeci și cinci, vizită de rutină.');
ok('typed sentence fills the record', (await val('pacient')) === '14' && (await val('data')) === today && (await val('start')) === '10:00' && (await val('end')) === '10:45' && (await val('durata')) === '45' && (await val('tip')) === 'rutina');
ok('filled fields are marked, the record is ready', (await page.$eval('#t-durata', (e) => e.textContent)) === 'calculat' && /Fișa este gata/.test(await say()) && !(await page.$eval('#save', (e) => e.disabled)));
await page.screenshot({ path: shots + '/1-filled.png', fullPage: true });

await page.click('#reset');
await tell('Azi dimineață la opt și jumătate am fost la pacienta nouăsprezece, am stat cincizeci de minute, i-am administrat morfină.');
const all = await page.$$eval('#form input, #form select', (els) => els.map((e) => e.value).join('|'));
ok('medical words reach no field and the reminder shows', !/morfin/i.test(all) && !(await page.$eval('#med', (e) => e.hidden)) && (await val('start')) === '08:30', all);
ok('the assistant asks for the missing visit type', (await say()) === 'Ce fel de vizită a fost?');
await tell('de rutină');
ok('a short reply fills the asked field', (await val('tip')) === 'rutina' && /Fișa este gata/.test(await say()));

// Values that do not fit: "ieri" keeps these independent of the hour the check runs at.
await page.click('#reset');
await tell('Am fost la pacientul 14 ieri, de la 10 la 10 și 45, vizită de rutină.');
ok('a sentence that fits gives no warning', (await warn()) === '' && (await val('durata')) === '45');
await page.click('#reset');
await tell('Am fost la pacientul 14 ieri, de la 10 la 10 și 45, a durat o oră. Vizită de rutină.');
ok('a length that contradicts the times gives a warning, and saving stays possible', /sunt 45 min, dar durata este 60 min/.test(await warn()) && !(await page.$eval('#save', (e) => e.disabled)), await warn());
await type('durata', '45');
ok('the warning goes once the values agree', (await warn()) === '');
await page.screenshot({ path: shots + '/4-warning-gone.png', fullPage: true });
await page.click('#reset');
await tell('Am fost la pacientul 14 ieri, de la 10 la 9 și 45. Vizită de rutină.');
ok('a visit of many hours gives a warning', /Durata este 705 min/.test(await warn()), await warn());
await page.screenshot({ path: shots + '/5-warning.png', fullPage: true });
await type('data', await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 60); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }));
ok('a day far back gives a warning', /cu mult în urmă/.test(await warn()), await warn());

await page.click('#reset');
await tell('Am fost la pacientul șapte.');
ok('asks for the start time first', (await say()) === 'La ce oră a început vizita?');
await tell('la zece și un sfert');
ok('then for the length', (await val('start')) === '10:15' && (await say()) === 'Cât a durat vizita?');
await tell('patruzeci');
ok('a bare number is minutes, the end is worked out', (await val('durata')) === '40' && (await val('end')) === '10:55' && (await say()) === 'Ce fel de vizită a fost?');
await page.select('#f-tip', 'evaluare');
await type('durata', '50');
ok('a typed correction recalculates the end', (await val('end')) === '11:05');
await tell('am stat douăzeci de minute');
ok('a later sentence does not overwrite what was typed', (await val('durata')) === '50');
await type('insotitor', '<img src=x onerror="window.__xss=1">');
await page.click('#save');
await page.waitForFunction(() => /a fost salvată|nu a putut/.test(document.querySelector('#say').textContent), { timeout: 10000 });
kept = await saved();
ok('the saved visit is on the server and holds only form fields, not the sentence', kept.length === 1 && Object.keys(kept[0]).sort().join() === 'data,durata,end,id,insotitor,km,loc,pacient,staff,start,tip'
  && !/stat|fost/.test(JSON.stringify(kept)) && !/visits/.test(await page.evaluate(() => localStorage.getItem('o3') || '')), JSON.stringify(kept));
ok('after saving, the assistant points to the manual part', /Partea medicală se completează de mână/.test(await say()) && (await val('pacient')) === '');
await tell('Azi la zece și un sfert am fost la pacientul șapte.');
ok('the same patient, day and hour again gives a warning', /este deja salvată/.test(await warn()), await warn());
await page.click('#reset');

await page.click('button[data-view="rezumat"]');
const sum = await page.$eval('#sum', (e) => e.innerText);
ok('summary counts the visit for the staff member', /\[Asistent 1\]\s+1\s+50 min/.test(sum), sum.replace(/\s+/g, ' ').slice(0, 120));
ok('hostile text in a record stays text', (await page.evaluate(() => window.__xss)) === undefined);
await page.screenshot({ path: shots + '/2-summary.png', fullPage: true });

await page.evaluate(() => { window.print = () => { window.__printed = true; }; });
await page.click('#print');
await page.emulateMediaType('print');
const shown = (sel) => page.$eval(sel, (e) => getComputedStyle(e).display !== 'none');
ok('the print button prints the summary as a sheet without controls', (await page.evaluate(() => window.__printed)) === true && (await shown('#sum table')) && (await shown('#rezumat .practice'))
  && !(await shown('nav')) && !(await shown('#print')) && !(await shown('#sum td button')) && !(await shown('header label')));
const pdf = await page.pdf({ path: shots + '/summary.pdf', format: 'A4' });
ok('the browser makes a PDF of it', pdf.length > 1500 && Buffer.from(pdf.subarray(0, 4)).toString() === '%PDF', pdf.length + ' bytes');
await page.emulateMediaType('screen');

const mailTo = (await (await fetch(URL + 'health')).json()).mail_to;
if (!mailTo) ok('with no mail account set up the page says so and shows no send button', (await page.$eval('#mail', (e) => e.hidden)) && /nu este configurată/.test(await page.$eval('#mailnote', (e) => e.textContent)));
else if (process.env.O3_FAKE_MAIL === '1') {
  await page.click('#mail');
  await page.waitForFunction(() => /Trimis la|nu a putut/.test(document.querySelector('#mailnote').textContent), { timeout: 30000 });
  ok('the summary is e-mailed to the fixed address', (await page.$eval('#mailnote', (e) => e.textContent)) === `Trimis la ${mailTo}.`, await page.$eval('#mailnote', (e) => e.textContent));
} else console.log('SKIP e-mail: this server has a mail account and O3_FAKE_MAIL is not set, so the send button is not pressed');

await page.reload();
await page.click('button[data-view="rezumat"]');
await page.waitForFunction(() => /50 min/.test(document.querySelector('#sum').innerText), { timeout: 10000 });
ok('visits survive a reload', (await page.$$eval('#sum button[data-del]', (b) => b.length)) === 1);
await page.click('#sum button[data-del]');
await page.waitForFunction(() => /Nicio vizită/.test(document.querySelector('#sum').innerText), { timeout: 10000 });
ok('a deleted visit is gone from the server', (await saved()).length === 0);
await page.click('button[data-view="vizita"]');

if (wav) { // spoken path: the wav plays as the microphone
  await page.click('#mic');
  await sleep(9500);
  await page.click('#mic');
  await page.waitForFunction(() => document.querySelector('#text').value !== '' || /nu a mers|Nu am auzit/.test(document.querySelector('#say').textContent), { timeout: 60000 });
  console.log('heard:', await page.$eval('#text', (e) => e.value), '|', await page.$eval('#stt', (e) => e.textContent));
  ok('spoken sentence fills the record', (await val('pacient')) === '14' && (await val('start')) === '10:00' && (await val('end')) === '10:45' && (await val('tip')) === 'rutina');
  await page.screenshot({ path: shots + '/3-spoken.png', fullPage: true });
}
ok('no errors on the page', errors.length === 0, errors.join(' | '));
await browser.close();
