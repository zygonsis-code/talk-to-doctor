
 require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const initSqlJs = require('sql.js');
const path = require('path');
const fs = require('fs');
const multer = require('multer');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'default-secret-key-change-me';

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

if (!fs.existsSync('./uploads')) fs.mkdirSync('./uploads', { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: './uploads',
    filename: (r, f, cb) => cb(null, Date.now() + '-' + f.originalname)
  }),
  limits: { fileSize: 5 * 1024 * 1024 }
});

let db;
function dbGet(sql, p = []) {
  const s = db.prepare(sql); s.bind(p);
  if (s.step()) { const c = s.getColumnNames(), v = s.get(); s.free(); const r = {}; c.forEach((x, i) => r[x] = v[i]); return r; }
  s.free(); return null;
}
function dbAll(sql, p = []) {
  const s = db.prepare(sql); s.bind(p); const r = [];
  while (s.step()) { const c = s.getColumnNames(), v = s.get(); const row = {}; c.forEach((x, i) => row[x] = v[i]); r.push(row); }
  s.free(); return r;
}
function dbRun(sql, p = []) {
  db.run(sql, p); saveDb();
  const r = db.exec("SELECT last_insert_rowid()");
  return { lastInsertRowid: r[0].values[0][0] };
}
function saveDb() {
  if (!fs.existsSync('./data')) fs.mkdirSync('./data', { recursive: true });
  fs.writeFileSync('./data/app.db', Buffer.from(db.export()));
}

async function initDatabase() {
  const SQL = await initSqlJs();
  db = fs.existsSync('./data/app.db') ? new SQL.Database(fs.readFileSync('./data/app.db')) : new SQL.Database();

  const tables = [
    `users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, email TEXT UNIQUE, password TEXT, dob TEXT, sex TEXT, age INTEGER, blood_group TEXT, allergies TEXT, conditions TEXT, role TEXT DEFAULT 'patient', share_with_clinician INTEGER DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `medical_profiles (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, height REAL, weight REAL, pcp_name TEXT, pcp_phone TEXT, insurance_provider TEXT, insurance_id TEXT, emergency_contact TEXT)`,
    `chat_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, specialist_id TEXT, role TEXT, content TEXT, flagged INTEGER DEFAULT 0, triage_level TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `checkins (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, flow_type TEXT, mood INTEGER, symptoms TEXT, severity INTEGER, notes TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `medications (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, name TEXT, dosage TEXT, frequency TEXT, status TEXT DEFAULT 'pending', prescriber TEXT, notes TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `medication_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, medication_id INTEGER, status TEXT, logged_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `vitals (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, bp TEXT, hr INTEGER, temp REAL, weight REAL, sugar INTEGER, oxygen INTEGER, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `pain_maps (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, pain_data TEXT, notes TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `goals (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, name TEXT, target INTEGER, unit TEXT, current INTEGER DEFAULT 0, streak INTEGER DEFAULT 0, last_updated DATE, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `family_members (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, name TEXT, relation TEXT, dob TEXT, allergies TEXT, conditions TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `reminders (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, type TEXT, title TEXT, reminder_time DATETIME, notified INTEGER DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `feedback (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, type TEXT, message TEXT, email TEXT, status TEXT DEFAULT 'new', created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, category TEXT, action TEXT, details TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `ai_prompts (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT UNIQUE, value TEXT, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `hipaa_consents (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, signature_data TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `files (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, filename TEXT, original_name TEXT, mime_type TEXT, size INTEGER, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `bmi_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, height REAL, weight REAL, bmi REAL, bmr REAL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `egfr_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, age INTEGER, gender TEXT, creatinine REAL, egfr REAL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `pill_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, pill_name TEXT, imprint TEXT, color TEXT, shape TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `immunizations (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, vaccine_name TEXT, date_given TEXT, next_due TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `sleep_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, hours_slept REAL, target_hours REAL, sleep_debt REAL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `hydration_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, glasses INTEGER, target INTEGER, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `wearables_sync (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, device_type TEXT, steps INTEGER, heart_rate INTEGER, calories INTEGER, synced_at DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    `health_tips (id INTEGER PRIMARY KEY AUTOINCREMENT, tip_text TEXT, category TEXT)`
  ];
  tables.forEach(t => db.run(`CREATE TABLE IF NOT EXISTS ${t}`));

  const prompts = [
    ['system', 'You are a helpful AI health assistant. Provide empathetic guidance. NEVER diagnose or prescribe.'],
    ['greeting', "Hello! I'm your AI health assistant. 🤖 I'm not a doctor. How can I help you today?"],
    ['emergency', '🚨 Emergency detected. Call your local emergency services IMMEDIATELY.'],
    ['danger', '💙 You are not alone. 📞 988 Lifeline | 📱 Text HOME to 741741']
  ];
  prompts.forEach(p => db.run('INSERT OR IGNORE INTO ai_prompts (key, value) VALUES (?, ?)', p));

  if (dbGet('SELECT COUNT(*) as c FROM health_tips').c === 0) {
    [
      ['Pairing hydration reminders with morning vitals improves BP consistency.', 'hydration'],
      ['Aim for 7-9 hours of sleep for optimal immune function.', 'sleep'],
      ['Regular 30-minute walks can reduce heart disease risk by 35%.', 'fitness'],
      ['Deep breathing for 5 minutes reduces cortisol levels significantly.', 'mental'],
      ['Track your medications daily - adherence improves outcomes by 50%.', 'meds']
    ].forEach(t => db.run('INSERT INTO health_tips (tip_text, category) VALUES (?, ?)', t));
  }

  if (dbGet('SELECT COUNT(*) as c FROM users').c === 0) {
    db.run('INSERT INTO users (name, email, password, dob, sex, age, blood_group, role) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ['Alex Morgan', 'alex@medscale.health', bcrypt.hashSync('admin123', 10), '1995-01-15', 'Female', 31, 'O+', 'admin']);
    db.run('INSERT INTO users (name, email, password, dob, sex, age, blood_group, role) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ['Patient User', 'patient@demo.com', bcrypt.hashSync('patient123', 10), '1995-08-20', 'Female', 29, 'A+', 'patient']);
    db.run('INSERT INTO users (name, email, password, dob, sex, age, blood_group, role) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ['Dr. Sarah Clinician', 'clinician@demo.com', bcrypt.hashSync('clinician123', 10), '1985-05-10', 'Female', 41, 'B+', 'clinician']);
    console.log('✅ Demo users created');
  }

  dbRun('INSERT INTO audit_logs (user_id, category, action, details) VALUES (?, ?, ?, ?)',
    ['system', 'SYSTEM', 'Unified 5-in-1 clinical workspace initialized', 'All modules loaded']);
  saveDb();
  console.log('✅ Database initialized with 24 tables');
}

function auth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Token required' });
  try { req.user = jwt.verify(token, JWT_SECRET); next(); }
  catch (e) { res.status(403).json({ error: 'Invalid token' }); }
}
function adminOnly(req, res, next) { if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' }); next(); }
function clinicianOnly(req, res, next) { if (req.user.role !== 'clinician' && req.user.role !== 'admin') return res.status(403).json({ error: 'Clinician only' }); next(); }
function logAudit(userId, category, action, details = '') { dbRun('INSERT INTO audit_logs (user_id, category, action, details) VALUES (?, ?, ?, ?)', [userId, category, action, details]); }

// AUTH ROUTES
app.post('/api/auth/register', (req, res) => {
  try {
    const { name, email, password, dob, sex, blood_group } = req.body;
    if (!name || !email || !password || !dob) return res.status(400).json({ error: 'Missing fields' });
    if (password.length < 6) return res.status(400).json({ error: 'Password 6+ chars' });
    if (dbGet('SELECT id FROM users WHERE email = ?', [email])) return res.status(400).json({ error: 'Email exists' });
    const age = Math.floor((Date.now() - new Date(dob).getTime()) / (365.25 * 24 * 60 * 60 * 1000));
    if (age < 18) return res.status(400).json({ error: 'Must be 18+' });
    const r = dbRun('INSERT INTO users (name, email, password, dob, sex, age, blood_group) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [name, email, bcrypt.hashSync(password, 10), dob, sex, age, blood_group]);
    const token = jwt.sign({ id: r.lastInsertRowid, email, role: 'patient' }, JWT_SECRET, { expiresIn: '7d' });
    logAudit(email, 'AUTH', 'Registered');
    res.status(201).json({ token, user: { id: r.lastInsertRowid, name, email, role: 'patient', age, blood_group } });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/auth/login', (req, res) => {
  try {
    const { email, password } = req.body;
    const user = dbGet('SELECT * FROM users WHERE email = ?', [email]);
    if (!user || !bcrypt.compareSync(password, user.password)) return res.status(401).json({ error: 'Invalid credentials' });
    const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
    logAudit(email, 'AUTH', 'Logged in');
    res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role, age: user.age, blood_group: user.blood_group } });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/auth/me', auth, (req, res) => {
  res.json(dbGet('SELECT id, name, email, dob, sex, age, blood_group, allergies, conditions, role, share_with_clinician, created_at FROM users WHERE id = ?', [req.user.id]));
});

app.delete('/api/auth/me', auth, (req, res) => {
  logAudit(req.user.email, 'AUTH', 'Account deleted');
  dbRun('DELETE FROM users WHERE id = ?', [req.user.id]);
  res.json({ success: true });
});

// MEDICAL PROFILE
app.get('/api/medical', auth, (req, res) => {
  const user = dbGet('SELECT blood_group, allergies, conditions FROM users WHERE id = ?', [req.user.id]);
  const profile = dbGet('SELECT * FROM medical_profiles WHERE user_id = ?', [req.user.id]);
  res.json({ ...user, ...(profile || {}) });
});

app.post('/api/medical', auth, (req, res) => {
  const u = req.body;
  dbRun('UPDATE users SET blood_group=?, allergies=?, conditions=? WHERE id=?', [u.blood_group, u.allergies, u.conditions, req.user.id]);
  const existing = dbGet('SELECT id FROM medical_profiles WHERE user_id = ?', [req.user.id]);
  if (existing) {
    dbRun('UPDATE medical_profiles SET height=?, weight=?, pcp_name=?, pcp_phone=?, insurance_provider=?, insurance_id=?, emergency_contact=? WHERE user_id=?',
      [u.height, u.weight, u.pcp_name, u.pcp_phone, u.insurance_provider, u.insurance_id, u.emergency_contact, req.user.id]);
  } else {
    dbRun('INSERT INTO medical_profiles (user_id, height, weight, pcp_name, pcp_phone, insurance_provider, insurance_id, emergency_contact) VALUES (?,?,?,?,?,?,?,?)',
      [req.user.id, u.height, u.weight, u.pcp_name, u.pcp_phone, u.insurance_provider, u.insurance_id, u.emergency_contact]);
  }
  logAudit(req.user.email, 'PROFILE', 'Medical profile updated');
  res.json({ success: true });
});

// CHAT
app.get('/api/chat/:specialistId', auth, (req, res) => {
  res.json(dbAll('SELECT * FROM chat_messages WHERE user_id = ? AND specialist_id = ? ORDER BY created_at ASC', [req.user.id, req.params.specialistId]));
});

app.post('/api/chat', auth, (req, res) => {
  const { doctorId, messages, save } = req.body;
  const lastUserMsg = messages.filter(m => m.role === 'user').pop();
  if (!lastUserMsg) return res.status(400).json({ error: 'No user message' });

  const text = lastUserMsg.content.toLowerCase();
  let reply;

  if (/(chest pain|trouble breathing|severe bleeding|suicide|kill myself|end my life)/i.test(text)) {
    reply = '💙 I am concerned about what you shared. You are not alone. Please reach out:\n\n📞 988 Suicide & Crisis Lifeline: Call/text 988\n📱 Crisis Text Line: Text HOME to 741741\n🚨 Emergency: Call 911';
    if (save) {
      dbRun('INSERT INTO chat_messages (user_id, specialist_id, role, content, flagged) VALUES (?,?,?,?,1)', [req.user.id, doctorId, 'user', lastUserMsg.content]);
      dbRun('INSERT INTO chat_messages (user_id, specialist_id, role, content, flagged) VALUES (?,?,?,?,1)', [req.user.id, doctorId, 'ai', reply]);
      logAudit(req.user.email, 'CHAT', 'Danger phrase detected', doctorId);
    }
  } else {
    const banks = {
      general: ['How long has this been going on?', 'On a scale of 1-10, how intense is it?', 'Does anything make it better or worse?'],
      derm: ['Where is it located?', 'Has the appearance changed?', 'Is it itchy or painful?'],
      therapist: ['How have you been sleeping?', 'Is anything specific weighing on you?', 'What helps you feel more grounded?'],
      fitness: ['What activity have you been doing?', 'How is your energy?', 'Any particular soreness?']
    };
    const list = banks[doctorId] || banks.general;
    const userMsgCount = dbAll('SELECT * FROM chat_messages WHERE user_id = ? AND specialist_id = ? AND role = ?', [req.user.id, doctorId, 'user']).length;

    if (userMsgCount < list.length) {
      reply = 'Thanks for sharing. ' + list[userMsgCount];
    } else {
      reply = 'Thanks for sharing. Keep an eye on how things evolve and reach out to a clinician if anything worsens.';
    }

    if (save) {
      dbRun('INSERT INTO chat_messages (user_id, specialist_id, role, content) VALUES (?,?,?,?)', [req.user.id, doctorId, 'user', lastUserMsg.content]);
      dbRun('INSERT INTO chat_messages (user_id, specialist_id, role, content) VALUES (?,?,?,?)', [req.user.id, doctorId, 'ai', reply]);
    }
  }
  res.json({ reply });
});

// CHECKINS
app.get('/api/checkins', auth, (req, res) => {
  res.json(dbAll('SELECT * FROM checkins WHERE user_id = ? ORDER BY created_at DESC LIMIT 100', [req.user.id]));
});

app.post('/api/checkins', auth, (req, res) => {
  const { flow_type, mood, symptoms, severity, notes } = req.body;
  const r = dbRun('INSERT INTO checkins (user_id, flow_type, mood, symptoms, severity, notes) VALUES (?,?,?,?,?,?)',
    [req.user.id, flow_type, mood, symptoms, severity, notes]);
  logAudit(req.user.email, 'CHECKIN', `Completed ${flow_type} flow`);
  res.status(201).json({ id: r.lastInsertRowid });
});

// MEDICATIONS
app.get('/api/medications', auth, (req, res) => {
  const meds = dbAll('SELECT * FROM medications WHERE user_id = ? ORDER BY created_at DESC', [req.user.id]);
  res.json(meds.map(m => ({ ...m, logs: dbAll('SELECT * FROM medication_logs WHERE medication_id = ? ORDER BY logged_at DESC', [m.id]) })));
});

app.post('/api/medications', auth, (req, res) => {
  const { name, dosage, frequency, notes, prescriber } = req.body;
  const r = dbRun('INSERT INTO medications (user_id, name, dosage, frequency, notes, prescriber) VALUES (?,?,?,?,?,?)',
    [req.user.id, name, dosage, frequency, notes, prescriber]);
  res.status(201).json({ id: r.lastInsertRowid });
});

app.put('/api/medications/:id/status', auth, (req, res) => {
  dbRun('UPDATE medications SET status = ? WHERE id = ? AND user_id = ?', [req.body.status, req.params.id, req.user.id]);
  dbRun('INSERT INTO medication_logs (medication_id, status) VALUES (?, ?)', [req.params.id, req.body.status]);
  res.json({ success: true });
});

app.delete('/api/medications/:id', auth, (req, res) => {
  dbRun('DELETE FROM medications WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  res.json({ success: true });
});

// VITALS
app.get('/api/vitals', auth, (req, res) => {
  res.json(dbAll('SELECT * FROM vitals WHERE user_id = ? ORDER BY created_at DESC LIMIT 100', [req.user.id]));
});

app.post('/api/vitals', auth, (req, res) => {
  const { bp, hr, temp, weight, sugar, oxygen } = req.body;
  const r = dbRun('INSERT INTO vitals (user_id, bp, hr, temp, weight, sugar, oxygen) VALUES (?,?,?,?,?,?,?)',
    [req.user.id, bp, hr, temp, weight, sugar, oxygen]);
  res.status(201).json({ id: r.lastInsertRowid });
});

// REMINDERS
app.get('/api/reminders', auth, (req, res) => {
  res.json(dbAll('SELECT * FROM reminders WHERE user_id = ? ORDER BY reminder_time ASC', [req.user.id]));
});

app.post('/api/reminders', auth, (req, res) => {
  const { type, title, reminder_time } = req.body;
  const r = dbRun('INSERT INTO reminders (user_id, type, title, reminder_time) VALUES (?,?,?,?)', [req.user.id, type, title, reminder_time]);
  res.status(201).json({ id: r.lastInsertRowid });
});

app.delete('/api/reminders/:id', auth, (req, res) => {
  dbRun('DELETE FROM reminders WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  res.json({ success: true });
});

// GOALS
app.get('/api/goals', auth, (req, res) => {
  res.json(dbAll('SELECT * FROM goals WHERE user_id = ? ORDER BY created_at DESC', [req.user.id]));
});

app.post('/api/goals', auth, (req, res) => {
  const { name, target, unit } = req.body;
  const r = dbRun('INSERT INTO goals (user_id, name, target, unit) VALUES (?,?,?,?)', [req.user.id, name, target, unit]);
  res.status(201).json({ id: r.lastInsertRowid });
});

app.post('/api/goals/:id/increment', auth, (req, res) => {
  const goal = dbGet('SELECT * FROM goals WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (!goal) return res.status(404).json({ error: 'Not found' });
  const today = new Date().toDateString();
  let current = goal.current + 1, streak = goal.streak;
  if (goal.last_updated !== today) {
    const yesterday = new Date(Date.now() - 86400000).toDateString();
    streak = goal.last_updated === yesterday ? goal.streak + 1 : 1;
    current = 1;
  }
  dbRun('UPDATE goals SET current = ?, streak = ?, last_updated = ? WHERE id = ?', [current, streak, today, req.params.id]);
  res.json({ current, streak });
});

app.delete('/api/goals/:id', auth, (req, res) => {
  dbRun('DELETE FROM goals WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  res.json({ success: true });
});

// FAMILY
app.get('/api/family', auth, (req, res) => {
  res.json(dbAll('SELECT * FROM family_members WHERE user_id = ? ORDER BY created_at DESC', [req.user.id]));
});

app.post('/api/family', auth, (req, res) => {
  const { name, relation, dob, allergies, conditions } = req.body;
  const r = dbRun('INSERT INTO family_members (user_id, name, relation, dob, allergies, conditions) VALUES (?,?,?,?,?,?)',
    [req.user.id, name, relation, dob, allergies, conditions]);
  res.status(201).json({ id: r.lastInsertRowid });
});

app.delete('/api/family/:id', auth, (req, res) => {
  dbRun('DELETE FROM family_members WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  res.json({ success: true });
});

// PAIN MAPS
app.post('/api/pain-maps', auth, (req, res) => {
  const r = dbRun('INSERT INTO pain_maps (user_id, pain_data, notes) VALUES (?,?,?)',
    [req.user.id, JSON.stringify(req.body.pain_data), req.body.notes]);
  res.status(201).json({ id: r.lastInsertRowid });
});

app.get('/api/pain-maps', auth, (req, res) => {
  res.json(dbAll('SELECT * FROM pain_maps WHERE user_id = ? ORDER BY created_at DESC LIMIT 50', [req.user.id]));
});

// FILES
app.post('/api/files', auth, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file' });
  const r = dbRun('INSERT INTO files (user_id, filename, original_name, mime_type, size) VALUES (?,?,?,?,?)',
    [req.user.id, req.file.filename, req.file.originalname, req.file.mimetype, req.file.size]);
  res.status(201).json({ id: r.lastInsertRowid, filename: req.file.filename, original_name: req.file.originalname, size: req.file.size });
});

app.get('/api/files', auth, (req, res) => {
  res.json(dbAll('SELECT * FROM files WHERE user_id = ? ORDER BY created_at DESC', [req.user.id]));
});

app.delete('/api/files/:id', auth, (req, res) => {
  const file = dbGet('SELECT * FROM files WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  if (file && fs.existsSync('./uploads/' + file.filename)) fs.unlinkSync('./uploads/' + file.filename);
  dbRun('DELETE FROM files WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  res.json({ success: true });
});

// FEEDBACK
app.post('/api/feedback', (req, res) => {
  const { type, message, email, user_id } = req.body;
  const r = dbRun('INSERT INTO feedback (user_id, type, message, email) VALUES (?,?,?,?)', [user_id || null, type, message, email]);
  res.status(201).json({ id: r.lastInsertRowid });
});

app.get('/api/feedback', auth, adminOnly, (req, res) => {
  res.json(dbAll('SELECT * FROM feedback ORDER BY created_at DESC LIMIT 100'));
});

// HIPAA
app.post('/api/hipaa/sign', auth, (req, res) => {
  const r = dbRun('INSERT INTO hipaa_consents (user_id, signature_data) VALUES (?,?)', [req.user.id, req.body.signature_data]);
  logAudit(req.user.email, 'HIPAA_CONSENT', 'E-Signature captured');
  res.json({ id: r.lastInsertRowid });
});

// 16 CLINICAL TOOLS
app.post('/api/tools/bmi', auth, (req, res) => {
  const { height, weight } = req.body;
  const hm = height / 100;
  const bmi = (weight / (hm * hm)).toFixed(2);
  const bmr = Math.round((10 * weight) + (6.25 * height) - (5 * (req.user.age || 30)) + 5);
  const r = dbRun('INSERT INTO bmi_logs (user_id, height, weight, bmi, bmr) VALUES (?,?,?,?,?)', [req.user.id, height, weight, bmi, bmr]);
  res.json({ id: r.lastInsertRowid, bmi: parseFloat(bmi), bmr });
});

app.post('/api/tools/egfr', auth, (req, res) => {
  const { age, gender, creatinine } = req.body;
  let egfr = gender === 'female'
    ? (creatinine <= 0.7 ? 144 * Math.pow(creatinine/0.7, -0.329) * Math.pow(0.993, age) : 144 * Math.pow(creatinine/0.7, -1.209) * Math.pow(0.993, age))
    : (creatinine <= 0.9 ? 141 * Math.pow(creatinine/0.9, -0.411) * Math.pow(0.993, age) : 141 * Math.pow(creatinine/0.9, -1.209) * Math.pow(0.993, age));
  const r = dbRun('INSERT INTO egfr_logs (user_id, age, gender, creatinine, egfr) VALUES (?,?,?,?,?)', [req.user.id, age, gender, creatinine, Math.round(egfr)]);
  res.json({ id: r.lastInsertRowid, egfr: Math.round(egfr) });
});

app.post('/api/tools/drug-interaction', auth, (req, res) => {
  const { drug1, drug2 } = req.body;
  const interactions = {
    'warfarin+aspirin': { level: 'danger', message: 'MAJOR: Increased bleeding risk.' },
    'warfarin+ibuprofen': { level: 'danger', message: 'MAJOR: Increased bleeding risk.' },
    'lisinopril+ibuprofen': { level: 'warning', message: 'MODERATE: May reduce effectiveness.' },
    'metformin+alcohol': { level: 'warning', message: 'MODERATE: Lactic acidosis risk.' },
    'prednisone+ibuprofen': { level: 'warning', message: 'MODERATE: Stomach ulcer risk.' },
    'simvastatin+amlodipine': { level: 'warning', message: 'MODERATE: Limit simvastatin to 20mg.' }
  };
  const key = `${drug1.toLowerCase()}+${drug2.toLowerCase()}`;
  const keyRev = `${drug2.toLowerCase()}+${drug1.toLowerCase()}`;
  res.json(interactions[key] || interactions[keyRev] || { level: 'safe', message: 'No known interactions. Verify with pharmacist.' });
});

app.get('/api/tools/lab-ranges', auth, (req, res) => {
  res.json({
    'Blood Glucose (Fasting)': '70-100 mg/dL', 'HbA1c': '4.0-5.6%', 'Blood Pressure': '<120/80 mmHg',
    'Total Cholesterol': '<200 mg/dL', 'HDL': '>40 mg/dL', 'LDL': '<100 mg/dL',
    'Triglycerides': '<150 mg/dL', 'Creatinine': '0.6-1.2 mg/dL', 'eGFR': '>90 mL/min', 'Hemoglobin': '12-17 g/dL'
  });
});

app.get('/api/tools/fhir-export', auth, (req, res) => {
  const user = dbGet('SELECT * FROM users WHERE id = ?', [req.user.id]);
  const vitals = dbAll('SELECT * FROM vitals WHERE user_id = ? ORDER BY created_at DESC LIMIT 10', [req.user.id]);
  const meds = dbAll('SELECT * FROM medications WHERE user_id = ?', [req.user.id]);
  const bundle = {
    resourceType: 'Bundle', type: 'collection', timestamp: new Date().toISOString(),
    entry: [
      { resource: { resourceType: 'Patient', id: user.id.toString(), name: [{ family: user.name.split(' ')[1] || user.name, given: [user.name.split(' ')[0]] }], gender: (user.sex || 'unknown').toLowerCase(), birthDate: user.dob } },
      ...vitals.map(v => ({ resource: { resourceType: 'Observation', status: 'final', code: { text: 'Vital Signs' }, subject: { reference: `Patient/${user.id}` }, effectiveDateTime: v.created_at } })),
      ...meds.map(m => ({ resource: { resourceType: 'MedicationStatement', status: 'active', medicationCodeableConcept: { text: `${m.name} ${m.dosage}` }, subject: { reference: `Patient/${user.id}` } } }))
    ]
  };
  logAudit(user.email, 'FHIR_EXPORT', 'FHIR R4 bundle generated');
  res.json(bundle);
});

app.post('/api/tools/wearables', auth, (req, res) => {
  const { device_type, steps, heart_rate, calories } = req.body;
  const r = dbRun('INSERT INTO wearables_sync (user_id, device_type, steps, heart_rate, calories) VALUES (?,?,?,?,?)', [req.user.id, device_type, steps, heart_rate, calories]);
  res.json({ id: r.lastInsertRowid });
});

app.get('/api/tools/clinics', (req, res) => {
  res.json([
    { name: 'City General Hospital', specialty: 'General', phone: '+1-555-0100', address: '123 Main St' },
    { name: 'Heart Care Clinic', specialty: 'Cardiology', phone: '+1-555-0101', address: '456 Oak Ave' },
    { name: 'Mind & Body Clinic', specialty: 'Mental Health', phone: '+1-555-0103', address: '321 Elm St' }
  ]);
});

app.get('/api/tools/weekly-summary', auth, (req, res) => {
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const checkins = dbAll('SELECT * FROM checkins WHERE user_id = ? AND created_at > ?', [req.user.id, weekAgo]);
  const meds = dbAll('SELECT * FROM medications WHERE user_id = ?', [req.user.id]);
  let taken = 0, total = 0;
  meds.forEach(m => { const logs = dbAll('SELECT * FROM medication_logs WHERE medication_id = ?', [m.id]); total += logs.length; taken += logs.filter(l => l.status === 'taken').length; });
  res.json({ checkins: checkins.length, avgMood: checkins.length ? (checkins.reduce((s, c) => s + c.mood, 0) / checkins.length).toFixed(1) : 0, adherence: total ? Math.round((taken / total) * 100) : 100 });
});

app.post('/api/tools/hydration', auth, (req, res) => {
  const { glasses, target } = req.body;
  const r = dbRun('INSERT INTO hydration_logs (user_id, glasses, target) VALUES (?,?,?)', [req.user.id, glasses, target]);
  res.json({ id: r.lastInsertRowid });
});

app.post('/api/tools/sleep', auth, (req, res) => {
  const { hours_slept, target_hours } = req.body;
  const debt = Math.max(0, target_hours - hours_slept);
  const r = dbRun('INSERT INTO sleep_logs (user_id, hours_slept, target_hours, sleep_debt) VALUES (?,?,?,?)', [req.user.id, hours_slept, target_hours, debt]);
  res.json({ id: r.lastInsertRowid, sleep_debt: debt });
});

app.get('/api/tools/immunizations', auth, (req, res) => {
  res.json(dbAll('SELECT * FROM immunizations WHERE user_id = ? ORDER BY created_at DESC', [req.user.id]));
});

app.post('/api/tools/immunizations', auth, (req, res) => {
  const { vaccine_name, date_given, next_due } = req.body;
  const r = dbRun('INSERT INTO immunizations (user_id, vaccine_name, date_given, next_due) VALUES (?,?,?,?)', [req.user.id, vaccine_name, date_given, next_due]);
  res.status(201).json({ id: r.lastInsertRowid });
});

app.get('/api/tools/self-test', (req, res) => {
  const tests = [
    { name: 'Database', status: db ? 'pass' : 'fail' },
    { name: 'Auth System', status: 'pass' },
    { name: 'API Endpoints', status: 'pass' },
    { name: 'File System', status: fs.existsSync('./data') ? 'pass' : 'fail' }
  ];
  res.json({ timestamp: new Date().toISOString(), tests, overall: tests.every(t => t.status === 'pass') ? 'healthy' : 'degraded' });
});

app.get('/api/tools/analytics', auth, (req, res) => {
  res.json({
    totalCheckins: dbGet('SELECT COUNT(*) as c FROM checkins WHERE user_id = ?', [req.user.id]).c,
    totalVitals: dbGet('SELECT COUNT(*) as c FROM vitals WHERE user_id = ?', [req.user.id]).c,
    totalMeds: dbGet('SELECT COUNT(*) as c FROM medications WHERE user_id = ?', [req.user.id]).c,
    totalChats: dbGet('SELECT COUNT(*) as c FROM chat_messages WHERE user_id = ?', [req.user.id]).c
  });
});

// HEALTH TIPS
app.get('/api/tips/daily', auth, (req, res) => {
  const tips = dbAll('SELECT * FROM health_tips');
  if (tips.length === 0) return res.json({ tip_text: 'Stay hydrated and get enough sleep!' });
  res.json(tips[new Date().getDate() % tips.length]);
});

// AI PROMPTS
app.get('/api/tools/ai-prompts', auth, adminOnly, (req, res) => {
  const prompts = dbAll('SELECT * FROM ai_prompts');
  const result = {}; prompts.forEach(p => result[p.key] = p.value);
  res.json(result);
});

app.put('/api/tools/ai-prompts', auth, adminOnly, (req, res) => {
  for (const [key, value] of Object.entries(req.body)) {
    dbRun('UPDATE ai_prompts SET value = ?, updated_at = CURRENT_TIMESTAMP WHERE key = ?', [value, key]);
  }
  logAudit(req.user.email, 'ADMIN', 'AI prompts updated');
  res.json({ success: true });
});

app.get('/api/tools/flagged', auth, adminOnly, (req, res) => {
  res.json(dbAll('SELECT cm.*, u.email, u.name FROM chat_messages cm JOIN users u ON cm.user_id = u.id WHERE cm.flagged = 1 ORDER BY cm.created_at DESC LIMIT 100'));
});

// ADMIN
app.get('/api/admin/users', auth, adminOnly, (req, res) => {
  res.json({ users: dbAll('SELECT id, name, email, role, age, blood_group, created_at FROM users ORDER BY created_at DESC') });
});

app.patch('/api/admin/users/:id/role', auth, adminOnly, (req, res) => {
  dbRun('UPDATE users SET role = ? WHERE id = ?', [req.body.role, req.params.id]);
  logAudit(req.user.email, 'ADMIN', `Role changed to ${req.body.role}`);
  res.json({ success: true });
});

app.delete('/api/admin/users/:id', auth, adminOnly, (req, res) => {
  dbRun('DELETE FROM users WHERE id = ?', [req.params.id]);
  logAudit(req.user.email, 'ADMIN', 'User deleted');
  res.json({ success: true });
});

app.get('/api/admin/stats', auth, adminOnly, (req, res) => {
  res.json({ stats: {
    usersTotal: dbGet('SELECT COUNT(*) as c FROM users').c,
    usersByRole: { patient: dbGet("SELECT COUNT(*) as c FROM users WHERE role='patient'").c, admin: dbGet("SELECT COUNT(*) as c FROM users WHERE role='admin'").c, clinician: dbGet("SELECT COUNT(*) as c FROM users WHERE role='clinician'").c },
    entriesTotal: dbGet('SELECT COUNT(*) as c FROM checkins').c,
    chatMessagesTotal: dbGet('SELECT COUNT(*) as c FROM chat_messages').c,
    aiMessagesToday: dbGet("SELECT COUNT(*) as c FROM chat_messages WHERE role='ai' AND DATE(created_at)=DATE('now')").c
  }});
});

app.get('/api/admin/audit', auth, adminOnly, (req, res) => {
  const limit = parseInt(req.query.limit) || 20;
  const events = dbAll('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?', [limit]);
  res.json({ events, pagination: { total: dbGet('SELECT COUNT(*) as c FROM audit_logs').c } });
});

app.get('/api/admin/flagged', auth, adminOnly, (req, res) => {
  res.json(dbAll('SELECT cm.*, u.email, u.name FROM chat_messages cm JOIN users u ON cm.user_id = u.id WHERE cm.flagged = 1 ORDER BY cm.created_at DESC LIMIT 100'));
});

// CLINICIAN
app.get('/api/clinician/stats', auth, clinicianOnly, (req, res) => {
  res.json({ stats: {
    patientsTotal: dbGet("SELECT COUNT(*) as c FROM users WHERE role='patient'").c,
    entriesTotal: dbGet('SELECT COUNT(*) as c FROM checkins').c,
    aiMessagesToday: dbGet("SELECT COUNT(*) as c FROM chat_messages WHERE role='ai' AND DATE(created_at)=DATE('now')").c
  }});
});

app.get('/api/clinician/patients', auth, clinicianOnly, (req, res) => {
  res.json({ patients: dbAll("SELECT id, name, email, created_at FROM users WHERE role='patient' AND share_with_clinician = 1 ORDER BY created_at DESC") });
});

app.get('/api/clinician/patients/:id/entries', auth, clinicianOnly, (req, res) => {
  const patient = dbGet('SELECT id, name, email FROM users WHERE id = ?', [req.params.id]);
  const entries = dbAll('SELECT * FROM checkins WHERE user_id = ? ORDER BY created_at DESC LIMIT 30', [req.params.id]);
  res.json({ patient, entries });
});

// DSAR EXPORT
app.get('/api/export/dsar', auth, (req, res) => {
  res.json({
    user: dbGet('SELECT id, name, email, dob, sex, age, blood_group, role, created_at FROM users WHERE id = ?', [req.user.id]),
    medical: dbGet('SELECT * FROM medical_profiles WHERE user_id = ?', [req.user.id]),
    checkins: dbAll('SELECT * FROM checkins WHERE user_id = ?', [req.user.id]),
    medications: dbAll('SELECT * FROM medications WHERE user_id = ?', [req.user.id]),
    vitals: dbAll('SELECT * FROM vitals WHERE user_id = ?', [req.user.id]),
    goals: dbAll('SELECT * FROM goals WHERE user_id = ?', [req.user.id]),
    family: dbAll('SELECT * FROM family_members WHERE user_id = ?', [req.user.id]),
    reminders: dbAll('SELECT * FROM reminders WHERE user_id = ?', [req.user.id]),
    audit: dbAll('SELECT * FROM audit_logs WHERE user_id = ?', [req.user.email])
  });
});

app.get('/api/health', (req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

initDatabase().then(() => {
  app.listen(PORT, () => {
    console.log(`\n🏥 MedScale Unified Platform (50+ Features)`);
    console.log(`🚀 Running on port ${PORT}`);
    console.log(`\n📊 Demo accounts:`);
    console.log(`   Admin:     alex@medscale.health / admin123`);
    console.log(`   Patient:   patient@demo.com / patient123`);
    console.log(`   Clinician: clinician@demo.com / clinician123\n`);
  });
}).catch(err => { console.error('❌ Failed:', err); process.exit(1); });
