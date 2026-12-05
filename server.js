require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const initSqlJs = require('sql.js');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

let db;

// Helper functions
function dbGet(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  if (stmt.step()) {
    const cols = stmt.getColumnNames();
    const vals = stmt.get();
    stmt.free();
    const row = {};
    cols.forEach((c, i) => row[c] = vals[i]);
    return row;
  }
  stmt.free();
  return null;
}

function dbAll(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    const cols = stmt.getColumnNames();
    const vals = stmt.get();
    const row = {};
    cols.forEach((c, i) => row[c] = vals[i]);
    rows.push(row);
  }
  stmt.free();
  return rows;
}

function dbRun(sql, params = []) {
  db.run(sql, params);
  saveDb();
  const r = db.exec("SELECT last_insert_rowid()");
  return { lastInsertRowid: r[0].values[0][0] };
}

function saveDb() {
  if (!fs.existsSync('./data')) fs.mkdirSync('./data', { recursive: true });
  const data = db.export();
  fs.writeFileSync('./data/app.db', Buffer.from(data));
}

async function initDatabase() {
  const SQL = await initSqlJs();
  const dbPath = './data/app.db';
  
  if (fs.existsSync(dbPath)) {
    const buffer = fs.readFileSync(dbPath);
    db = new SQL.Database(buffer);
  } else {
    db = new SQL.Database();
  }

  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL, dob TEXT, sex TEXT, age INTEGER,
    role TEXT DEFAULT 'patient',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS medical_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL UNIQUE,
    blood_type TEXT, height REAL, weight REAL,
    allergies TEXT, conditions TEXT,
    pcp_name TEXT, pcp_phone TEXT,
    insurance_provider TEXT, insurance_id TEXT,
    emergency_contacts TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL, specialist_id TEXT NOT NULL,
    role TEXT NOT NULL, content TEXT NOT NULL,
    flagged INTEGER DEFAULT 0,
    triage_level TEXT, triage_badge TEXT, triage_advice TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS checkins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL, mood INTEGER NOT NULL,
    symptoms TEXT, severity TEXT, notes TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS medications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL, name TEXT NOT NULL,
    dosage TEXT NOT NULL, frequency TEXT, notes TEXT, prescriber TEXT,
    start_date DATETIME DEFAULT CURRENT_TIMESTAMP,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS medication_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    medication_id INTEGER NOT NULL, status TEXT NOT NULL,
    logged_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL, type TEXT NOT NULL,
    title TEXT NOT NULL, reminder_time DATETIME NOT NULL,
    notified INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS vitals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    bp TEXT, hr INTEGER, temp REAL,
    weight REAL, sugar INTEGER, oxygen INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS pain_maps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    pain_data TEXT NOT NULL, notes TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS goals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL, name TEXT NOT NULL,
    target INTEGER NOT NULL, unit TEXT NOT NULL,
    current INTEGER DEFAULT 0, streak INTEGER DEFAULT 0,
    last_updated DATE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS family_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL, name TEXT NOT NULL,
    relation TEXT, dob TEXT, allergies TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER, type TEXT NOT NULL,
    message TEXT NOT NULL, email TEXT,
    status TEXT DEFAULT 'new',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER, action TEXT NOT NULL,
    details TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS ai_prompts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key TEXT UNIQUE NOT NULL, value TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // Default AI prompts
  const prompts = [
    ['system', 'You are a helpful AI health assistant. Provide empathetic guidance. NEVER diagnose or prescribe.'],
    ['greeting', "Hello! I'm your AI health assistant. 🤖 I'm not a doctor. How can I help you today?"],
    ['emergency', '🚨 Emergency detected. Please call your local emergency services IMMEDIATELY.'],
    ['danger', '💙 You are not alone. Please reach out:\n📞 988 Lifeline: Call/text 988\n📱 Crisis Text: Text HOME to 741741']
  ];
  prompts.forEach(p => db.run('INSERT OR IGNORE INTO ai_prompts (key, value) VALUES (?, ?)', p));

  // Demo users
  const count = dbGet('SELECT COUNT(*) as c FROM users').c;
  if (count === 0) {
    db.run('INSERT INTO users (name, email, password, dob, sex, age, role) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ['Patient User', 'patient@demo.com', bcrypt.hashSync('patient123', 10), '1995-08-20', 'Female', 29, 'patient']);
    db.run('INSERT INTO users (name, email, password, dob, sex, age, role) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ['Admin User', 'admin@demo.com', bcrypt.hashSync('admin123', 10), '1990-01-01', 'Male', 34, 'admin']);
    console.log('✅ Demo users created');
  }

  saveDb();
  console.log('✅ Database initialized');
}

// Auth middleware
function auth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Token required' });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch (e) {
    res.status(403).json({ error: 'Invalid token' });
  }
}

function adminOnly(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  next();
}

// AUTH
app.post('/api/auth/register', (req, res) => {
  try {
    const { name, email, password, dob, sex } = req.body;
    if (!name || !email || !password || !dob) return res.status(400).json({ error: 'Missing fields' });
    if (password.length < 6) return res.status(400).json({ error: 'Password must be 6+ chars' });
    if (dbGet('SELECT id FROM users WHERE email = ?', [email])) return res.status(400).json({ error: 'Email already registered' });
    const age = Math.floor((Date.now() - new Date(dob).getTime()) / (365.25 * 24 * 60 * 60 * 1000));
    if (age < 18) return res.status(400).json({ error: 'Must be 18+' });
    const result = dbRun('INSERT INTO users (name, email, password, dob, sex, age) VALUES (?, ?, ?, ?, ?, ?)',
      [name, email, bcrypt.hashSync(password, 10), dob, sex, age]);
    const token = jwt.sign({ id: result.lastInsertRowid, email, role: 'patient' }, process.env.JWT_SECRET, { expiresIn: '7d' });
    res.status(201).json({ token, user: { id: result.lastInsertRowid, name, email, role: 'patient', age } });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/auth/login', (req, res) => {
  try {
    const { email, password } = req.body;
    const user = dbGet('SELECT * FROM users WHERE email = ?', [email]);
    if (!user || !bcrypt.compareSync(password, user.password)) return res.status(401).json({ error: 'Invalid credentials' });
    const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, process.env.JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role, age: user.age } });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/auth/me', auth, (req, res) => {
  res.json(dbGet('SELECT id, name, email, dob, sex, age, role, created_at FROM users WHERE id = ?', [req.user.id]));
});

app.delete('/api/auth/me', auth, (req, res) => {
  dbRun('DELETE FROM users WHERE id = ?', [req.user.id]);
  res.json({ success: true });
});

// MEDICAL
app.get('/api/medical', auth, (req, res) => {
  res.json(dbGet('SELECT * FROM medical_profiles WHERE user_id = ?', [req.user.id]) || {});
});

app.post('/api/medical', auth, (req, res) => {
  const p = req.body;
  const existing = dbGet('SELECT id FROM medical_profiles WHERE user_id = ?', [req.user.id]);
  if (existing) {
    dbRun(`UPDATE medical_profiles SET blood_type=?, height=?, weight=?, allergies=?, conditions=?, pcp_name=?, pcp_phone=?, insurance_provider=?, insurance_id=?, emergency_contacts=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?`,
      [p.blood_type, p.height, p.weight, p.allergies, p.conditions, p.pcp_name, p.pcp_phone, p.insurance_provider, p.insurance_id, JSON.stringify(p.emergency_contacts || []), req.user.id]);
  } else {
    dbRun(`INSERT INTO medical_profiles (user_id, blood_type, height, weight, allergies, conditions, pcp_name, pcp_phone, insurance_provider, insurance_id, emergency_contacts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.user.id, p.blood_type, p.height, p.weight, p.allergies, p.conditions, p.pcp_name, p.pcp_phone, p.insurance_provider, p.insurance_id, JSON.stringify(p.emergency_contacts || [])]);
  }
  res.json({ success: true });
});

// CHAT
app.get('/api/chat/:specialistId', auth, (req, res) => {
  res.json(dbAll('SELECT * FROM chat_messages WHERE user_id = ? AND specialist_id = ? ORDER BY created_at ASC', [req.user.id, req.params.specialistId]));
});

app.post('/api/chat/:specialistId', auth, (req, res) => {
  const { role, content, flagged, triage_level, triage_badge, triage_advice } = req.body;
  const r = dbRun('INSERT INTO chat_messages (user_id, specialist_id, role, content, flagged, triage_level, triage_badge, triage_advice) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [req.user.id, req.params.specialistId, role, content, flagged ? 1 : 0, triage_level, triage_badge, triage_advice]);
  res.status(201).json({ id: r.lastInsertRowid });
});

// CHECKINS
app.get('/api/checkins', auth, (req, res) => {
  res.json(dbAll('SELECT * FROM checkins WHERE user_id = ? ORDER BY created_at DESC LIMIT 100', [req.user.id]));
});

app.post('/api/checkins', auth, (req, res) => {
  const { mood, symptoms, severity, notes } = req.body;
  const r = dbRun('INSERT INTO checkins (user_id, mood, symptoms, severity, notes) VALUES (?, ?, ?, ?, ?)',
    [req.user.id, mood, symptoms, severity, notes]);
  res.status(201).json({ id: r.lastInsertRowid });
});

// MEDICATIONS
app.get('/api/medications', auth, (req, res) => {
  const meds = dbAll('SELECT * FROM medications WHERE user_id = ? ORDER BY created_at DESC', [req.user.id]);
  res.json(meds.map(m => ({ ...m, logs: dbAll('SELECT * FROM medication_logs WHERE medication_id = ? ORDER BY logged_at DESC', [m.id]) })));
});

app.post('/api/medications', auth, (req, res) => {
  const { name, dosage, frequency, notes, prescriber } = req.body;
  const r = dbRun('INSERT INTO medications (user_id, name, dosage, frequency, notes, prescriber) VALUES (?, ?, ?, ?, ?, ?)',
    [req.user.id, name, dosage, frequency, notes, prescriber]);
  res.status(201).json({ id: r.lastInsertRowid });
});

app.post('/api/medications/:id/log', auth, (req, res) => {
  const r = dbRun('INSERT INTO medication_logs (medication_id, status) VALUES (?, ?)', [req.params.id, req.body.status]);
  res.status(201).json({ id: r.lastInsertRowid });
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
  const r = dbRun('INSERT INTO vitals (user_id, bp, hr, temp, weight, sugar, oxygen) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [req.user.id, bp, hr, temp, weight, sugar, oxygen]);
  res.status(201).json({ id: r.lastInsertRowid });
});

// REMINDERS
app.get('/api/reminders', auth, (req, res) => {
  res.json(dbAll('SELECT * FROM reminders WHERE user_id = ? ORDER BY reminder_time ASC', [req.user.id]));
});

app.post('/api/reminders', auth, (req, res) => {
  const { type, title, reminder_time } = req.body;
  const r = dbRun('INSERT INTO reminders (user_id, type, title, reminder_time) VALUES (?, ?, ?, ?)',
    [req.user.id, type, title, reminder_time]);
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
  const r = dbRun('INSERT INTO goals (user_id, name, target, unit) VALUES (?, ?, ?, ?)',
    [req.user.id, name, target, unit]);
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
  const { name, relation, dob, allergies } = req.body;
  const r = dbRun('INSERT INTO family_members (user_id, name, relation, dob, allergies) VALUES (?, ?, ?, ?, ?)',
    [req.user.id, name, relation, dob, allergies]);
  res.status(201).json({ id: r.lastInsertRowid });
});

app.delete('/api/family/:id', auth, (req, res) => {
  dbRun('DELETE FROM family_members WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
  res.json({ success: true });
});

// PAIN MAPS
app.post('/api/pain-maps', auth, (req, res) => {
  const r = dbRun('INSERT INTO pain_maps (user_id, pain_data, notes) VALUES (?, ?, ?)',
    [req.user.id, JSON.stringify(req.body.pain_data), req.body.notes]);
  res.status(201).json({ id: r.lastInsertRowid });
});

app.get('/api/pain-maps', auth, (req, res) => {
  res.json(dbAll('SELECT * FROM pain_maps WHERE user_id = ? ORDER BY created_at DESC LIMIT 50', [req.user.id]));
});

// FEEDBACK
app.post('/api/feedback', (req, res) => {
  const { type, message, email, user_id } = req.body;
  const r = dbRun('INSERT INTO feedback (user_id, type, message, email) VALUES (?, ?, ?, ?)',
    [user_id || null, type, message, email]);
  res.status(201).json({ id: r.lastInsertRowid });
});

app.get('/api/feedback', auth, adminOnly, (req, res) => {
  res.json(dbAll('SELECT * FROM feedback ORDER BY created_at DESC LIMIT 100'));
});

// ADMIN
app.get('/api/admin/users', auth, adminOnly, (req, res) => {
  res.json(dbAll('SELECT id, name, email, role, age, created_at FROM users ORDER BY created_at DESC'));
});

app.put('/api/admin/users/:id/role', auth, adminOnly, (req, res) => {
  dbRun('UPDATE users SET role = ? WHERE id = ?', [req.body.role, req.params.id]);
  res.json({ success: true });
});

app.delete('/api/admin/users/:id', auth, adminOnly, (req, res) => {
  dbRun('DELETE FROM users WHERE id = ?', [req.params.id]);
  res.json({ success: true });
});

app.get('/api/admin/flagged', auth, adminOnly, (req, res) => {
  res.json(dbAll('SELECT cm.*, u.email, u.name FROM chat_messages cm JOIN users u ON cm.user_id = u.id WHERE cm.flagged = 1 ORDER BY cm.created_at DESC LIMIT 100'));
});

app.get('/api/admin/audit-logs', auth, adminOnly, (req, res) => {
  res.json(dbAll('SELECT al.*, u.email FROM audit_logs al LEFT JOIN users u ON al.user_id = u.id ORDER BY al.created_at DESC LIMIT 500'));
});

app.get('/api/admin/stats', auth, adminOnly, (req, res) => {
  res.json({
    users: dbGet('SELECT COUNT(*) as c FROM users').c,
    messages: dbGet('SELECT COUNT(*) as c FROM chat_messages').c,
    checkins: dbGet('SELECT COUNT(*) as c FROM checkins').c,
    medications: dbGet('SELECT COUNT(*) as c FROM medications').c,
    vitals: dbGet('SELECT COUNT(*) as c FROM vitals').c,
    flagged: dbGet('SELECT COUNT(*) as c FROM chat_messages WHERE flagged = 1').c,
    feedback: dbGet('SELECT COUNT(*) as c FROM feedback').c
  });
});

// AI PROMPTS
app.get('/api/ai/prompts', auth, adminOnly, (req, res) => {
  const prompts = dbAll('SELECT * FROM ai_prompts');
  const result = {};
  prompts.forEach(p => result[p.key] = p.value);
  res.json(result);
});

app.put('/api/ai/prompts', auth, adminOnly, (req, res) => {
  for (const [key, value] of Object.entries(req.body)) {
    dbRun('UPDATE ai_prompts SET value = ?, updated_at = CURRENT_TIMESTAMP WHERE key = ?', [value, key]);
  }
  res.json({ success: true });
});

// EXPORT
app.get('/api/export', auth, (req, res) => {
  res.json({
    user: dbGet('SELECT id, name, email, dob, sex, age, role, created_at FROM users WHERE id = ?', [req.user.id]),
    medical: dbGet('SELECT * FROM medical_profiles WHERE user_id = ?', [req.user.id]),
    checkins: dbAll('SELECT * FROM checkins WHERE user_id = ?', [req.user.id]),
    medications: dbAll('SELECT * FROM medications WHERE user_id = ?', [req.user.id]),
    vitals: dbAll('SELECT * FROM vitals WHERE user_id = ?', [req.user.id]),
    goals: dbAll('SELECT * FROM goals WHERE user_id = ?', [req.user.id]),
    family: dbAll('SELECT * FROM family_members WHERE user_id = ?', [req.user.id]),
    reminders: dbAll('SELECT * FROM reminders WHERE user_id = ?', [req.user.id])
  });
});

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// START
initDatabase().then(() => {
  app.listen(PORT, () => {
    console.log(`\n🏥 Talk to the Doctor Backend`);
    console.log(`🚀 Running on port ${PORT}`);
    console.log(`\n📊 Demo accounts:`);
    console.log(`   Patient: patient@demo.com / patient123`);
    console.log(`   Admin:   admin@demo.com / admin123\n`);
  });
}).catch(err => {
  console.error('❌ Failed to start:', err);
  process.exit(1);
});
