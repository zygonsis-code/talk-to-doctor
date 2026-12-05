require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

if (!fs.existsSync('./data')) fs.mkdirSync('./data');

const db = new Database('./data/app.db');
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    dob TEXT,
    sex TEXT,
    age INTEGER,
    role TEXT DEFAULT 'patient',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS medical_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL UNIQUE,
    blood_type TEXT,
    height REAL,
    weight REAL,
    allergies TEXT,
    conditions TEXT,
    pcp_name TEXT,
    pcp_phone TEXT,
    insurance_provider TEXT,
    insurance_id TEXT,
    emergency_contacts TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    specialist_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    flagged INTEGER DEFAULT 0,
    triage_level TEXT,
    triage_badge TEXT,
    triage_advice TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS checkins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    mood INTEGER NOT NULL,
    symptoms TEXT,
    severity TEXT,
    notes TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS medications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    dosage TEXT NOT NULL,
    frequency TEXT,
    notes TEXT,
    prescriber TEXT,
    start_date DATETIME DEFAULT CURRENT_TIMESTAMP,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS medication_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    medication_id INTEGER NOT NULL,
    status TEXT NOT NULL,
    logged_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (medication_id) REFERENCES medications(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    reminder_time DATETIME NOT NULL,
    notified INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS vitals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    bp TEXT,
    hr INTEGER,
    temp REAL,
    weight REAL,
    sugar INTEGER,
    oxygen INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS pain_maps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    pain_data TEXT NOT NULL,
    notes TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS goals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    target INTEGER NOT NULL,
    unit TEXT NOT NULL,
    current INTEGER DEFAULT 0,
    streak INTEGER DEFAULT 0,
    last_updated DATE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS family_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    relation TEXT,
    dob TEXT,
    allergies TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    type TEXT NOT NULL,
    message TEXT NOT NULL,
    email TEXT,
    status TEXT DEFAULT 'new',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    action TEXT NOT NULL,
    details TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS ai_prompts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key TEXT UNIQUE NOT NULL,
    value TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

const defaultPrompts = [
  { key: 'system', value: 'You are a helpful AI health assistant. Provide empathetic, evidence-based guidance. NEVER diagnose or prescribe. Always recommend consulting a real doctor for serious concerns.' },
  { key: 'greeting', value: "Hello! I'm your AI health assistant. 🤖 Remember: I'm not a doctor, but I can provide general health information. How can I help you today?" },
  { key: 'emergency', value: '🚨 I detected a possible emergency. Please call your local emergency services IMMEDIATELY.' },
  { key: 'danger', value: '💙 I am concerned about what you shared. You are not alone. Please reach out:\n\n📞 988 Suicide & Crisis Lifeline: Call/text 988\n📱 Crisis Text Line: Text HOME to 741741' }
];
const insertPrompt = db.prepare('INSERT OR IGNORE INTO ai_prompts (key, value) VALUES (?, ?)');
for (const p of defaultPrompts) insertPrompt.run(p.key, p.value);

const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get().count;
if (userCount === 0) {
  const hash1 = bcrypt.hashSync('patient123', 10);
  const hash2 = bcrypt.hashSync('admin123', 10);
  db.prepare('INSERT INTO users (name, email, password, dob, sex, age, role) VALUES (?, ?, ?, ?, ?, ?, ?)').run('Patient User', 'patient@demo.com', hash1, '1995-08-20', 'Female', 29, 'patient');
  db.prepare('INSERT INTO users (name, email, password, dob, sex, age, role) VALUES (?, ?, ?, ?, ?, ?, ?)').run('Admin User', 'admin@demo.com', hash2, '1990-01-01', 'Male', 34, 'admin');
  console.log('✅ Demo users created');
}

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

// AUTH ROUTES
app.post('/api/auth/register', (req, res) => {
  try {
    const { name, email, password, dob, sex } = req.body;
    if (!name || !email || !password || !dob) return res.status(400).json({ error: 'Missing fields' });
    if (password.length < 6) return res.status(400).json({ error: 'Password must be 6+ chars' });
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) return res.status(400).json({ error: 'Email already registered' });
    const age = Math.floor((Date.now() - new Date(dob).getTime()) / (365.25 * 24 * 60 * 60 * 1000));
    if (age < 18) return res.status(400).json({ error: 'Must be 18+' });
    const hashed = bcrypt.hashSync(password, 10);
    const result = db.prepare('INSERT INTO users (name, email, password, dob, sex, age) VALUES (?, ?, ?, ?, ?, ?)').run(name, email, hashed, dob, sex, age);
    const token = jwt.sign({ id: result.lastInsertRowid, email, role: 'patient' }, process.env.JWT_SECRET, { expiresIn: '7d' });
    db.prepare('INSERT INTO audit_logs (user_id, action, details) VALUES (?, ?, ?)').run(result.lastInsertRowid, 'REGISTER', email);
    res.status(201).json({ token, user: { id: result.lastInsertRowid, name, email, role: 'patient', age } });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/auth/login', (req, res) => {
  try {
    const { email, password } = req.body;
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user || !bcrypt.compareSync(password, user.password)) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, process.env.JWT_SECRET, { expiresIn: '7d' });
    db.prepare('INSERT INTO audit_logs (user_id, action, details) VALUES (?, ?, ?)').run(user.id, 'LOGIN', email);
    res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role, age: user.age } });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/auth/me', auth, (req, res) => {
  const user = db.prepare('SELECT id, name, email, dob, sex, age, role, created_at FROM users WHERE id = ?').get(req.user.id);
  res.json(user);
});

// MEDICAL PROFILE
app.get('/api/medical', auth, (req, res) => {
  const profile = db.prepare('SELECT * FROM medical_profiles WHERE user_id = ?').get(req.user.id);
  res.json(profile || {});
});

app.post('/api/medical', auth, (req, res) => {
  const { blood_type, height, weight, allergies, conditions, pcp_name, pcp_phone, insurance_provider, insurance_id, emergency_contacts } = req.body;
  const existing = db.prepare('SELECT id FROM medical_profiles WHERE user_id = ?').get(req.user.id);
  if (existing) {
    db.prepare(`UPDATE medical_profiles SET blood_type=?, height=?, weight=?, allergies=?, conditions=?, pcp_name=?, pcp_phone=?, insurance_provider=?, insurance_id=?, emergency_contacts=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?`)
      .run(blood_type, height, weight, allergies, conditions, pcp_name, pcp_phone, insurance_provider, insurance_id, JSON.stringify(emergency_contacts || []), req.user.id);
  } else {
    db.prepare(`INSERT INTO medical_profiles (user_id, blood_type, height, weight, allergies, conditions, pcp_name, pcp_phone, insurance_provider, insurance_id, emergency_contacts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(req.user.id, blood_type, height, weight, allergies, conditions, pcp_name, pcp_phone, insurance_provider, insurance_id, JSON.stringify(emergency_contacts || []));
  }
  res.json({ success: true });
});

// CHAT
app.get('/api/chat/:specialistId', auth, (req, res) => {
  const messages = db.prepare('SELECT * FROM chat_messages WHERE user_id = ? AND specialist_id = ? ORDER BY created_at ASC').all(req.user.id, req.params.specialistId);
  res.json(messages);
});

app.post('/api/chat/:specialistId', auth, (req, res) => {
  const { role, content, flagged, triage_level, triage_badge, triage_advice } = req.body;
  const result = db.prepare('INSERT INTO chat_messages (user_id, specialist_id, role, content, flagged, triage_level, triage_badge, triage_advice) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(req.user.id, req.params.specialistId, role, content, flagged ? 1 : 0, triage_level, triage_badge, triage_advice);
  res.status(201).json({ id: result.lastInsertRowid });
});

// CHECKINS
app.get('/api/checkins', auth, (req, res) => {
  const checkins = db.prepare('SELECT * FROM checkins WHERE user_id = ? ORDER BY created_at DESC LIMIT 100').all(req.user.id);
  res.json(checkins);
});

app.post('/api/checkins', auth, (req, res) => {
  const { mood, symptoms, severity, notes } = req.body;
  const result = db.prepare('INSERT INTO checkins (user_id, mood, symptoms, severity, notes) VALUES (?, ?, ?, ?, ?)')
    .run(req.user.id, mood, symptoms, severity, notes);
  res.status(201).json({ id: result.lastInsertRowid });
});

// MEDICATIONS
app.get('/api/medications', auth, (req, res) => {
  const meds = db.prepare('SELECT * FROM medications WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id);
  const withLogs = meds.map(m => ({ ...m, logs: db.prepare('SELECT * FROM medication_logs WHERE medication_id = ? ORDER BY logged_at DESC').all(m.id) }));
  res.json(withLogs);
});

app.post('/api/medications', auth, (req, res) => {
  const { name, dosage, frequency, notes, prescriber } = req.body;
  const result = db.prepare('INSERT INTO medications (user_id, name, dosage, frequency, notes, prescriber) VALUES (?, ?, ?, ?, ?, ?)')
    .run(req.user.id, name, dosage, frequency, notes, prescriber);
  res.status(201).json({ id: result.lastInsertRowid });
});

app.post('/api/medications/:id/log', auth, (req, res) => {
  const { status } = req.body;
  const med = db.prepare('SELECT * FROM medications WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!med) return res.status(404).json({ error: 'Not found' });
  const result = db.prepare('INSERT INTO medication_logs (medication_id, status) VALUES (?, ?)').run(req.params.id, status);
  res.status(201).json({ id: result.lastInsertRowid });
});

app.delete('/api/medications/:id', auth, (req, res) => {
  db.prepare('DELETE FROM medications WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ success: true });
});

// VITALS
app.get('/api/vitals', auth, (req, res) => {
  const vitals = db.prepare('SELECT * FROM vitals WHERE user_id = ? ORDER BY created_at DESC LIMIT 100').all(req.user.id);
  res.json(vitals);
});

app.post('/api/vitals', auth, (req, res) => {
  const { bp, hr, temp, weight, sugar, oxygen } = req.body;
  const result = db.prepare('INSERT INTO vitals (user_id, bp, hr, temp, weight, sugar, oxygen) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(req.user.id, bp, hr, temp, weight, sugar, oxygen);
  res.status(201).json({ id: result.lastInsertRowid });
});

// REMINDERS
app.get('/api/reminders', auth, (req, res) => {
  const reminders = db.prepare('SELECT * FROM reminders WHERE user_id = ? ORDER BY reminder_time ASC').all(req.user.id);
  res.json(reminders);
});

app.post('/api/reminders', auth, (req, res) => {
  const { type, title, reminder_time } = req.body;
  const result = db.prepare('INSERT INTO reminders (user_id, type, title, reminder_time) VALUES (?, ?, ?, ?)')
    .run(req.user.id, type, title, reminder_time);
  res.status(201).json({ id: result.lastInsertRowid });
});

app.delete('/api/reminders/:id', auth, (req, res) => {
  db.prepare('DELETE FROM reminders WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ success: true });
});

// GOALS
app.get('/api/goals', auth, (req, res) => {
  const goals = db.prepare('SELECT * FROM goals WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id);
  res.json(goals);
});

app.post('/api/goals', auth, (req, res) => {
  const { name, target, unit } = req.body;
  const result = db.prepare('INSERT INTO goals (user_id, name, target, unit) VALUES (?, ?, ?, ?)')
    .run(req.user.id, name, target, unit);
  res.status(201).json({ id: result.lastInsertRowid });
});

app.post('/api/goals/:id/increment', auth, (req, res) => {
  const goal = db.prepare('SELECT * FROM goals WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!goal) return res.status(404).json({ error: 'Not found' });
  const today = new Date().toDateString();
  let current = goal.current + 1;
  let streak = goal.streak;
  if (goal.last_updated !== today) {
    const yesterday = new Date(Date.now() - 86400000).toDateString();
    streak = goal.last_updated === yesterday ? goal.streak + 1 : 1;
    current = 1;
  }
  db.prepare('UPDATE goals SET current = ?, streak = ?, last_updated = ? WHERE id = ?').run(current, streak, today, req.params.id);
  res.json({ current, streak });
});

app.delete('/api/goals/:id', auth, (req, res) => {
  db.prepare('DELETE FROM goals WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ success: true });
});

// FAMILY
app.get('/api/family', auth, (req, res) => {
  const family = db.prepare('SELECT * FROM family_members WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id);
  res.json(family);
});

app.post('/api/family', auth, (req, res) => {
  const { name, relation, dob, allergies } = req.body;
  const result = db.prepare('INSERT INTO family_members (user_id, name, relation, dob, allergies) VALUES (?, ?, ?, ?, ?)')
    .run(req.user.id, name, relation, dob, allergies);
  res.status(201).json({ id: result.lastInsertRowid });
});

app.delete('/api/family/:id', auth, (req, res) => {
  db.prepare('DELETE FROM family_members WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ success: true });
});

// PAIN MAPS
app.post('/api/pain-maps', auth, (req, res) => {
  const { pain_data, notes } = req.body;
  const result = db.prepare('INSERT INTO pain_maps (user_id, pain_data, notes) VALUES (?, ?, ?)')
    .run(req.user.id, JSON.stringify(pain_data), notes);
  res.status(201).json({ id: result.lastInsertRowid });
});

app.get('/api/pain-maps', auth, (req, res) => {
  const maps = db.prepare('SELECT * FROM pain_maps WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').all(req.user.id);
  res.json(maps);
});

// FEEDBACK
app.post('/api/feedback', (req, res) => {
  const { type, message, email, user_id } = req.body;
  const result = db.prepare('INSERT INTO feedback (user_id, type, message, email) VALUES (?, ?, ?, ?)')
    .run(user_id || null, type, message, email);
  res.status(201).json({ id: result.lastInsertRowid });
});

app.get('/api/feedback', auth, adminOnly, (req, res) => {
  const feedback = db.prepare('SELECT * FROM feedback ORDER BY created_at DESC LIMIT 100').all();
  res.json(feedback);
});

// ADMIN ROUTES
app.get('/api/admin/users', auth, adminOnly, (req, res) => {
  const users = db.prepare('SELECT id, name, email, role, age, created_at FROM users ORDER BY created_at DESC').all();
  res.json(users);
});

app.put('/api/admin/users/:id/role', auth, adminOnly, (req, res) => {
  const { role } = req.body;
  db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, req.params.id);
  res.json({ success: true });
});

app.delete('/api/admin/users/:id', auth, adminOnly, (req, res) => {
  db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

app.get('/api/admin/flagged', auth, adminOnly, (req, res) => {
  const flagged = db.prepare(`SELECT cm.*, u.email, u.name FROM chat_messages cm JOIN users u ON cm.user_id = u.id WHERE cm.flagged = 1 ORDER BY cm.created_at DESC LIMIT 100`).all();
  res.json(flagged);
});

app.get('/api/admin/audit-logs', auth, adminOnly, (req, res) => {
  const logs = db.prepare(`SELECT al.*, u.email FROM audit_logs al LEFT JOIN users u ON al.user_id = u.id ORDER BY al.created_at DESC LIMIT 500`).all();
  res.json(logs);
});

app.get('/api/admin/stats', auth, adminOnly, (req, res) => {
  const stats = {
    users: db.prepare('SELECT COUNT(*) as c FROM users').get().c,
    messages: db.prepare('SELECT COUNT(*) as c FROM chat_messages').get().c,
    checkins: db.prepare('SELECT COUNT(*) as c FROM checkins').get().c,
    medications: db.prepare('SELECT COUNT(*) as c FROM medications').get().c,
    vitals: db.prepare('SELECT COUNT(*) as c FROM vitals').get().c,
    flagged: db.prepare('SELECT COUNT(*) as c FROM chat_messages WHERE flagged = 1').get().c,
    feedback: db.prepare('SELECT COUNT(*) as c FROM feedback').get().c
  };
  res.json(stats);
});

// AI PROMPTS
app.get('/api/ai/prompts', auth, adminOnly, (req, res) => {
  const prompts = db.prepare('SELECT * FROM ai_prompts').all();
  const result = {};
  prompts.forEach(p => result[p.key] = p.value);
  res.json(result);
});

app.put('/api/ai/prompts', auth, adminOnly, (req, res) => {
  const updates = req.body;
  const stmt = db.prepare('UPDATE ai_prompts SET value = ?, updated_at = CURRENT_TIMESTAMP WHERE key = ?');
  for (const [key, value] of Object.entries(updates)) {
    stmt.run(value, key);
  }
  res.json({ success: true });
});

// DATA EXPORT
app.get('/api/export', auth, (req, res) => {
  const data = {
    user: db.prepare('SELECT id, name, email, dob, sex, age, role, created_at FROM users WHERE id = ?').get(req.user.id),
    medical: db.prepare('SELECT * FROM medical_profiles WHERE user_id = ?').get(req.user.id),
    checkins: db.prepare('SELECT * FROM checkins WHERE user_id = ?').all(req.user.id),
    medications: db.prepare('SELECT * FROM medications WHERE user_id = ?').all(req.user.id),
    vitals: db.prepare('SELECT * FROM vitals WHERE user_id = ?').all(req.user.id),
    goals: db.prepare('SELECT * FROM goals WHERE user_id = ?').all(req.user.id),
    family: db.prepare('SELECT * FROM family_members WHERE user_id = ?').all(req.user.id),
    reminders: db.prepare('SELECT * FROM reminders WHERE user_id = ?').all(req.user.id),
    chats: {}
  };
  const specialists = ['general', 'cardio', 'derma', 'neuro', 'pedia', 'psych'];
  specialists.forEach(s => {
    data.chats[s] = db.prepare('SELECT * FROM chat_messages WHERE user_id = ? AND specialist_id = ?').all(req.user.id, s);
  });
  res.json(data);
});

// HEALTH CHECK
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// SERVE FRONTEND
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`\n🏥 Talk to the Doctor Backend`);
  console.log(`🚀 Running on http://localhost:${PORT}`);
  console.log(`📡 API: http://localhost:${PORT}/api`);
  console.log(`\n📊 Demo accounts:`);
  console.log(`   Patient: patient@demo.com / patient123`);
  console.log(`   Admin:   admin@demo.com / admin123\n`);
});
