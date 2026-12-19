// Turns one Romanian sentence about a home visit into the administrative fields of the visit record.
// Rules only, no language model: the same words always give the same fields, and nothing outside the
// fields listed in parse() can be filled, so medical details in the sentence are never stored.
// No dependencies. Loaded as a plain script in the browser (global Extract) and with require() in Node.
(function (root) {
  const pad = (n) => String(n).padStart(2, '0');
  const hhmm = (min) => { const m = ((min % 1440) + 1440) % 1440; return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };
  const toMin = (s) => +s.slice(0, 2) * 60 + +s.slice(3);
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  // Lower case without diacritics, one character out for each character in, so positions match the original text.
  const flat = (s) => String(s).normalize('NFC').replace(/[\s\S]/g, (c) => {
    const b = c.normalize('NFD')[0].toLowerCase();
    return b.length === 1 && /[a-z0-9:., ]/.test(b) ? b : ' ';
  });

  const UNITS = { zero: 0, unu: 1, doi: 2, doua: 2, trei: 3, patru: 4, cinci: 5, sase: 6, sapte: 7, opt: 8, noua: 9 };
  const TEENS = { zece: 10, unsprezece: 11, unspe: 11, doisprezece: 12, douasprezece: 12, doispe: 12, douaspe: 12, treisprezece: 13, treispe: 13,
    paisprezece: 14, paispe: 14, cincisprezece: 15, cinsprezece: 15, cinspe: 15, saisprezece: 16, saispe: 16, saptesprezece: 17, saptespe: 17,
    optsprezece: 18, optspe: 18, nouasprezece: 19, nouaspe: 19 };
  const TENS = { douazeci: 20, treizeci: 30, patruzeci: 40, cincizeci: 50, saizeci: 60, saptezeci: 70, optzeci: 80, nouazeci: 90 };
  const alt = (o) => Object.keys(o).sort((a, b) => b.length - a.length).join('|');
  const REST = `(?:(${alt(TENS)})(?: si (${alt(UNITS)}|una|un))?|(${alt(TEENS)})|(${alt(UNITS)}))`;
  const NUM = new RegExp(`\\b(?:(o|un|${alt(UNITS)}) (?:suta|sute)(?: (?:si )?${REST})?|${REST})\\b`, 'g');
  const unit = (w) => (w === 'una' || w === 'un' || w === 'o' ? 1 : UNITS[w]);
  const rest = (tens, u, teen, single) => (tens ? TENS[tens] + (u ? unit(u) : 0) : teen ? TEENS[teen] : single ? UNITS[single] : 0);

  // Number words become digits: "douazeci si trei" -> "23". The input is already flat.
  // shortcut: words up to 999, speech recognition writes larger numbers as digits; extend if patient numbers are dictated as "o mie ...".
  function numbers(t) {
    return t.replace(/\b(ora|la) una\b/g, '$1 1')
      .replace(NUM, (m, h, t1, u1, n1, s1, t2, u2, n2, s2) => String(h ? unit(h) * 100 + rest(t1, u1, n1, s1) : rest(t2, u2, n2, s2)));
  }

  function lev(a, b) {
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] !== b[j - 1]));
      prev = cur;
    }
    return prev[b.length];
  }

  const UNIT = /^ ?(?:de )?(?:minut|min\b|km\b|kilometr|ore\b|ora\b|lei\b|ani\b|zile\b)/;
  // Reads a clock time at the start of s: "10", "10.45", "1440", "10 45", "9 si jumatate", "11 si un sfert", "5 fara 20".
  // noSi leaves "9 si 10" alone, for "intre 9 si 10".
  function clock(s, noSi) {
    const m = /^(\d{1,2})(?:[:.](\d{2})|(\d{2})|([.,]5))?(?!\d)/.exec(s); // recognition writes "noua si jumatate" as "9,5" at times
    if (!m) return null;
    const h = +m[1];
    let mi = m[4] ? 30 : +(m[2] || m[3] || 0), len = m[0].length, x = null;
    const r = s.slice(len), free = (k) => !UNIT.test(r.slice(k));
    if (m[2] == null && m[3] == null && m[4] == null) {
      if ((x = /^ si (?:jumatate|jumate)\b/.exec(r))) mi = 30;
      else if ((x = /^ si (?:un )?sfert\b/.exec(r))) mi = 15;
      else if ((x = /^ fara (?:un )?sfert\b/.exec(r))) mi = -15;
      else if ((x = /^ fara (\d{1,2})(?!\d)/.exec(r)) && free(x[0].length)) mi = -x[1];
      else if (!noSi && (x = /^ si (\d{1,2})(?!\d)/.exec(r)) && free(x[0].length)) mi = +x[1];
      else if ((x = /^ (\d{2})(?!\d)/.exec(r)) && free(x[0].length) && +x[1] < 60) mi = +x[1];
      else { x = /^ fix\b/.exec(r); mi = 0; }
      if (x) len += x[0].length;
    }
    if (UNIT.test(s.slice(len)) || h > 23 || Math.abs(mi) > 59) return null; // "20 de minute" is a length, not a time
    return { min: h * 60 + mi, h, len };
  }

  // An hour said as 1 to 6 means the afternoon, unless the sentence says morning or night.
  const DAY_START = 7;

  // A word of the sentence that starts with the stem. Stems of 7 letters or more allow one wrong letter ("conciliere").
  function find(t, stem) {
    if (stem.includes(' ') || stem.length < 7) return t.search(new RegExp('\\b' + stem));
    for (const x of t.matchAll(/[a-z]+/g)) if (x[0].length >= stem.length - 1 && lev(x[0].slice(0, stem.length), stem) <= 1) return x.index;
    return -1;
  }

  // A locality from the list, said after "in", "din" or "la". Close spellings count: "Sant Martin" is Sanmartin.
  // Returns { name, a, b }: the listed name and where it was said.
  function place(t, places) {
    const keys = places.map((p) => [p, flat(p).replace(/[^a-z]/g, '')]), cands = [];
    for (const m of t.matchAll(/\b(?:in|din|la|spre|langa) (?=((?:comuna |satul |localitatea |orasul |municipiul )?)((?:(?:[a-z]\.|[a-z]+) ?){1,3}))/g)) {
      const w = m[2].trim().split(' '), a = m.index + m[0].length + m[1].length;
      for (let n = Math.min(3, w.length); n >= 1; n--) cands.push({ c: w.slice(0, n).join('').replace(/[^a-z]/g, ''), a, b: a + w.slice(0, n).join(' ').length });
    }
    // recognition glues "in Nojorid" into "inojorid": try such a word without its first one or two letters
    for (const m of t.matchAll(/\bin[a-z]{4,}/g)) for (const n of [1, 2]) cands.push({ c: m[0].slice(n), a: m.index, b: m.index + m[0].length });
    const hit = (ok) => { for (const x of cands) for (const [name, k] of keys) if (ok(x.c, k)) return { name, a: x.a, b: x.b }; return null; };
    return hit((c, k) => c === k) || hit((c, k) => k.length >= 5 && Math.abs(c.length - k.length) <= 2 && lev(c, k) <= (k.length >= 9 ? 2 : 1));
  }

  const MONTHS = ['ianuarie', 'februarie', 'martie', 'aprilie', 'mai', 'iunie', 'iulie', 'august', 'septembrie', 'octombrie', 'noiembrie', 'decembrie'];
  // Sunday first, as Date.getDay() counts. "lune" is how recognition often writes "luni".
  const WEEK = ['duminica', 'luni|lunea|lune', 'marti|martea', 'miercuri|miercurea', 'joi|joia', 'vineri|vinerea', 'sambata'];
  const ROLE = '(?:(?:doamna|domnul|dna|dl)\\.? +)?(?:doctor[a-z]{0,4}|dr\\b\\.?|medic(?:ul|a)?|asistent[a-z]{0,3}|psiholog[a-z]{0,3}|preot[a-z]{0,2}|voluntar[a-z]{0,3}|infirmier[a-z]{0,2}|kinetoterapeut[a-z]{0,3})(?![a-z])(?: +(?:de +garda|social[a-z]{0,2}|sef[a-z]?)(?![a-z]))?';
  const WITH = new RegExp(`\\b(?:impreuna +cu|insotit[a-z]? +de|alaturi +de|cu) +(${ROLE})`);
  const DUR = [
    [/\b(\d+|o|un) (?:ora|ore|ceas|ceasuri)\b(?: si (?:(\d+)(?: de)? minut[a-z]*|(jumatate|jumate)\b|((?:un )?sfert)\b))?/, (m) => (/\d/.test(m[1]) ? +m[1] : 1) * 60 + (m[2] ? +m[2] : m[3] ? 30 : m[4] ? 15 : 0)],
    // speech recognition sometimes drops the "o" of "o ora si 10 minute"
    [/\bora si (?:(\d+)(?: de)? minut[a-z]*|(jumatate|jumate)\b|(?:un )?sfert\b)/, (m) => 60 + (m[1] ? +m[1] : m[2] ? 30 : 15)],
    [/\b(?:am stat|a durat|a tinut|timp de) ora\b(?! \d)/, () => 60],
    [/\b(\d+)(?: de)? (?:minute|minut|min)\b/, (m) => +m[1]],
    [/\b3 sferturi de ora\b/, () => 45],
    [/\b(?:o )?(?:jumatate|jumate) de ora\b/, () => 30],
    [/\b(?:un )?sfert de ora\b/, () => 15],
  ];

  // Fills the third of start, end and length from the other two. A value that was said or typed is never overwritten.
  function derive(F, src) {
    const has = (k) => F[k] != null && F[k] !== '', open = (k) => !has(k) || src[k] === 'calculat';
    const put = (k, v) => { F[k] = v; src[k] = 'calculat'; };
    if (has('start') && has('end') && open('durata')) put('durata', (toMin(F.end) - toMin(F.start) + 1440) % 1440);
    else if (has('start') && has('durata') && open('end')) put('end', hhmm(toMin(F.start) + +F.durata));
    else if (has('end') && has('durata') && open('start')) put('start', hhmm(toMin(F.end) - +F.durata));
  }

  // Values that fit the form but not each other, the calendar or what is already saved: the usual trace of a misheard
  // number. Returns [{ k: field, msg }]. Nothing here stops the save: the person reading the form decides.
  // o: { today: Date, limits: FORM.limits, visits: saved records, staff }
  function check(F, o) {
    const has = (k) => F[k] != null && F[k] !== '', out = [], warn = (k, msg) => out.push({ k, msg });
    const now = (o && o.today) || new Date(), lim = (o && o.limits) || {}, saved = (o && o.visits) || [];
    const between = has('start') && has('end') ? (toMin(F.end) - toMin(F.start) + 1440) % 1440 : null;
    if (between != null && has('durata') && between !== +F.durata) warn('durata', `Între ${F.start} și ${F.end} sunt ${between} min, dar durata este ${+F.durata} min. Corectați ora sau durata.`);
    else if (has('durata') && (+F.durata < 1 || +F.durata > lim.minutes)) warn('durata', `Durata este ${+F.durata} min. Verificați orele.`);
    if (has('data')) {
      const days = Math.round((new Date(iso(now) + 'T00:00') - new Date(F.data + 'T00:00')) / 864e5);
      if (`${F.data}T${has('start') ? F.start : '00:00'}` > `${iso(now)}T${hhmm(now.getHours() * 60 + now.getMinutes())}`) warn('data', 'Vizita este în viitor. Verificați ziua și ora.');
      else if (days > lim.daysBack) warn('data', `Ziua este ${F.data.split('-').reverse().join('.')}, cu mult în urmă. Verificați ziua.`);
    }
    if (has('pacient') && has('data') && has('start') && saved.some((r) => r.staff === o.staff && String(r.pacient) === String(F.pacient) && r.data === F.data && r.start === F.start))
      warn('pacient', 'O vizită la acest pacient, în aceeași zi și la aceeași oră, este deja salvată.');
    return out;
  }

  // opts: { cfg: the FORM object of config.js, today: Date }
  function parse(text, opts) {
    const cfg = (opts && opts.cfg) || {}, today = (opts && opts.today) || new Date();
    const orig = String(text || '').normalize('NFC'), f = flat(orig);
    let t = numbers(f.replace(/ +/g, ' ').trim()), m;
    const F = { pacient: null, nou: false, data: null, start: null, end: null, durata: null, tip: null, loc: null, km: null, insotitor: null }, src = {};
    const set = (k, v) => { if (F[k] == null && v != null) { F[k] = v; src[k] = 'spus'; } };
    const cut = (a, b) => { t = t.slice(0, a) + ' '.repeat(b - a) + t.slice(b); }; // a used span is blanked so no later rule reads it again
    const at = (i, noSi) => clock(t.slice(i), noSi);
    const ago = (n) => iso(new Date(today.getFullYear(), today.getMonth(), today.getDate() - n));

    // How long, distance, patient number. Each is blanked so its digits are not read as a time.
    for (const [re, fn] of DUR) while ((m = re.exec(t))) { set('durata', fn(m)); cut(m.index, m.index + m[0].length); }
    while ((m = /\b(\d+)(?:[.,]\d+)?(?: de)? (?:km\b|kilometr[a-z]*)/.exec(t))) { set('km', +m[1]); cut(m.index, m.index + m[0].length); }
    if ((m = /\b(?:(un|o) )?pacient[a-z]*(?: cu)?(?: numarul| numar| nr\.?)? (\d{1,5})(?![\d:])/.exec(t))) {
      if (m[1]) F.nou = true; else set('pacient', +m[2]); // "o pacienta noua" is a new patient, not patient 9
      cut(m.index, m.index + m[0].length);
    } else if (/\b(?:un|o) pacient[a-z]* nou/.test(t)) F.nou = true;
    // Locality, blanked too: recognition writes Sanmartin as "Sant Marti", and "marti" alone would read as Tuesday.
    const pl = place(t, cfg.places || []);
    if (pl) { set('loc', pl.name); cut(pl.a, pl.b); }

    // Day: "pe 15 decembrie", "alaltaieri", "ieri", a weekday (the most recent one), "azi".
    if ((m = new RegExp(`\\b(?:pe|in|din|data de) (\\d{1,2}) (${MONTHS.join('|')})\\b`).exec(t))) {
      const d = new Date(today.getFullYear(), MONTHS.indexOf(m[2]), +m[1]);
      if (d > today) d.setFullYear(d.getFullYear() - 1);
      set('data', iso(d)); cut(m.index, m.index + m[0].length);
    } else if (/\bal ?alta ?ieri\b/.test(t)) set('data', ago(2)); // also written "alalta ieri" and "al alta ieri"
    else if (/\b(?:ieri|ier|aseara)\b/.test(t)) set('data', ago(1));
    else if ((m = new RegExp(`(?<!\\d )\\b(?:${WEEK.map((w) => `(${w})`).join('|')})\\b`).exec(t))) set('data', ago((today.getDay() - (m.findIndex((g, i) => i > 0 && g) - 1) + 7) % 7));
    else if (/\b(?:azi|astazi)\b/.test(t)) set('data', ago(0));

    // Clock times. Leaving the office is not the start of the visit, so that time is dropped.
    const T = {};
    if ((m = /\bam plecat (?:din|de la) (?:sediu|birou|centru|cabinet)[a-z]* la (?:ora )?(?=\d)/.exec(t))) {
      const c = at(m.index + m[0].length); cut(m.index, m.index + m[0].length + (c ? c.len : 0));
    }
    if ((m = /\bde la (?:ora |orele )?(?=\d)/.exec(t))) { // "de la 10 la 10.45", "de la 4 si 10 pana la 5 fara 20"
      const i = m.index + m[0].length, a = at(i);
      if (a) {
        const s = /^ ?,? ?(?:pana la|pana|la) (?:ora )?(?=\d)/.exec(t.slice(i + a.len)), b = s && at(i + a.len + s[0].length);
        T.start = a; if (b) T.end = b;
        cut(m.index, i + a.len + (b ? s[0].length + b.len : 0));
      }
    }
    if (!T.start && (m = /\bintre (?:ora |orele )?(?=\d)/.exec(t))) { // "intre ora 9 si 9 si jumatate"
      const i = m.index + m[0].length;
      for (const noSi of [true, false]) {
        const a = at(i, noSi);
        if (!a) break;
        const s = /^ si (?:ora )?(?=\d)/.exec(t.slice(i + a.len)), b = s && at(i + a.len + s[0].length);
        if (b || !noSi) {
          // Half a range ("intre ora 9.30 am facut ...") is the start or the end, nobody can tell: both stay empty and the page asks.
          if (b || /^ si\b/.test(t.slice(i + a.len))) T.start = a;
          if (b) T.end = b;
          cut(m.index, i + a.len + (b ? s[0].length + b.len : 0)); break;
        }
      }
    }
    const verb = (re, k) => { // "am ajuns la 11 si un sfert", "am plecat la 12", "am terminat ... la 3 si 20"
      if (T[k] || !(m = re.exec(t))) return;
      const i = m.index + m[0].length, c = at(i);
      if (c) { T[k] = c; cut(i, i + c.len); }
    };
    verb(/\bam (?:ajuns|sosit|inceput|intrat)\b[^,.]*? la (?:ora )?(?=\d)/, 'start');
    verb(/\b(?:am (?:plecat|terminat|iesit|incheiat)|pana)\b[^,.]*? la (?:ora )?(?=\d)/, 'end');
    if (!T.start) for (const x of t.matchAll(/\b(?:la ora|la orele|ora|la) (?=\d)/g)) { // one time alone is the start
      const c = at(x.index + x[0].length);
      if (c) { T.start = c; break; }
    }
    const night = /\bnoapte/.test(t), morning = /\bdimineat/.test(t), late = /\bdupa (?:amiaz|mas)|\bseara\b|\bdiseara\b/.test(t);
    const shift = (c) => c.min + (night || morning ? 0 : late ? (c.h < 12 ? 720 : 0) : c.h >= 1 && c.h < DAY_START ? 720 : 0);
    let a = T.start ? shift(T.start) : null, b = T.end ? shift(T.end) : null;
    if (a != null && b != null && b <= a && b < 720) b += 720; // "de la 11 la 1"
    if (a != null) set('start', hhmm(a));
    if (b != null) set('end', hhmm(b));

    // Visit type: the kind named first in the sentence. Colleague who came along, in the original spelling.
    let best = null;
    for (const ty of cfg.types || []) for (const w of ty.words) { const i = find(t, w); if (i >= 0 && (!best || i < best.i)) best = { i, id: ty.id }; }
    if (best) set('tip', best.id);
    if ((m = WITH.exec(f))) {
      let end = m.index + m[0].length;
      const name = /^ +\p{Lu}[\p{L}-]+/u.exec(orig.slice(end));
      if (name) end += name[0].length;
      set('insotitor', orig.slice(end - (name ? name[0].length : 0) - m[1].length, end));
    }

    derive(F, src);
    // medical only decides whether the page shows its reminder. Nothing medical is stored either way.
    const medical = (cfg.medicalWords || []).some((w) => new RegExp('\\b' + w).test(t));
    return { fields: F, src, medical };
  }

  // A short reply to one question: "patruzeci de minute", "la zece si un sfert", "12", "rutina", "e nou".
  function answer(field, text, opts) {
    const said = String(text || '').trim(), digits = /^\d+$/.test(numbers(flat(said).replace(/[., ]+/g, ' ').trim()));
    const p = (s) => parse(s, opts).fields;
    if (field === 'pacient') { const r = p('pacientul ' + said); return r.pacient != null ? r.pacient : /\bnou/.test(flat(said)) ? 'nou' : null; }
    if (field === 'start' || field === 'end') return p('la ora ' + said.replace(/^\s*(?:pe la|la ora|la|ora)\s+/i, '')).start;
    if (field === 'durata') return p(digits ? said + ' minute' : said).durata;
    if (field === 'km') return p(digits ? said + ' km' : said).km;
    if (field === 'loc') return p('in ' + said.replace(/^\s*(?:in|din|la)\s+/i, '')).loc;
    return p(said)[field];
  }

  // Visits, minutes and kilometres per staff member for one month ("2026-12"). No month: everything.
  function summary(records, month) {
    const rows = new Map();
    for (const r of records) {
      if (month && !String(r.data).startsWith(month)) continue;
      const x = rows.get(r.staff) || { staff: r.staff, visits: 0, minutes: 0, km: 0 };
      x.visits += 1; x.minutes += +r.durata || 0; x.km += +r.km || 0;
      rows.set(r.staff, x);
    }
    return [...rows.values()].sort((p, q) => q.visits - p.visits || String(p.staff).localeCompare(String(q.staff)));
  }

  const api = { parse, answer, derive, check, summary, numbers, flat, clock };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Extract = api;
})(typeof self !== 'undefined' ? self : this);
