// Run with: node --test
const test = require('node:test');
const assert = require('node:assert');
const E = require('./extract.js');
const FORM = require('./config.js');

const today = new Date(2026, 11, 17, 15, 0); // Thursday 17 December 2026
const parse = (s) => E.parse(s, { cfg: FORM, today });
const fields = (s) => parse(s).fields;

test('number words become digits', () => {
  assert.strictEqual(E.numbers('pacientul paisprezece'), 'pacientul 14');
  assert.strictEqual(E.numbers('douazeci si trei'), '23');
  assert.strictEqual(E.numbers('o suta doisprezece'), '112');
  assert.strictEqual(E.numbers('de la patru si zece pana la cinci fara douazeci'), 'de la 4 si 10 pana la 5 fara 20');
  assert.strictEqual(E.numbers('o ora si un sfert'), 'o ora si un sfert'); // "o" and "un" stay words
});

test('clock times in the forms speech recognition writes', () => {
  const min = (s, noSi) => { const c = E.clock(s, noSi); return c && c.min; };
  assert.strictEqual(min('10.45.'), 645);
  assert.strictEqual(min('1440'), 880);
  assert.strictEqual(min('10 45, vizita'), 645);
  assert.strictEqual(min('9 si jumatate'), 570);
  assert.strictEqual(min('11 si un sfert si am plecat'), 675);
  assert.strictEqual(min('9 fara un sfert'), 525);
  assert.strictEqual(min('5 fara 20'), 280);
  assert.strictEqual(min('9 si 9 si jumatate', true), 540); // "intre 9 si 9 si jumatate"
  assert.strictEqual(min('20 de minute'), null); // a length, not a time
  assert.strictEqual(min('36'), null);
});

test('the demo sentence: who, when, how long, what kind', () => {
  const r = parse('Am fost la pacientul paisprezece azi, de la zece la zece patruzeci și cinci, vizită de rutină.');
  assert.deepStrictEqual(r.fields, { pacient: 14, nou: false, data: '2026-12-17', start: '10:00', end: '10:45', durata: 45, tip: 'rutina', loc: null, km: null, insotitor: null });
  assert.strictEqual(r.src.durata, 'calculat');
  assert.strictEqual(r.src.start, 'spus');
});

test('the same sentence as speech recognition writes it', () => {
  const f = fields('Am fost la pacientul 14 azi, de la 10 la 10.45. Vizită de rutină.');
  assert.deepStrictEqual([f.pacient, f.start, f.end, f.durata, f.tip], [14, '10:00', '10:45', 45, 'rutina']);
});

test('ranges, arrivals and single times', () => {
  let f = fields('Vizită la pacienta 23, ieri, între ora 9 și 9 și jumătate.');
  assert.deepStrictEqual([f.data, f.start, f.end], ['2026-12-16', '09:00', '09:30']);
  f = fields('Astăzi am vizitat pacientul 7. Am ajuns la 11 și un sfert și am plecat la 12. Vizită de evaluare.');
  assert.deepStrictEqual([f.start, f.end, f.tip], ['11:15', '12:00', 'evaluare']);
  f = fields('Vizita telefonică cu aparținătorul pacientului 5, 15 minute, la ora 13.');
  assert.deepStrictEqual([f.pacient, f.start, f.durata, f.end, f.tip], [5, '13:00', 15, '13:15', 'telefonica']);
  f = fields('Am fost la pacientul 36 în băile Felix. Am plecat din sediu la nouă. Vizita a durat 40 de minute. Am parcurs 18 km.');
  assert.deepStrictEqual([f.pacient, f.start, f.durata, f.km, f.loc], [36, null, 40, 18, 'Băile Felix']); // leaving the office is not the start
  f = fields('Vizită la domiciliu la pacienta 23. Ieri, între ora 9.30 am făcut pansamentul.'); // recognition dropped half of the range
  assert.deepStrictEqual([f.pacient, f.data, f.start, f.end], [23, '2026-12-16', null, null]);
  assert.strictEqual(fields('Am fost la pacientul 4 între ora 9 și prânz.').start, '09:00');
});

test('an hour from 1 to 6 means the afternoon unless the sentence says otherwise', () => {
  assert.strictEqual(fields('Am fost la pacientul 3 la două și jumătate.').start, '14:30');
  assert.strictEqual(fields('Am fost la pacientul 3 azi-noapte la două.').start, '02:00');
  assert.strictEqual(fields('Am fost la pacientul 3 dimineața la șase.').start, '06:00');
  assert.strictEqual(fields('Am fost la pacientul 3 seara la opt.').start, '20:00');
  const f = fields('La pacientul 3, de la unsprezece la unu.');
  assert.deepStrictEqual([f.start, f.end, f.durata], ['11:00', '13:00', 120]);
});

test('lengths', () => {
  assert.strictEqual(fields('La pacientul 31, o oră și zece minute.').durata, 70);
  assert.strictEqual(fields('La pacientul 31. Ora și 10 minute.').durata, 70); // recognition dropped the "o"
  assert.strictEqual(fields('La pacientul 31 am stat două ore și jumătate.').durata, 150);
  assert.strictEqual(fields('La pacientul 31 un sfert de oră.').durata, 15);
  assert.strictEqual(fields('La pacientul 31, o jumătate de oră.').durata, 30);
});

test('days', () => {
  assert.strictEqual(fields('Marți am fost la pacientul 12.').data, '2026-12-15');
  assert.strictEqual(fields('Alaltăieri am fost la pacientul 12.').data, '2026-12-15');
  assert.strictEqual(fields('Am fost la pacientul 12 pe 30 noiembrie.').data, '2026-11-30');
  assert.strictEqual(fields('Am fost la pacientul 12 pe 28 decembrie.').data, '2025-12-28'); // a date still ahead means last year
  assert.strictEqual(fields('Am fost la pacientul 12.').data, null);
  assert.strictEqual(fields('Pacientul 12 e la noi de 3 luni.').data, null); // months, not Monday
});

test('a new patient has no number', () => {
  assert.deepStrictEqual([fields('Evaluare inițială la un pacient nou, astăzi.').pacient, fields('Evaluare inițială la un pacient nou.').nou], [null, true]);
  assert.deepStrictEqual([fields('Am fost la o pacientă nouă.').pacient, fields('Am fost la o pacientă nouă.').nou], [null, true]);
  assert.strictEqual(fields('Am fost la pacientul nouă.').pacient, 9);
});

test('locality and visit type survive recognition mistakes', () => {
  assert.strictEqual(fields('Vizită de rutină la pacientul 42 din Sânt Martin.').loc, 'Sânmartin');
  assert.strictEqual(fields('Vizită de rutină la pacientul 42 din S. Martin, de la 14 la 14.40.').loc, 'Sânmartin');
  assert.strictEqual(fields('Am fost la pacientul 2 în Oradea, pe strada Republicii.').loc, 'Oradea');
  assert.strictEqual(fields('Am fost la pacientul 2 la sediu.').loc, null);
  assert.strictEqual(fields('Am făcut conciliere pentru familie la pacientul 12.').tip, 'consiliere');
  assert.strictEqual(fields('Am dus medicamente și consumabile la pacienta 28.').tip, 'livrare');
  assert.strictEqual(fields('Vizită de evaluare inițială la pacientul 4.').tip, 'evaluare_initiala');
});

test('the colleague who came along keeps the original spelling', () => {
  assert.strictEqual(fields('Am fost împreună cu doctorița Popescu la pacientul 31.').insotitor, 'doctorița Popescu');
  assert.strictEqual(fields('Vizită la pacientul 4, împreună cu asistentul social.').insotitor, 'asistentul social');
  assert.strictEqual(fields('Am fost cu doamna doctor Ionescu la pacienta 47.').insotitor, 'doamna doctor Ionescu');
  assert.strictEqual(fields('Am venit cu medicamente la pacientul 4.').insotitor, null);
  assert.strictEqual(fields('Vizită telefonică cu aparținătorul pacientului 5.').insotitor, null);
});

test('medical details set the reminder and never reach a field', () => {
  for (const s of ['Azi la 8 și jumătate am fost la pacienta 19, am stat 50 de minute, i-am administrat morfină 10 mg.',
    'Pacientul 7, vizită de rutină, 30 de minute, tensiunea a fost 14 cu 9.']) {
    const r = parse(s);
    assert.strictEqual(r.medical, true);
    assert.ok(!/morfin|tensiun|14 cu 9|mg/i.test(JSON.stringify(r.fields)), JSON.stringify(r.fields));
  }
  const f = fields('Pacientul 7, vizită de rutină, 30 de minute, tensiunea a fost 14 cu 9.');
  assert.deepStrictEqual([f.pacient, f.start, f.durata], [7, null, 30]); // the blood pressure is not read as a time
  assert.strictEqual(parse('Am fost la pacientul 14 azi, de la 10 la 10:45, vizită de rutină.').medical, false);
});

test('short replies to one question', () => {
  const a = (k, s) => E.answer(k, s, { cfg: FORM, today });
  assert.strictEqual(a('pacient', 'paisprezece'), 14);
  assert.strictEqual(a('pacient', 'e un pacient nou'), 'nou');
  assert.strictEqual(a('start', 'la zece și un sfert'), '10:15');
  assert.strictEqual(a('start', 'pe la trei'), '15:00');
  assert.strictEqual(a('durata', 'patruzeci de minute'), 40);
  assert.strictEqual(a('durata', '40'), 40);
  assert.strictEqual(a('durata', 'o oră'), 60);
  assert.strictEqual(a('tip', 'de urgență'), 'urgenta');
  assert.strictEqual(a('data', 'ieri'), '2026-12-16');
  assert.strictEqual(a('start', 'nu știu'), null);
});

test('spellings speech recognition produced on the second test set', () => {
  assert.strictEqual(fields('Ier după amiază, vizită de urgență la pacientul 3.').data, '2026-12-16');
  assert.strictEqual(fields('Lune am fost la pacientul 60, între ora 8 și ora 9.').data, '2026-12-14');
  assert.strictEqual(fields('Alaltă ieri am fost la un pacient nou din Paleo.').data, '2026-12-15');
  assert.strictEqual(fields('Al alta ieri am fost la pacientul 2.').data, '2026-12-15');
  assert.strictEqual(fields('Alaltă ieri am fost la un pacient nou din Paleo.').loc, 'Paleu');
  assert.strictEqual(fields('Am dus scutece pacientului 33 inojorid. Am stat un sfert de oră.').loc, 'Nojorid');
  const f = fields('Evaluare inițială la pacientul 8, de la 9,5 la 11 fără 10.');
  assert.deepStrictEqual([f.start, f.end], ['09:30', '10:50']);
  assert.strictEqual(fields('Am fost la pacienta 85. Am ajuns la 9 fără un sfert și am stat oră.').durata, 60);
  assert.strictEqual(fields('Pacientul 7, tensiunea a fost 14,5.').start, null);
});

test('summary per staff member and month', () => {
  const recs = [
    { staff: 'A', data: '2026-12-01', durata: 45, km: 10 }, { staff: 'A', data: '2026-12-17', durata: 30, km: null },
    { staff: 'B', data: '2026-12-02', durata: 60, km: 18 }, { staff: 'B', data: '2026-11-30', durata: 20, km: 5 },
  ];
  assert.deepStrictEqual(E.summary(recs, '2026-12'), [{ staff: 'A', visits: 2, minutes: 75, km: 10 }, { staff: 'B', visits: 1, minutes: 60, km: 18 }]);
  assert.strictEqual(E.summary(recs).find((r) => r.staff === 'B').visits, 2);
});

test('warnings for values that do not fit each other, the calendar or what is saved', () => {
  const warn = (s, more) => E.check(fields(s), { today, limits: FORM.limits, staff: 'A', ...more }).map((w) => w.k);
  assert.deepStrictEqual(warn('Am fost la pacientul 14 ieri, de la 10 la 10 și 45, vizită de rutină.'), []);
  assert.deepStrictEqual(warn('Am fost la pacientul 14 azi, de la 10 la 10 și 45, a durat o oră.'), ['durata']); // said length against said times
  assert.deepStrictEqual(warn('Am fost la pacientul 14 azi, de la 10 la 9 și 45.'), ['durata']); // read as 10:00 to 21:45
  assert.deepStrictEqual(warn('Am fost la pacientul 14 pe 25 decembrie, de la 10 la 10 și 45.'), ['data']); // read as last year
  assert.deepStrictEqual(warn('Am fost la pacientul 14 azi, de la 4 la 5.'), ['data']); // 16:00, said at 15:00
  const visits = [{ staff: 'A', pacient: 14, data: '2026-12-16', start: '10:00' }];
  assert.deepStrictEqual(warn('Am fost la pacientul 14 ieri, de la 10 la 10 și 45.', { visits }), ['pacient']);
  assert.deepStrictEqual(warn('Am fost la pacientul 14 ieri, de la 10 la 10 și 45.', { visits, staff: 'B' }), []); // a colleague's own visit
  assert.deepStrictEqual(E.check({ data: '2026-12-17', start: '10:00', end: '10:00', durata: 0 }, { today, limits: FORM.limits }).map((w) => w.k), ['durata']);
  assert.match(E.check({ data: '2026-12-17', start: '10:00', end: '10:45', durata: '60' }, { today })[0].msg, /sunt 45 min, dar durata este 60 min/); // values typed in the form are text
});
