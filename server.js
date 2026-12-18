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

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
});

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/gemini-pro:generateContent?key=${GEMINI_API_KEY}`;
const RESEND_API_KEY = process.env.RESEND_API_KEY;

async function getGeminiResponse(specialist, userMessage) {
  const prompts = {
    general: "You are a helpful general health assistant. Provide clear, empathetic guidance. Always recommend consulting a doctor for serious concerns.",
    derm: "You are a dermatology assistant. Help understand skin conditions but always recommend seeing a dermatologist.",
    therapist: "You are a mental health support assistant. Be empathetic and supportive. Provide crisis resources if self-harm is mentioned.",
    fitness: "You are a fitness coach. Provide encouraging, evidence-based advice."
  };
  try {
    const response = await fetch(GEMINI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `${prompts[specialist] || prompts.general}\nUser: ${userMessage}\nRespond in 2-4 sentences.` }] }]
      })
    });
    const data = await response.json();
    return data.candidates?.[0]?.content?.parts?.[0]?.text || "I'm here to help.";
  } catch (error) {
    return "I'm having trouble connecting. Please try again.";
  }
}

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
        flagged BOOLEAN DEFAULT false, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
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

    const adminHash = await bcrypt.hash('admin123', 10);
    const patientHash = await bcrypt.hash('patient123', 10);
    const doctorHash = await bcrypt.hash('doctor123', 10);
    
    await client.query(`
      INSERT INTO users (name, email, password, role) 
      VALUES 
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

// AUTH ROUTES
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password, role = 'patient' } = req.body;
    const hash = await bcrypt.hash(password, 10);
    const { rows } = await pool.query(
      'INSERT INTO users (name, email, password, role) VALUES ($1, $2, $3, $4) RETURNING id, email, role',
      [name, email, hash, role]
    );
    const token = jwt.sign({ id: rows[0].id, email: rows[0].email, role: rows[0].role }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: rows[0] });
  } catch (e) {
    res.status(400).json({ error: e.message });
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
    const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role } });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/auth/me', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT id, name, email, role, dob, sex, age, blood_group, allergies, conditions FROM users WHERE id = $1', [req.user.id]);
  res.json(rows[0]);
});

// CHECKINS
app.get('/api/checkins', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM checkins WHERE user_id = $1 ORDER BY created_at DESC', [req.user.id]);
  res.json(rows);
});

app.post('/api/checkins', auth, async (req, res) => {
  const { flow_type, answers } = req.body;
  const { rows } = await pool.query(
    'INSERT INTO checkins (user_id, flow_type, answers) VALUES ($1, $2, $3) RETURNING id',
    [req.user.id, flow_type, answers]
  );
  res.status(201).json({ id: rows[0].id });
});

// MEDICATIONS
app.get('/api/medications', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM medications WHERE user_id = $1 ORDER BY created_at DESC', [req.user.id]);
  res.json(rows);
});

app.post('/api/medications', auth, async (req, res) => {
  const { name, dosage, frequency } = req.body;
  const { rows } = await pool.query(
    'INSERT INTO medications (user_id, name, dosage, frequency) VALUES ($1, $2, $3, $4) RETURNING id',
    [req.user.id, name, dosage, frequency]
  );
  res.status(201).json({ id: rows[0].id });
});

app.post('/api/medications/:id/log', auth, async (req, res) => {
  const { status } = req.body;
  await pool.query('INSERT INTO medication_logs (medication_id, status) VALUES ($1, $2)', [req.params.id, status]);
  await pool.query('UPDATE medications SET status = $1 WHERE id = $2', [status, req.params.id]);
  res.json({ success: true });
});

// VITALS
app.get('/api/vitals', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM vitals WHERE user_id = $1 ORDER BY created_at DESC', [req.user.id]);
  res.json(rows);
});

app.post('/api/vitals', auth, async (req, res) => {
  const { bp, hr, temp, weight } = req.body;
  const { rows } = await pool.query(
    'INSERT INTO vitals (user_id, bp, hr, temp, weight) VALUES ($1, $2, $3, $4, $5) RETURNING id',
    [req.user.id, bp, hr, temp, weight]
  );
  res.status(201).json({ id: rows[0].id });
});

// CHAT WITH GEMINI AI
app.post('/api/chat', auth, async (req, res) => {
  try {
    const { specialist_id, content } = req.body;
    const reply = await getGeminiResponse(specialist_id, content);
    await pool.query('INSERT INTO chat_messages (user_id, specialist_id, role, content) VALUES ($1, $2, $3, $4)', [req.user.id, specialist_id, 'user', content]);
    await pool.query('INSERT INTO chat_messages (user_id, specialist_id, role, content) VALUES ($1, $2, $3, $4)', [req.user.id, specialist_id, 'ai', reply]);
    res.json({ reply });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// REMINDERS
app.get('/api/reminders', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM reminders WHERE user_id = $1 ORDER BY reminder_time', [req.user.id]);
  res.json(rows);
});

app.post('/api/reminders', auth, async (req, res) => {
  const { type, title, reminder_time } = req.body;
  const { rows } = await pool.query(
    'INSERT INTO reminders (user_id, type, title, reminder_time) VALUES ($1, $2, $3, $4) RETURNING id',
    [req.user.id, type, title, reminder_time]
  );
  res.status(201).json({ id: rows[0].id });
});

app.delete('/api/reminders/:id', auth, async (req, res) => {
  await pool.query('DELETE FROM reminders WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
  res.json({ success: true });
});

// DOCTOR APPLICATIONS
app.post('/api/doctor/apply', async (req, res) => {
  try {
    const { name, email, phone, medical_license, specialization, experience, education, bio } = req.body;
    const { rows } = await pool.query(
      'INSERT INTO doctor_applications (name, email, phone, medical_license, specialization, experience, education, bio) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id',
      [name, email, phone, medical_license, specialization, experience, education, bio]
    );
    res.status(201).json({ id: rows[0].id });
  } catch (e) {
    res.status(400).json({ error: e.message });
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

// CONSULTATIONS
app.get('/api/consultations', auth, async (req, res) => {
  const query = req.user.role === 'doctor' 
    ? 'SELECT c.*, u.name as patient_name FROM consultations c JOIN users u ON c.patient_id = u.id WHERE c.doctor_id = $1 ORDER BY appointment_time DESC'
    : 'SELECT c.*, u.name as doctor_name FROM consultations c JOIN users u ON c.doctor_id = u.id WHERE c.patient_id = $1 ORDER BY appointment_time DESC';
  const { rows } = await pool.query(query, [req.user.id]);
  res.json(rows);
});

app.post('/api/consultations', auth, async (req, res) => {
  const { doctor_id, appointment_time, type, reason } = req.body;
  const patient_id = req.user.role === 'patient' ? req.user.id : req.body.patient_id;
  const { rows } = await pool.query(
    'INSERT INTO consultations (patient_id, doctor_id, appointment_time, type, reason) VALUES ($1, $2, $3, $4, $5) RETURNING id',
    [patient_id, doctor_id, appointment_time, type, reason]
  );
  res.status(201).json({ id: rows[0].id });
});

app.get('/api/doctors', auth, async (req, res) => {
  const { rows } = await pool.query("SELECT id, name, email FROM users WHERE role = 'doctor'");
  res.json(rows);
});

// CLINICIAN DASHBOARD
app.get('/api/clinician/patients', auth, async (req, res) => {
  if (req.user.role !== 'doctor' && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Doctors only' });
  }
  const { rows } = await pool.query(`
    SELECT u.id, u.name, u.email, u.blood_group, u.age,
      (SELECT COUNT(*) FROM checkins WHERE user_id = u.id) as checkin_count,
      (SELECT COUNT(*) FROM medications WHERE user_id = u.id) as med_count
    FROM users u WHERE u.role = 'patient'
    ORDER BY u.created_at DESC
  `);
  res.json(rows);
});

app.get('/api/clinician/patient/:id', auth, async (req, res) => {
  if (req.user.role !== 'doctor' && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Doctors only' });
  }
  const { rows: user } = await pool.query('SELECT id, name, email, dob, sex, age, blood_group, allergies, conditions FROM users WHERE id = $1', [req.params.id]);
  const { rows: checkins } = await pool.query('SELECT * FROM checkins WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10', [req.params.id]);
  const { rows: meds } = await pool.query('SELECT * FROM medications WHERE user_id = $1 ORDER BY created_at DESC', [req.params.id]);
  const { rows: vitals } = await pool.query('SELECT * FROM vitals WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10', [req.params.id]);
  res.json({ user: user[0], checkins, meds, vitals });
});

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

initDatabase().then(() => {
  app.listen(PORT, () => {
    console.log(`\n🏥 MedScale Platform`);
    console.log(`🚀 Running on port ${PORT}`);
    console.log(`💡 Connected to Neon PostgreSQL\n`);
  });
});
