/* Clinic booking: server side. Run setup() once, then deploy as a web app. */
const TZ = 'Asia/Manila';
const PRICE = { onsite: 700, online: 800 };
const KIND = { onsite: 'Clinic visit', online: 'Online visit' };
const HOLD_MIN = 60;        // an unpaid time is held for 1 hour
const PART = { am: 'Morning', pm: 'Afternoon' };
const NO_REFUND = 'Strictly no refund. The reservation fee is not returned if you cancel or do not come.';
const MONTHS = 6;           // how far ahead patients can book
const COLS = ['ref','token','pid','name','email','kind','doc','day','h','price','st','created','held','event','meet','paid','gone','method','num','bday','sex','mobile','address','kin','kinNo','reason','allergy','meds','cond'];
const INFO = ['bday','sex','mobile','address','kin','kinNo','reason','allergy','meds','cond']; // private: never put in emails, the calendar or the log
const PAY = { gcash: 'GCash', bank: 'Bank transfer' };
const LOGS = ['t','who','what','cat','ref'];

/* ---------- Pages ---------- */
function doGet(e) {
  const p = (e && e.parameter) || {}, t = HtmlService.createTemplateFromFile('Index');
  const ref = /^A\d{1,9}$/.test(p.b || '') ? p.b : '', token = /^[0-9a-f-]{20,100}$/i.test(p.t || '') ? p.t : '';
  t.boot = JSON.stringify({ staff: p.page === 'staff', ref: ref && token ? ref : '', token: ref && token ? token : '' }).replace(/</g, '\\u003c'); // ref and token are checked above, so only plain ASCII reaches the page
  let title = 'Clinic booking'; try { title = readConfig_().name || title; } catch (err) { console.error('Run setup first', err); }
  return t.evaluate().setTitle(title)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT); // stops other sites from framing the page (clickjacking)
}

/* The only function the page calls. Anything not listed in API_ is refused. */
function api(name, arg) {
  try {
    if (!Object.prototype.hasOwnProperty.call(API_, name)) fail_('Unknown request.');
    return { ok: API_[name](arg || {}) };
  } catch (e) {
    if (e.user) return { error: e.message };
    console.error(e);
    return { error: 'Something went wrong. Please try again.' };
  }
}

const API_ = {
  /* ----- Patients ----- */
  site(a) {
    const c = readConfig_(), list = readBookings_(), mine = a.ref ? list.find(b => b.ref === a.ref && b.token && b.token === a.token) : null;
    return {
      name: c.name, address: c.address, gcash: c.gcash, viber: c.viber, qr: c.qr, bank: c.bank, bankName: c.bankName, bankNo: c.bankNo, bankQr: c.bankQr, sample: !!c.sample,
      ready: isReady_(c), price: PRICE, today: today_(), last: last_(), closed: c.closed,
      doctors: c.doctors.map(d => ({ id: d.id, name: d.name, about: d.about, days: d.days, parts: d.parts })),
      taken: takenKeys_(c, list), booking: mine ? view_(mine) : null
    };
  },
  book(a) {
    const name = cleanName_(a.name), email = cleanEmail_(a.email), info = cleanInfo_(a.info);
    if (!a.agree) fail_('Please tick the box to agree.');
    if (!a.noRefund) fail_('Please tick the box about the no refund policy.');
    if (!own_(PRICE, a.kind)) fail_('Please choose a visit type.');
    return withLock_(() => {
      limit_('book', 40, 3600, 'Many people are booking right now. Please try again later.');
      const c = readConfig_(), list = readBookings_();
      if (!isReady_(c)) fail_('Online booking is not open yet.');
      if (list.filter(b => b.email === email && b.st !== 'ok' && holds_(b)).length >= 3) fail_('You already have 3 bookings waiting for payment. Please finish those first.');
      checkSlot_(c, list, a.doc, a.day, a.h);
      const same = list.find(b => !b.gone && b.email === email && plain_(b.name) === plain_(name) && (!b.bday || b.bday === info.bday));
      const next = list.reduce((m, b) => Math.max(m, Number(b.ref.slice(1)) || 0), 1000) + 1;
      const b = Object.assign({}, info, { ref: 'A' + next, token: uuid_() + uuid_(), pid: same ? same.pid : uuid_(), name, email, kind: a.kind, doc: a.doc, day: a.day, h: a.h,
        price: PRICE[a.kind], st: 'unpaid', created: now_(), held: now_(), event: '', meet: '', paid: '', gone: '', method: '', num: '' });
      saveBooking_(b);
      addLog_('Patient', 'Chose ' + nice_(b.day) + ', ' + PART[b.h].toLowerCase(), 'minor', b.ref);
      return view_(b);
    });
  },
  sent(a) {
    return withLock_(() => {
      const list = readBookings_(), b = mine_(list, a);
      if (b.st === 'cancelled') fail_('This appointment was cancelled.');
      if (b.st !== 'unpaid') return view_(b);
      if (!payOpen_(readConfig_(), a.method)) fail_('Please choose GCash or bank transfer.');
      if (!holds_(b)) try { checkSlot_(readConfig_(), list, b.doc, b.day, b.h, b.ref); } catch (e) { fail_('Your place was released because the payment was not sent in time, and this session is now full. Please message the secretary on Viber.'); }
      b.st = 'check'; b.method = a.method; b.held = now_(); saveBooking_(b);
      addLog_('Patient', 'Paid by ' + PAY[b.method] + ', said the screenshot was sent on Viber', 'minor', b.ref);
      return view_(b);
    });
  },
  cancel(a) { return withLock_(() => { const b = mine_(readBookings_(), a); cancel_(b, 'Patient'); return view_(b); }); },
  move(a) {
    return withLock_(() => {
      const c = readConfig_(), list = readBookings_(), b = mine_(list, a);
      if (b.st !== 'ok' || b.day <= today_()) fail_('This appointment can no longer be changed here. Please message the clinic.');
      checkSlot_(c, list, b.doc, a.day, a.h, b.ref);
      const old = Object.assign({}, b);
      b.day = a.day; b.h = a.h; saveBooking_(b);
      addLog_('Patient', 'Changed the visit to ' + nice_(b.day) + ', ' + PART[b.h].toLowerCase(), 'book', b.ref);
      attempt_(() => calMove_(b, old, c), 'Calendar was not updated', b.ref);
      attempt_(() => mailBooking_(b, c, 'Your new schedule', 'Your appointment was changed. This is your new schedule.'), 'Email was not sent', b.ref);
      return view_(b);
    });
  },

  /* ----- Staff sign-in: a 6-digit code sent by email ----- */
  sendCode(a) {
    const email = String(a.email || '').trim().toLowerCase();
    if (email.length > 120 || !/^\S+@\S+\.\S+$/.test(email)) fail_('Please check the email address.');
    limit_('code-all', 60, 3600, 'Too many sign-in requests. Please try again later.');
    if (isStaff_(email)) {
      limit_('code:' + email, 5, 3600, 'Too many codes were sent. Please try again in 1 hour.');
      const code = String(parseInt(uuid_().replace(/-/g, '').slice(0, 11), 16) % 1000000).padStart(6, '0');
      cachePut_('code:' + email, JSON.stringify({ code, tries: 0 }), 600);
      mail_(email, 'Your sign-in code: ' + code, '<p>Your clinic sign-in code is <b style="font-size:24px">' + code + '</b>.</p><p>It works for 10 minutes. If you did not ask for it, ignore this email.</p>');
    }
    return true;
  },
  signIn(a) {
    const email = String(a.email || '').trim().toLowerCase(), key = 'code:' + email;
    if (email.length > 120) fail_('Please check the email address.');
    return withLock_(() => {
      /* Wrong codes are counted for the whole day, so asking for new codes does not give more guesses. */
      if (Number(cacheGet_('n:bad:' + email) || 0) >= 20) fail_('Too many wrong codes. Please try again tomorrow.');
      const x = JSON.parse(cacheGet_(key) || 'null');
      if (!x || x.tries >= 5) fail_('This code has expired. Please ask for a new one.');
      if (String(a.code || '').trim() !== x.code) {
        x.tries++; cachePut_(key, JSON.stringify(x), 600);
        cachePut_('n:bad:' + email, String(Number(cacheGet_('n:bad:' + email) || 0) + 1), 86400);
        addLog_(email, 'Wrong sign-in code', 'minor', '');
        fail_('That code is not correct. Please check it.');
      }
      cacheRemove_(key);
      const session = uuid_() + uuid_();
      cachePut_('sess:' + session, email, 21600);
      addLog_(email, 'Signed in', 'minor', '');
      return session;
    });
  },
  signOut(a) { if (/^[0-9a-f-]{60,80}$/.test(String(a.session || ''))) cacheRemove_('sess:' + a.session); return true; },

  /* ----- Staff ----- */
  staff(a) {
    const who = staff_(a);
    if (readBookings_().some(late_)) withLock_(closeDay_);
    return staffData_(who);
  },
  decide(a) {
    const who = staff_(a);
    return withLock_(() => {
      const c = readConfig_(), b = byRef_(a.ref), warn = [];
      if (b.st !== 'check') fail_('This payment was already checked.');
      if (b.day < today_()) fail_('This date has already passed. Please message the patient about the payment.');
      b.st = 'ok'; b.paid = 'yes'; saveBooking_(b);
      addLog_(who, 'Approved payment, ' + peso_(b.price) + ' by ' + PAY[b.method], 'pay', b.ref);
      if (!attempt_(() => { calAdd_(b, c); saveBooking_(b); }, 'Calendar was not updated', b.ref)) warn.push('It was not added to Google Calendar. Please add it by hand.');
      if (!attempt_(() => mailBooking_(b, c, 'Your appointment is confirmed', 'The clinic received your payment. Please keep this receipt.'), 'Email was not sent', b.ref)) warn.push('The email was not sent. Please message the patient.');
      if (b.kind === 'online' && !b.meet) warn.push('No video link was created. Please send one to the patient.');
      return { data: staffData_(who), warn: warn.join(' ') };
    });
  },
  staffCancel(a) {
    const who = staff_(a);
    return withLock_(() => { const ok = cancel_(byRef_(a.ref), who); return { data: staffData_(who), warn: ok ? '' : 'The email or calendar was not updated. Please check both.' }; });
  },
  mark(a) {
    const who = staff_(a);
    return withLock_(() => {
      const b = byRef_(a.ref);
      if (b.day < today_()) fail_('Past visits are final and cannot be changed.');
      const today = b.day === today_(), is = (...x) => x.includes(b.st); let what;
      if (a.act === 'arrive' && today && is('ok')) {
        b.st = 'arrived'; what = b.kind === 'onsite' ? '' : 'Joined the online visit';
        if (b.kind === 'onsite') { b.num = String(readBookings_().filter(x => x.day === b.day).reduce((m, x) => Math.max(m, Number(x.num) || 0), 0) + 1); what = 'Arrived at the clinic, patient ' + b.num; }
      } else if (a.act === 'done' && today && is('arrived')) { b.st = 'done'; what = 'Visited'; }
      else if (a.act === 'undo' && today && is('done')) { b.st = 'arrived'; what = 'Undid "visited"'; }
      else if (a.act === 'undo' && today && is('arrived')) { b.st = 'ok'; b.num = ''; what = 'Undid the arrival'; }
      else fail_('This visit was already updated. Please open the page again.');
      saveBooking_(b); addLog_(who, what, b.st === 'done' ? 'visit' : 'minor', b.ref);
      return { data: staffData_(who) };
    });
  },
  opened(a) {
    const who = staff_(a), mine = readBookings_().filter(x => x.pid === a.pid && !x.gone);
    if (!mine.length) fail_('This patient was not found.');
    addLog_(who, 'Opened patient record', 'minor', mine[0].ref); // always logged: every view of health details is on record
    return info_(mine);
  },
  editPatient(a) {
    const who = staff_(a), name = cleanName_(a.name), email = cleanEmail_(a.email), info = cleanInfo_(Object.assign({}, a.info, { reason: 'none' }));
    return withLock_(() => {
      const mine = readBookings_().filter(b => b.pid === a.pid && !b.gone);
      if (!mine.length) fail_('This patient was not found.');
      const latest = mine.reduce((m, b) => b.created >= m.created ? b : m);
      mine.forEach(b => {
        b.name = name; b.email = email; ['bday', 'sex', 'mobile', 'address', 'kin', 'kinNo'].forEach(k => { b[k] = info[k]; });
        if (b === latest) ['allergy', 'meds', 'cond'].forEach(k => { b[k] = info[k]; });
        saveBooking_(b);
      });
      addLog_(who, 'Edited patient details', 'rec', mine[0].ref);
      return { data: staffData_(who), info: info_(mine) };
    });
  },
  removePatient(a) {
    const who = staff_(a);
    return withLock_(() => {
      const c = readConfig_(), mine = readBookings_().filter(b => b.pid === a.pid && !b.gone);
      if (!mine.length) fail_('This patient was not found.');
      if (mine.some(b => b.day >= today_() && holds_(b))) fail_('This patient still has an upcoming visit.');
      let ok = true;
      mine.forEach(b => {
        const old = Object.assign({}, b);
        Object.assign(b, { name: 'Removed patient', email: '', token: '', meet: '', event: '', gone: 'yes' }); INFO.forEach(k => { b[k] = ''; }); saveBooking_(b);
        if (old.event) ok = attempt_(() => calRemove_(old, c), 'Calendar was not updated', b.ref) && ok;
      });
      addLog_(who, 'Removed patient details', 'rec', mine[0].ref);
      return { data: staffData_(who), warn: ok ? '' : 'Some calendar entries still show the name. Please delete them by hand.' };
    });
  },
  saveConfig(a) {
    const who = staff_(a);
    return withLock_(() => {
      const c = readConfig_(), before = JSON.stringify(c), owner = who === c.owner, n = a.cfg || {}, s = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
      /* Only the clinic account can change where patients send money or messages. */
      if (owner) {
        ['name', 'address', 'gcash', 'viber', 'bank', 'bankName', 'bankNo'].forEach(k => c[k] = s(n[k], 160));
        if (!c.name) fail_('Please type the clinic name.');
        c.viber = viberLink_(c.viber);
        const link = s(n.link, 300).split(/[?#]/)[0]; if (link && !/^https:\/\/script\.google\.com\/[\w\/.-]+\/exec$/.test(link)) fail_('The patient link must be the web app link that ends in /exec'); c.link = link;
        ['qr', 'bankQr'].forEach(k => {
          const q = String(n[k] || ''); if (q && (!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+\/=]+$/.test(q) || q.length > 48000)) fail_('Please use a smaller QR picture (PNG or JPEG).');
          if (q !== c[k]) c.sample = false; c[k] = q;
        });
      }
      c.closed = [...new Set((n.closed || []).filter(d => /^\d{4}-\d\d-\d\d$/.test(d)))].sort().slice(0, 200);
      const active = readBookings_().filter(b => b.day > today_() && holds_(b));
      const docs = (n.doctors || []).slice(0, 20).map(d => ({ id: /^[\w-]{1,40}$/.test(d.id || '') ? d.id : uuid_(), name: s(d.name, 80), about: s(d.about, 80), cal: s(d.cal, 200),
        days: [0,1,2,3,4,5,6].filter(x => (d.days || []).map(Number).includes(x)), parts: { am: part_((d.parts || {}).am, 0, 12), pm: part_((d.parts || {}).pm, 12, 23) } }));
      if (docs.some(d => !d.name)) fail_('Please type a name for every doctor.');
      if (active.some(b => !docs.some(d => d.id === b.doc))) fail_('A doctor with upcoming visits cannot be removed.');
      c.doctors = docs;
      if (owner) c.staff = [...new Set((n.staff || []).map(x => s(x, 120).toLowerCase()).filter(x => /^\S+@\S+\.\S+$/.test(x) && x !== c.owner))].slice(0, 20);
      const old = JSON.parse(before), changed = Object.keys(c).filter(k => JSON.stringify(c[k]) !== JSON.stringify(old[k]) && k !== 'sample');
      writeConfig_(c); cacheRemove_('busy');
      addLog_(who, 'Changed the settings' + (changed.length ? ': ' + changed.join(', ') : ''), 'rec', '');
      return { data: staffData_(who) };
    });
  }
};

/* ---------- Rules ---------- */
function fail_(m) { const e = new Error(m); e.user = true; throw e; }
function payOpen_(c, m) { return m === 'gcash' ? !!c.gcash : m === 'bank' ? !!(c.bank && c.bankNo) : false; }
function isReady_(c) { return !!(c.viber && c.doctors.length && (payOpen_(c, 'gcash') || payOpen_(c, 'bank'))); }
/* End of the day: anyone who never arrived becomes "not visited", and a payment nobody approved becomes "not received". */
function late_(b) { return b.day < today_() && ['ok', 'arrived', 'check'].includes(b.st); }
function closeDay_() { readBookings_().filter(late_).forEach(b => { const [st, what] = { ok: ['missed', 'Not visited'], arrived: ['done', 'Visited'], check: ['no', 'Payment not received'] }[b.st]; b.st = st; saveBooking_(b); addLog_('System', what + ', ' + nice_(b.day), st === 'no' ? 'pay' : 'visit', b.ref); }); }
/* Public functions can be called by any visitor through google.script.run, so this one checks
   that it was started by the daily trigger or by the owner in the script editor. */
function closeDay(e) { if (!fromTrigger_(e) && !ownerRun_()) return; withLock_(closeDay_); }
function ownerRun_() { const a = Session.getActiveUser().getEmail(); return !!a && a.toLowerCase() === Session.getEffectiveUser().getEmail().toLowerCase(); }
function fromTrigger_(e) { const id = e && typeof e === 'object' && e.triggerUid; return !!id && ScriptApp.getProjectTriggers().some(t => t.getUniqueId() === String(id)); }
function own_(o, k) { return typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k); }
function plain_(t) { return String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim(); }
function cleanName_(v) { const n = String(v || '').replace(/\s+/g, ' ').trim(); if (!/^\p{L}[\p{L}\p{M} .,'’-]{1,79}$/u.test(n)) fail_('Please type the full name using letters only.'); return n; }
function cleanEmail_(v) { const m = String(v || '').trim().toLowerCase(); if (m.length > 120 || !/^[a-z0-9][a-z0-9._%+-]*@[a-z0-9.-]+\.[a-z]{2,}$/.test(m)) fail_('Please check the email address. Example: maria@email.com'); return m; }
/* Accepts a Viber link, or a mobile number that it turns into a link. */
function viberLink_(v) {
  if (!v) return '';
  if (/^viber\.me\//i.test(v)) v = 'https://' + v;
  if (/^(https:\/\/([\w-]+\.)*viber\.(me|com)\/|viber:\/\/)[^\s"'<>]+$/i.test(v)) return v;
  const n = v.replace(/[\s().-]/g, '').replace(/^\+?63/, '0');
  if (/^09\d{9}$/.test(n)) return 'viber://chat?number=%2B63' + n.slice(1);
  fail_('Please check the Viber link. It should start with https://viber.me/ or viber://');
}
function mobile_(v, who) { const n = String(v || '').replace(/[\s().-]/g, '').replace(/^\+?63/, '0'); if (!/^09\d{9}$/.test(n)) fail_('Please check the ' + who + ' mobile number. Example: 0917 123 4567'); return n; }
function text_(v, max, msg) { const t = String(v || '').replace(/\s+/g, ' ').trim().replace(/^[=+\-@']+\s*/, '').slice(0, max); if (t.length < 2) fail_(msg); return t; }
function age_(bday) { const t = today_(); return Number(t.slice(0, 4)) - Number(bday.slice(0, 4)) - (t.slice(5) < bday.slice(5) ? 1 : 0); }
function cleanInfo_(x) {
  x = x || {}; const d = String(x.bday || ''), o = {};
  if (!/^\d{4}-\d\d-\d\d$/.test(d) || isNaN(new Date(d)) || new Date(d).toISOString().slice(0, 10) !== d || d > today_() || age_(d) > 120) fail_('Please check the birthday.');
  o.bday = d; if (!['Female', 'Male'].includes(x.sex)) fail_('Please choose female or male.'); o.sex = x.sex;
  o.mobile = mobile_(x.mobile, "patient's"); o.address = text_(x.address, 120, 'Please type the barangay and city.');
  const need = age_(d) < 18, kin = String(x.kin || '').trim(), no = String(x.kinNo || '').trim();
  if (need && !kin) fail_("Please type the parent or guardian's name.");
  o.kin = kin ? cleanName_(kin) : ''; o.kinNo = kin || no ? mobile_(no, need ? "parent or guardian's" : "contact person's") : ''; if (no && !kin) fail_("Please type the contact person's name.");
  o.reason = text_(x.reason, 300, 'Please type the reason for the visit.');
  o.allergy = text_(x.allergy, 200, 'Please answer the question about allergies.'); o.meds = text_(x.meds, 200, 'Please answer the question about medicines.'); o.cond = text_(x.cond, 200, 'Please answer the question about health conditions.');
  return o;
}
/* Sent only when staff open one patient's record. */
function info_(mine) { const b = mine.reduce((m, x) => x.created >= m.created ? x : m), o = { reasons: {} }; INFO.forEach(k => { if (k !== 'reason') o[k] = b[k]; }); if (b.bday) o.age = age_(b.bday); mine.forEach(x => { if (x.reason) o.reasons[x.ref] = x.reason; }); return o; }
function holds_(b) { const m = (now_() - b.held) / 60000; return ['ok', 'arrived', 'check'].includes(b.st) || (b.st === 'unpaid' && m < HOLD_MIN); }
function part_(p, lo, hi) {
  const n = (v, a, b) => Math.min(b, Math.max(a, Math.round(Number(v)) || 0)), from = n((p || {}).from, lo, hi - 1), to = n((p || {}).to, lo + 1, hi);
  if (to <= from) fail_('The end time must be later than the start time.');
  return { from, to, max: n((p || {}).max, 0, 200) };
}
function key_(doc, day, h) { return doc + '|' + day + '|' + h; }
/* Sessions that are full, or fully blocked in the doctor's Google Calendar. */
function takenKeys_(c, list) {
  const t = today_(), count = {}, out = new Set();
  list.forEach(b => { if (b.day > t && holds_(b)) { const k = key_(b.doc, b.day, b.h); count[k] = (count[k] || 0) + 1; } });
  c.doctors.forEach(d => Object.keys(count).forEach(k => { const [id, , h] = k.split('|'); if (id === d.id && count[k] >= d.parts[h].max) out.add(k); }));
  const busy = new Set(busy_(c));
  busy.forEach(k => { const [id, day, hr] = k.split('|'), d = c.doctors.find(x => x.id === id); if (d) ['am', 'pm'].forEach(h => { const p = d.parts[h]; let all = Number(hr) === p.from; for (let i = p.from; all && i < p.to; i++) all = busy.has(key_(id, day, i)); if (all) out.add(key_(id, day, h)); }); });
  return [...out];
}
function checkSlot_(c, list, doc, day, h, except) {
  const d = c.doctors.find(x => x.id === doc);
  const open = d && typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day) && day > today_() && day <= last_() && d.days.includes(new Date(day + 'T00:00:00Z').getUTCDay()) && own_(PART, h) && d.parts[h].max > 0 && !c.closed.includes(day);
  if (!open) fail_('That session is not open. Please choose another.');
  if (takenKeys_(c, list.filter(b => b.ref !== except)).includes(key_(doc, day, h))) fail_('That session is now full. Please choose another.');
}
function mine_(list, a) { const b = list.find(x => x.ref === a.ref && x.token && x.token === a.token); if (!b) fail_('We could not find this booking.'); return b; }
function byRef_(ref) { const b = readBookings_().find(x => x.ref === ref); if (!b) fail_('We could not find this booking.'); return b; }
function cancel_(b, who) {
  if (b.st === 'cancelled') return true;
  if (b.day <= today_()) fail_('This appointment can no longer be cancelled here.');
  const c = readConfig_(), was = b.st; let ok = true;
  b.st = 'cancelled'; saveBooking_(b);
  addLog_(who, 'Cancelled the visit', 'book', b.ref);
  if (b.event) ok = attempt_(() => { calRemove_(b, c); b.event = ''; b.meet = ''; saveBooking_(b); }, 'Calendar was not updated', b.ref);
  if (was === 'ok' || who !== 'Patient') ok = attempt_(() => mail_(b.email, 'Your appointment is cancelled', page_(c, 'Your appointment is cancelled', '<p>Booking ' + b.ref + ', ' + long_(b.day) + ', ' + PART[b.h] + '.</p><p>' + (!b.paid ? '' : who === 'Patient' ? NO_REFUND : 'The clinic cancelled this visit. Please message us on Viber about a new date or your payment.') + '</p>')), 'Email was not sent', b.ref) && ok;
  return ok;
}
function attempt_(fn, what, ref) { try { fn(); return true; } catch (e) { console.error(what, e); addLog_('System', what, 'rec', ref); return false; } }
function isStaff_(email) { const c = readConfig_(); return email === c.owner || c.staff.includes(email); }
function staff_(a) { if (!/^[0-9a-f-]{60,80}$/.test(String(a.session || ''))) fail_('Please sign in again.'); const k = 'sess:' + a.session, email = cacheGet_(k); if (!email || !isStaff_(email)) fail_('Please sign in again.'); if (!a.quiet) cachePut_(k, email, 21600); return email; }
function limit_(k, max, secs, msg) { const n = Number(cacheGet_('n:' + k) || 0); if (n >= max) fail_(msg); cachePut_('n:' + k, String(n + 1), secs); }
function view_(b) { return { ref: b.ref, token: b.token, name: b.name, email: b.email, kind: b.kind, doc: b.doc, day: b.day, h: b.h, price: b.price, st: b.st === 'unpaid' && !holds_(b) ? 'expired' : b.st, paid: b.paid, method: b.method, num: b.num, meet: ['ok', 'arrived'].includes(b.st) ? b.meet : '' }; }
function staffData_(who) {
  const c = readConfig_();
  return { me: who, owner: who === c.owner, cfg: c, today: today_(), last: last_(), log: readLog_(3000).filter(x => x.cat !== 'minor').slice(0, 300),
    list: readBookings_().map(b => ({ ref: b.ref, pid: b.pid, name: b.name, email: b.email, kind: b.kind, doc: b.doc, day: b.day, h: b.h, price: b.price, paid: b.paid, gone: b.gone, method: b.method, num: b.num,
      st: b.st === 'unpaid' && !holds_(b) ? 'expired' : b.st })) };
}

/* ---------- Words ---------- */
function esc_(s) { return String(s).replace(/[&<>"']/g, x => '&#' + x.charCodeAt(0) + ';'); }
function peso_(n) { return '₱' + String(n).replace(/\B(?=(\d{3})+$)/g, ','); }
function hour_(h) { return (h % 12 || 12) + ':00 ' + (h < 12 ? 'AM' : 'PM'); }
function long_(d) { return new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }); }
function nice_(d) { return new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }); }
function linkHtml_(b, c) { return c.link ? '<p><a href="' + esc_(c.link + '?b=' + b.ref + '&t=' + b.token) + '">Open my appointment</a></p>' : ''; }
function page_(c, title, body) { return '<div style="font:16px/1.5 Arial,sans-serif;color:#1f4246;max-width:520px"><h2 style="background:#e1c7a5;padding:18px 22px;margin:0">' + esc_(title) + '</h2><div style="padding:6px 22px">' + body + '<p style="color:#4f6b6d">' + esc_(c.name) + (c.address ? '<br>' + esc_(c.address) : '') + '</p></div></div>'; }
function mailBooking_(b, c, title, intro) {
  const d = c.doctors.find(x => x.id === b.doc) || { name: '' }, p = (d.parts || { am: { from: 9, to: 12 }, pm: { from: 13, to: 17 } })[b.h];
  const rows = [['Booking', b.ref], ['Patient', b.name], ['Date', long_(b.day)], ['Time', PART[b.h] + ', ' + hour_(p.from) + ' to ' + hour_(p.to)], ['Visit', KIND[b.kind]], ['Doctor', d.name], ['Price', peso_(b.price)], ['Paid with', PAY[b.method]]];
  const next = b.kind === 'online' ? (b.meet ? 'Open this video link at ' + hour_(p.from) + '. The doctor will let you in when it is your turn: <a href="' + esc_(b.meet) + '">' + esc_(b.meet) + '</a>' : 'The clinic will send your video link.') : 'Go to ' + esc_(c.address || 'the clinic') + ' and show this receipt and a valid ID to the secretary. You will get your number when you arrive. First come, first served.';
  mail_(b.email, title + ', ' + nice_(b.day) + ', ' + PART[b.h], page_(c, title, '<p>' + intro + '</p><table style="border-collapse:collapse">' + rows.map(r => '<tr><td style="padding:6px 18px 6px 0;color:#4f6b6d">' + r[0] + '</td><td style="padding:6px 0"><b>' + esc_(r[1]) + '</b></td></tr>').join('') + '</table><p>' + next + '</p><p><b>' + NO_REFUND + '</b>' + (b.day > today_() ? ' You can change your day before the visit.' : '') + '</p>' + linkHtml_(b, c)));
}

/* ---------- Google services ---------- */
function now_() { return Date.now(); }
function uuid_() { return Utilities.getUuid(); }
function today_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function last_() { const p = today_().split('-').map(Number); return new Date(Date.UTC(p[0], p[1] + MONTHS, 0)).toISOString().slice(0, 10); }
function withLock_(fn) { const l = LockService.getScriptLock(); if (!l.tryLock(20000)) fail_('The clinic page is busy. Please try again.'); try { return fn(); } finally { SpreadsheetApp.flush(); l.releaseLock(); } }
function cacheGet_(k) { return CacheService.getScriptCache().get(k); }
function cachePut_(k, v, s) { CacheService.getScriptCache().put(k, v, s); }
function cacheRemove_(k) { CacheService.getScriptCache().remove(k); }
function mail_(to, subject, html) { MailApp.sendEmail({ to, subject, htmlBody: html, body: html.replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)), name: readConfig_().name }); }
function sheet_(name) { return SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET')).getSheetByName(name); }
function rows_(sh, cols, from) { const n = sh.getLastRow(); return n < from ? [] : sh.getRange(from, 1, n - from + 1, cols.length).getDisplayValues().map((r, i) => cols.reduce((o, k, j) => (o[k] = r[j], o), { _row: from + i })); }
function newRow_(sh) { const n = sh.getLastRow() + 1; if (n > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 500); return n; }
function readBookings_() { return rows_(sheet_('Bookings'), COLS, 2).filter(b => b.ref).map(b => Object.assign(b, { price: Number(b.price), held: Number(b.held), created: Number(b.created) })); }
function saveBooking_(b) { const sh = sheet_('Bookings'); if (!b._row) b._row = newRow_(sh); sh.getRange(b._row, 1, 1, COLS.length).setNumberFormat('@').setValues([COLS.map(k => String(b[k] == null ? '' : b[k]))]); }
function addLog_(who, what, cat, ref) { const sh = sheet_('Log'); sh.getRange(newRow_(sh), 1, 1, LOGS.length).setNumberFormat('@').setValues([[String(now_()), who, what, cat, ref || '']]); }
/* Small steps are saved in the Log sheet as "minor" (sign-ins, opened records, taps) but not shown on the page. */
function readLog_(n) { const sh = sheet_('Log'); return rows_(sh, LOGS, Math.max(2, sh.getLastRow() - n + 1)).reverse().map(x => ({ t: Number(x.t), who: x.who, what: x.what, cat: x.cat, ref: x.ref })); }
function readConfig_() { const v = sheet_('Config').getRange(1, 1, 3, 1).getDisplayValues(); return Object.assign({ bank: '', bankName: '', bankNo: '' }, JSON.parse(v[0][0]), { qr: v[1][0], bankQr: v[2][0] }); }
function writeConfig_(c) { const o = Object.assign({}, c, { qr: '', bankQr: '' }); sheet_('Config').getRange(1, 1, 3, 1).setNumberFormat('@').setValues([[JSON.stringify(o)], [c.qr || ''], [c.bankQr || '']]); }
function calId_(b, c) { const d = c.doctors.find(x => x.id === b.doc); return (d && d.cal) || 'primary'; }
function time_(day, h) { return new Date(Date.UTC(...day.split('-').map((x, i) => Number(x) - (i === 1 ? 1 : 0)), h - 8)).toISOString(); }
function span_(b, c) { const d = c.doctors.find(x => x.id === b.doc), p = d ? d.parts[b.h] : { from: 9, to: 12 }; return { start: { dateTime: time_(b.day, p.from), timeZone: TZ }, end: { dateTime: time_(b.day, p.to), timeZone: TZ } }; }
/* Online visits get their own event and video link. Clinic visits share one event per session, with the list of patients. */
function calAdd_(b, c) {
  if (b.kind !== 'online') { b.event = calList_(b, c); return; }
  const id = calId_(b, c), ev = Object.assign({ summary: 'Online visit: ' + b.name, description: 'Booking ' + b.ref, extendedProperties: { private: { clinicRef: b.ref } },
    conferenceData: { createRequest: { requestId: uuid_(), conferenceSolutionKey: { type: 'hangoutsMeet' } } } }, span_(b, c));
  let r = Calendar.Events.insert(ev, id, { conferenceDataVersion: 1, sendUpdates: 'none' });
  b.event = r.id;
  if (!r.hangoutLink) { Utilities.sleep(2000); r = Calendar.Events.get(id, b.event); }
  b.meet = r.hangoutLink || '';
}
function calMove_(b, old, c) {
  if (b.kind === 'online') { if (b.event) Calendar.Events.patch(span_(b, c), calId_(b, c), b.event); else { calAdd_(b, c); saveBooking_(b); } return; }
  b.event = ''; saveBooking_(b);
  calList_(old, c); b.event = calList_(b, c); saveBooking_(b);
}
function calRemove_(b, c) { if (b.kind === 'online') { if (b.event) Calendar.Events.remove(calId_(b, c), b.event); } else calList_(b, c); }
function calList_(b, c) {
  const all = readBookings_().filter(x => x.kind === 'onsite' && !x.gone && x.doc === b.doc && x.day === b.day && x.h === b.h && ['ok', 'arrived', 'done', 'missed'].includes(x.st)), id = calId_(b, c);
  let ev = b.event || (all.find(x => x.event) || {}).event || '';
  if (!all.length) { if (ev) Calendar.Events.remove(id, ev); return ''; }
  const body = Object.assign({ summary: PART[b.h] + ': ' + all.length + ' clinic patient' + (all.length > 1 ? 's' : ''), description: all.map(x => x.name + ' (' + x.ref + ')').join('\n'), extendedProperties: { private: { clinicRef: 'list' } } }, span_(b, c));
  if (ev) try { Calendar.Events.patch(body, id, ev); return ev; } catch (e) { console.error('List event was missing, making a new one', e); }
  ev = Calendar.Events.insert(body, id, { sendUpdates: 'none' }).id;
  all.forEach(x => { if (x.event !== ev) { x.event = ev; saveBooking_(x); } });
  return ev;
}
/* Hours the doctor blocked in Google Calendar. Kept for 5 minutes. */
function busy_(c) {
  const old = cacheGet_('busy'); if (old) return JSON.parse(old);
  const out = [], from = time_(today_(), 0), to = time_(last_(), 24);
  c.doctors.forEach(d => { try {
    let page; do {
      const r = Calendar.Events.list(d.cal || 'primary', { timeMin: from, timeMax: to, singleEvents: true, maxResults: 2500, pageToken: page });
      (r.items || []).forEach(e => {
        if (e.transparency === 'transparent' || e.status === 'cancelled' || (e.extendedProperties && e.extendedProperties.private && e.extendedProperties.private.clinicRef)) return;
        const a = e.start.dateTime ? new Date(e.start.dateTime).getTime() : new Date(time_(e.start.date, 0)).getTime(), z = e.end.dateTime ? new Date(e.end.dateTime).getTime() : new Date(time_(e.end.date, 0)).getTime();
        for (let t = Math.floor(a / 36e5) * 36e5; t < z; t += 36e5) { const s = new Date(t + 8 * 36e5).toISOString(); out.push(key_(d.id, s.slice(0, 10), Number(s.slice(11, 13)))); }
      });
      page = r.nextPageToken;
    } while (page);
  } catch (e) { console.error('Calendar could not be read for ' + d.name, e); } });
  const v = JSON.stringify(out); if (v.length < 90000) cachePut_('busy', v, 300);
  return out;
}

/* ---------- Run this once ---------- */
function setup() {
  if (!ownerRun_()) throw new Error('Run setup from the script editor, signed in as the clinic account.');
  const ss = SpreadsheetApp.getActiveSpreadsheet(), props = PropertiesService.getScriptProperties();
  props.setProperty('SHEET', ss.getId());
  ss.setSpreadsheetTimeZone(TZ);
  [['Bookings', COLS], ['Log', LOGS], ['Config', null]].forEach(([n, cols]) => {
    const sh = ss.getSheetByName(n) || ss.insertSheet(n);
    if (cols) { sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold'); sh.setFrozenRows(1); }
  });
  if (!sheet_('Config').getRange(1, 1).getDisplayValue()) writeConfig_(blankConfig_(Session.getEffectiveUser().getEmail().toLowerCase()));
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'closeDay')) ScriptApp.newTrigger('closeDay').timeBased().everyDays(1).atHour(0).inTimezone(TZ).create();
  const me = Session.getEffectiveUser().getEmail().toLowerCase(), others = ss.getEditors().concat(ss.getViewers()).map(u => u.getEmail().toLowerCase()).filter(x => x && x !== me);
  if (others.length) console.warn('WARNING: this sheet is shared with ' + others.join(', ') + '. Anyone who can open it can read every patient record. Remove them in Share.');
  console.warn('Also check Share > General access is "Restricted", not "Anyone with the link".');
  console.log('Ready. Now choose Deploy, New deployment, Web app.');
}
function blankConfig_(owner) {
  const y = Number(today_().slice(0, 4)), off = [];
  [y, y + 1].forEach(n => ['01-01', '05-01', '06-12', '11-01', '11-30', '12-25', '12-30', '12-31'].forEach(d => off.push(n + '-' + d)));
  return { name: 'My Clinic', address: '', gcash: '', viber: '', link: '', qr: '', bank: '', bankName: '', bankNo: '', bankQr: '', closed: off, staff: [], owner,
    doctors: [{ id: uuid_(), name: 'Doctor', about: 'General checkup', cal: '', days: [1, 2, 3, 4, 5, 6], parts: { am: { from: 9, to: 12, max: 10 }, pm: { from: 13, to: 17, max: 10 } } }] };
}
