require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'change-this-secret';

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ===== DATABASE =====
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
});

// ===== GEMINI AI (New AQ. key format - Bearer auth) =====
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

async function getGeminiResponse(specialist, userMessage) {
  const prompts = {
    general: "You are a helpful, empathetic general health assistant. Provide clear, safe guidance in 2-4 sentences. Always recommend consulting a doctor for serious concerns.",
    derm: "You are a dermatology assistant. Help users understand skin conditions in 2-4 sentences. Always recommend seeing a dermatologist for diagnosis.",
    therapist: "You are a mental health support assistant. Be empathetic and supportive in 2-4 sentences. Provide crisis resources if self-harm is mentioned.",
    fitness: "You are a fitness and wellness coach. Provide encouraging, evidence-based advice in 2-4 sentences."
  };
  
  if (!GEMINI_API_KEY) {
    return "AI service is not configured. Please contact support.";
  }
  
  try {
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${GEMINI_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `${prompts[specialist] || prompts.general}\n\nUser: ${userMessage}` }] }],
        generationConfig: { temperature: 0.7, maxOutputTokens: 300 }
      })
    });
    
    const data = await response.json();
    if (data.error) {
      console.error('Gemini error:', data.error);
      return "I'm having trouble connecting to the AI. Please try again in a moment.";
    }
    
    const reply = data.candidates?.[0]?.content?.parts?.[0]?.text;
    return reply ? reply.trim() : "I'm here to help. Could you tell me more?";
  } catch (error) {
    console.error('Gemini error:', error);
    return "I'm having trouble connecting. Please try again.";
  }
}

// ===== EMAIL =====
const RESEND_API_KEY = process.env.RESEND_API_KEY;

async function sendEmail(to, subject, html) {
  if (!RESEND_API_KEY) return { skipped: true };
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${RESEND_API_KEY}`
      },
      body: JSON.stringify({ from: 'MedScale <onboarding@resend.dev>', to: [to], subject, html })
    });
    return await res.json();
  } catch (e) {
    console.error('Email error:', e);
    return { error: e.message };
  }
}

// ===== DATABASE INIT =====
async function initDatabase() {
  try {
    const client = await pool.connect();
    console.log('✅ Connected to Neon PostgreSQL!');
    
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY, name TEXT, email TEXT UNIQUE, password TEXT,
        dob TEXT, sex TEXT, age INTEGER, blood_group TEXT, allergies TEXT,
        conditions TEXT, role TEXT DEFAULT 'patient', phone TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS checkins (
        id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id),
        flow_type TEXT, answers JSONB, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS medications (
        id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id),
        name TEXT, dosage TEXT, frequency TEXT, status TEXT DEFAULT 'pending',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS medication_logs (
        id SERIAL PRIMARY KEY, medication_id INTEGER REFERENCES medications(id),
        status TEXT, logged_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS vitals (
        id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id),
        bp TEXT, hr INTEGER, temp REAL, weight REAL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS chat_messages (
        id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id),
        specialist_id TEXT, role TEXT, content TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS reminders (
        id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id),
        type TEXT, title TEXT, reminder_time TIMESTAMP,
        notified BOOLEAN DEFAULT false, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS doctor_applications (
        id SERIAL PRIMARY KEY, name TEXT, email TEXT UNIQUE, phone TEXT,
        medical_license TEXT, specialization TEXT, experience INTEGER,
        education TEXT, bio TEXT, status TEXT DEFAULT 'pending',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS consultations (
        id SERIAL PRIMARY KEY, patient_id INTEGER REFERENCES users(id),
        doctor_id INTEGER REFERENCES users(id), appointment_time TIMESTAMP,
        type TEXT DEFAULT 'video', status TEXT DEFAULT 'scheduled',
        reason TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    
    // Seed demo users
    const adminHash = await bcrypt.hash('admin123', 10);
    const patientHash = await bcrypt.hash('patient123', 10);
    const doctorHash = await bcrypt.hash('doctor123', 10);
    
    await client.query(`
      INSERT INTO users (name, email, password, role) VALUES
        ('Admin User', 'admin@medscale.health', $1, 'admin'),
        ('Patient User', 'patient@demo.com', $2, 'patient'),
        ('Dr. Sarah Chen', 'doctor@demo.com', $3, 'doctor')
      ON CONFLICT (email) DO NOTHING
    `, [adminHash, patientHash, doctorHash]);
    
    client.release();
    console.log('✅ Database initialized!');
  } catch (err) {
    console.error('❌ Database error:', err);
  }
}

// ===== AUTH MIDDLEWARE =====
function auth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Token required' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (e) {
    res.status(403).json({ error: 'Invalid token' });
  }
}

// ===== AUTH ROUTES =====
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password, role = 'patient' } = req.body;
    if (!name || !email || !password) return res.status(400).json({ error: 'All fields required' });
    const hash = await bcrypt.hash(password, 10);
    const { rows } = await pool.query(
      'INSERT INTO users (name, email, password, role) VALUES ($1, $2, $3, $4) RETURNING id, name, email, role',
      [name, email, hash, role]
    );
    const user = rows[0];
    const token = jwt.sign({ id: user.id, email: user.email, role: user.role, name: user.name }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user });
  } catch (e) {
    res.status(400).json({ error: e.message.includes('duplicate') ? 'Email already registered' : e.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
    const user = rows[0];
    if (!user || !await bcrypt.compare(password, user.password)) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    const token = jwt.sign({ id: user.id, email: user.email, role: user.role, name: user.name }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role } });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/auth/me', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT id, name, email, role, dob, sex, age, blood_group, allergies, conditions FROM users WHERE id = $1', [req.user.id]);
  res.json(rows[0]);
});

// ===== CHECKINS =====
app.get('/api/checkins', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM checkins WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50', [req.user.id]);
  res.json(rows);
});

app.post('/api/checkins', auth, async (req, res) => {
  const { flow_type, answers } = req.body;
  const { rows } = await pool.query(
    'INSERT INTO checkins (user_id, flow_type, answers) VALUES ($1, $2, $3) RETURNING *',
    [req.user.id, flow_type, answers || {}]
  );
  res.status(201).json(rows[0]);
});

// ===== MEDICATIONS =====
app.get('/api/medications', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM medications WHERE user_id = $1 ORDER BY created_at DESC', [req.user.id]);
  res.json(rows);
});

app.post('/api/medications', auth, async (req, res) => {
  const { name, dosage, frequency } = req.body;
  const { rows } = await pool.query(
    'INSERT INTO medications (user_id, name, dosage, frequency) VALUES ($1, $2, $3, $4) RETURNING *',
    [req.user.id, name, dosage, frequency || 'Daily']
  );
  res.status(201).json(rows[0]);
});

app.post('/api/medications/:id/log', auth, async (req, res) => {
  const { status } = req.body;
  await pool.query('INSERT INTO medication_logs (medication_id, status) VALUES ($1, $2)', [req.params.id, status]);
  await pool.query('UPDATE medications SET status = $1 WHERE id = $2 AND user_id = $3', [status, req.params.id, req.user.id]);
  res.json({ success: true });
});

// ===== VITALS =====
app.get('/api/vitals', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM vitals WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50', [req.user.id]);
  res.json(rows);
});

app.post('/api/vitals', auth, async (req, res) => {
  const { bp, hr, temp, weight } = req.body;
  const { rows } = await pool.query(
    'INSERT INTO vitals (user_id, bp, hr, temp, weight) VALUES ($1, $2, $3, $4, $5) RETURNING *',
    [req.user.id, bp, hr, temp, weight]
  );
  res.status(201).json(rows[0]);
});

// ===== CHAT WITH REAL GEMINI AI =====
app.post('/api/chat', auth, async (req, res) => {
  try {
    const { specialist_id, content } = req.body;
    if (!content) return res.status(400).json({ error: 'Content required' });
    
    // Emergency detection
    const text = content.toLowerCase();
    if (/(chest pain|trouble breathing|severe bleeding|suicide|kill myself|end my life)/i.test(text)) {
      const emergencyReply = "💙 I am concerned about what you shared. Please reach out immediately:\n\n📞 988 Suicide & Crisis Lifeline: Call/text 988\n📱 Crisis Text Line: Text HOME to 741741\n🚨 Emergency: Call 911 or your local emergency number\n\nPlease seek help right away.";
      await pool.query('INSERT INTO chat_messages (user_id, specialist_id, role, content) VALUES ($1, $2, $3, $4)', [req.user.id, specialist_id, 'user', content]);
      await pool.query('INSERT INTO chat_messages (user_id, specialist_id, role, content) VALUES ($1, $2, $3, $4)', [req.user.id, specialist_id, 'ai', emergencyReply]);
      return res.json({ reply: emergencyReply });
    }
    
    const reply = await getGeminiResponse(specialist_id, content);
    await pool.query('INSERT INTO chat_messages (user_id, specialist_id, role, content) VALUES ($1, $2, $3, $4)', [req.user.id, specialist_id, 'user', content]);
    await pool.query('INSERT INTO chat_messages (user_id, specialist_id, role, content) VALUES ($1, $2, $3, $4)', [req.user.id, specialist_id, 'ai', reply]);
    res.json({ reply });
  } catch (e) {
    console.error('Chat error:', e);
    res.status(500).json({ error: e.message });
  }
});

// ===== REMINDERS =====
app.get('/api/reminders', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM reminders WHERE user_id = $1 ORDER BY reminder_time', [req.user.id]);
  res.json(rows);
});

app.post('/api/reminders', auth, async (req, res) => {
  const { type, title, reminder_time } = req.body;
  const { rows } = await pool.query(
    'INSERT INTO reminders (user_id, type, title, reminder_time) VALUES ($1, $2, $3, $4) RETURNING *',
    [req.user.id, type, title, reminder_time]
  );
  res.status(201).json(rows[0]);
});

app.delete('/api/reminders/:id', auth, async (req, res) => {
  await pool.query('DELETE FROM reminders WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
  res.json({ success: true });
});

// ===== DOCTORS LIST =====
app.get('/api/doctors', auth, async (req, res) => {
  const { rows } = await pool.query("SELECT id, name, email FROM users WHERE role = 'doctor'");
  res.json(rows);
});

// ===== CONSULTATIONS =====
app.get('/api/consultations', auth, async (req, res) => {
  let query;
  if (req.user.role === 'doctor') {
    query = 'SELECT c.*, u.name as patient_name, u.email as patient_email FROM consultations c JOIN users u ON c.patient_id = u.id WHERE c.doctor_id = $1 ORDER BY appointment_time DESC';
  } else {
    query = 'SELECT c.*, u.name as doctor_name, u.email as doctor_email FROM consultations c JOIN users u ON c.doctor_id = u.id WHERE c.patient_id = $1 ORDER BY appointment_time DESC';
  }
  const { rows } = await pool.query(query, [req.user.id]);
  res.json(rows);
});

app.post('/api/consultations', auth, async (req, res) => {
  const { doctor_id, appointment_time, type, reason } = req.body;
  const patient_id = req.user.role === 'patient' ? req.user.id : req.body.patient_id;
  const { rows } = await pool.query(
    'INSERT INTO consultations (patient_id, doctor_id, appointment_time, type, reason) VALUES ($1, $2, $3, $4, $5) RETURNING *',
    [patient_id, doctor_id, appointment_time, type || 'video', reason]
  );
  res.status(201).json(rows[0]);
});

// ===== DOCTOR APPLICATIONS =====
app.post('/api/doctor/apply', async (req, res) => {
  try {
    const { name, email, phone, medical_license, specialization, experience, education, bio } = req.body;
    const { rows } = await pool.query(
      'INSERT INTO doctor_applications (name, email, phone, medical_license, specialization, experience, education, bio) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *',
      [name, email, phone, medical_license, specialization, experience, education, bio]
    );
    res.status(201).json(rows[0]);
  } catch (e) {
    res.status(400).json({ error: e.message.includes('duplicate') ? 'Email already applied' : e.message });
  }
});

app.get('/api/doctor/applications', auth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const { rows } = await pool.query('SELECT * FROM doctor_applications ORDER BY created_at DESC');
  res.json(rows);
});

app.put('/api/doctor/applications/:id', auth, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const { status } = req.body;
  await pool.query('UPDATE doctor_applications SET status = $1 WHERE id = $2', [status, req.params.id]);
  res.json({ success: true });
});

// ===== CLINICIAN DASHBOARD =====
app.get('/api/clinician/patients', auth, async (req, res) => {
  if (req.user.role !== 'doctor' && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Doctors only' });
  }
  const { rows } = await pool.query(`
    SELECT u.id, u.name, u.email, u.blood_group, u.age,
      (SELECT COUNT(*) FROM checkins WHERE user_id = u.id)::int as checkin_count,
      (SELECT COUNT(*) FROM medications WHERE user_id = u.id)::int as med_count,
      (SELECT COUNT(*) FROM consultations WHERE patient_id = u.id)::int as consult_count
    FROM users u WHERE u.role = 'patient'
    ORDER BY u.created_at DESC
  `);
  res.json(rows);
});

app.get('/api/clinician/patient/:id', auth, async (req, res) => {
  if (req.user.role !== 'doctor' && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Doctors only' });
  }
  const { rows: userRows } = await pool.query('SELECT id, name, email, dob, sex, age, blood_group, allergies, conditions FROM users WHERE id = $1', [req.params.id]);
  const { rows: checkins } = await pool.query('SELECT * FROM checkins WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10', [req.params.id]);
  const { rows: meds } = await pool.query('SELECT * FROM medications WHERE user_id = $1 ORDER BY created_at DESC', [req.params.id]);
  const { rows: vitals } = await pool.query('SELECT * FROM vitals WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10', [req.params.id]);
  const { rows: consults } = await pool.query('SELECT * FROM consultations WHERE patient_id = $1 ORDER BY appointment_time DESC LIMIT 5', [req.params.id]);
  res.json({ user: userRows[0], checkins, meds, vitals, consultations: consults });
});

// ===== PROFILE UPDATE =====
app.put('/api/profile', auth, async (req, res) => {
  const { name, dob, sex, age, blood_group, allergies, conditions } = req.body;
  const { rows } = await pool.query(
    'UPDATE users SET name=$1, dob=$2, sex=$3, age=$4, blood_group=$5, allergies=$6, conditions=$7 WHERE id=$8 RETURNING id, name, email, role, dob, sex, age, blood_group, allergies, conditions',
    [name, dob, sex, age, blood_group, allergies, conditions, req.user.id]
  );
  res.json(rows[0]);
});

// ===== CATCH ALL =====
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

// ===== START =====
initDatabase().then(() => {
  app.listen(PORT, () => {
    console.log(`\n🏥 MedScale Platform`);
    console.log(`🚀 Running on port ${PORT}`);
    console.log(`💡 Connected to Neon PostgreSQL`);
    console.log(`🤖 Gemini AI Active\n`);
  });
});
