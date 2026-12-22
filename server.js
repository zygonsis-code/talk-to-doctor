require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const path = require('path');
const { clerkMiddleware, requireAuth } = require('@clerk/express');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ===== CLERK MIDDLEWARE =====
// This must be added before any protected routes
app.use(clerkMiddleware());

// ===== DATABASE =====
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
});

// ===== SMART LOCAL AI =====
async function getSmartResponse(specialist, userMessage) {
  const text = userMessage.toLowerCase();
  const responses = {
    general: [
      { keywords: ['headache', 'head', 'pain', 'migraine'], reply: "I'm sorry to hear you're experiencing a headache. Make sure you're staying hydrated and resting in a quiet, dark room. If it's severe, persistent, or accompanied by vision changes, please consult a doctor." },
      { keywords: ['fever', 'hot', 'temperature', 'chills'], reply: "A fever is your body's way of fighting off an infection. Rest, drink plenty of fluids, and consider over-the-counter fever reducers. If it exceeds 103°F (39.4°C) or lasts more than 3 days, seek medical attention." }
    ],
    derm: [
      { keywords: ['rash', 'itch', 'red', 'bump', 'skin'], reply: "Skin rashes can be triggered by allergies, irritants, or infections. Avoid scratching, keep the area clean and dry, and consider a cool compress. If it spreads or blisters, see a dermatologist." }
    ],
    therapist: [
      { keywords: ['stress', 'anxious', 'worried', 'overwhelmed'], reply: "It's completely normal to feel stressed or anxious sometimes. Try taking a few deep, slow breaths. Grounding techniques, like naming 5 things you can see, can also help bring you back to the present moment." }
    ],
    fitness: [
      { keywords: ['weight', 'lose', 'diet', 'nutrition'], reply: "Healthy weight management is about sustainable habits. Focus on whole foods, lean proteins, and plenty of vegetables, paired with regular movement you enjoy." }
    ]
  };
  const category = responses[specialist] || responses.general;
  for (const item of category) {
    if (item.keywords.some(k => text.includes(k))) return item.reply;
  }
  return "Thank you for sharing. For any persistent or severe symptoms, it's always best to consult with a healthcare professional.";
}

// ===== DATABASE INIT =====
async function initDatabase() {
  try {
    const client = await pool.connect();
    console.log('✅ Connected to Neon PostgreSQL!');
    
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY, 
        clerk_id TEXT UNIQUE, 
        name TEXT, 
        email TEXT UNIQUE, 
        dob TEXT, 
        sex TEXT, 
        age INTEGER, 
        blood_group TEXT, 
        allergies TEXT, 
        conditions TEXT, 
        role TEXT DEFAULT 'patient', 
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS checkins (
        id SERIAL PRIMARY KEY, user_id TEXT REFERENCES users(clerk_id),
        flow_type TEXT, answers JSONB, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS medications (
        id SERIAL PRIMARY KEY, user_id TEXT REFERENCES users(clerk_id),
        name TEXT, dosage TEXT, frequency TEXT, status TEXT DEFAULT 'pending',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS medication_logs (
        id SERIAL PRIMARY KEY, medication_id INTEGER REFERENCES medications(id),
        status TEXT, logged_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS vitals (
        id SERIAL PRIMARY KEY, user_id TEXT REFERENCES users(clerk_id),
        bp TEXT, hr INTEGER, temp REAL, weight REAL, sugar INTEGER,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS chat_messages (
        id SERIAL PRIMARY KEY, user_id TEXT REFERENCES users(clerk_id),
        specialist_id TEXT, role TEXT, content TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS reminders (
        id SERIAL PRIMARY KEY, user_id TEXT REFERENCES users(clerk_id),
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
        id SERIAL PRIMARY KEY, patient_id TEXT REFERENCES users(clerk_id),
        doctor_id TEXT REFERENCES users(clerk_id), appointment_time TIMESTAMP,
        type TEXT DEFAULT 'video', status TEXT DEFAULT 'scheduled',
        reason TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    client.release();
    console.log('✅ Database tables initialized/updated for Clerk!');
  } catch (err) {
    console.error('❌ Database error:', err);
  }
}

// ===== HELPER: Get or Create User =====
async function getOrCreateUser(clerkId, email, name) {
  const { rows } = await pool.query(
    `INSERT INTO users (clerk_id, email, name, role) 
     VALUES ($1, $2, $3, 'patient') 
     ON CONFLICT (clerk_id) DO UPDATE SET email = EXCLUDED.email, name = EXCLUDED.name 
     RETURNING clerk_id as id, name, email, role`,
    [clerkId, email, name || 'User']
  );
  return rows[0];
}

// ===== ROUTES =====

// Sync user on first load
app.post('/api/auth/sync', requireAuth(), async (req, res) => {
  try {
    const user = await getOrCreateUser(req.auth.userId, req.auth.emailAddresses[0]?.emailAddress, req.auth.firstName + ' ' + req.auth.lastName);
    res.json({ user });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/auth/me', requireAuth(), async (req, res) => {
  try {
    const user = await getOrCreateUser(req.auth.userId, req.auth.emailAddresses[0]?.emailAddress, req.auth.firstName + ' ' + req.auth.lastName);
    res.json(user);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Checkins
app.get('/api/checkins', requireAuth(), async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM checkins WHERE user_id = $1 ORDER BY created_at DESC', [req.auth.userId]);
  res.json(rows);
});
app.post('/api/checkins', requireAuth(), async (req, res) => {
  const { flow_type, answers } = req.body;
  const { rows } = await pool.query('INSERT INTO checkins (user_id, flow_type, answers) VALUES ($1, $2, $3) RETURNING *', [req.auth.userId, flow_type, answers || {}]);
  res.status(201).json(rows[0]);
});

// Medications
app.get('/api/medications', requireAuth(), async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM medications WHERE user_id = $1 ORDER BY created_at DESC', [req.auth.userId]);
  res.json(rows);
});
app.post('/api/medications', requireAuth(), async (req, res) => {
  const { name, dosage, frequency } = req.body;
  const { rows } = await pool.query('INSERT INTO medications (user_id, name, dosage, frequency) VALUES ($1, $2, $3, $4) RETURNING *', [req.auth.userId, name, dosage, frequency || 'Daily']);
  res.status(201).json(rows[0]);
});
app.post('/api/medications/:id/log', requireAuth(), async (req, res) => {
  const { status } = req.body;
  await pool.query('INSERT INTO medication_logs (medication_id, status) VALUES ($1, $2)', [req.params.id, status]);
  await pool.query('UPDATE medications SET status = $1 WHERE id = $2', [status, req.params.id]);
  res.json({ success: true });
});

// Vitals
app.get('/api/vitals', requireAuth(), async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM vitals WHERE user_id = $1 ORDER BY created_at DESC', [req.auth.userId]);
  res.json(rows);
});
app.post('/api/vitals', requireAuth(), async (req, res) => {
  const { bp, hr, temp, weight, sugar } = req.body;
  const { rows } = await pool.query('INSERT INTO vitals (user_id, bp, hr, temp, weight, sugar) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *', [req.auth.userId, bp, hr, temp, weight, sugar]);
  res.status(201).json(rows[0]);
});

// Chat
app.post('/api/chat', requireAuth(), async (req, res) => {
  try {
    const { specialist_id, content } = req.body;
    if (/chest pain|suicide|kill myself|end my life/i.test(content)) {
      const reply = "⚠️ Danger detected. Please call emergency services (112 / 911) immediately.";
      await pool.query('INSERT INTO chat_messages (user_id, specialist_id, role, content) VALUES ($1, $2, $3, $4)', [req.auth.userId, specialist_id, 'ai', reply]);
      return res.json({ reply });
    }
    const reply = await getSmartResponse(specialist_id, content);
    await pool.query('INSERT INTO chat_messages (user_id, specialist_id, role, content) VALUES ($1, $2, $3, $4)', [req.auth.userId, specialist_id, 'user', content]);
    await pool.query('INSERT INTO chat_messages (user_id, specialist_id, role, content) VALUES ($1, $2, $3, $4)', [req.auth.userId, specialist_id, 'ai', reply]);
    res.json({ reply });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Reminders
app.get('/api/reminders', requireAuth(), async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM reminders WHERE user_id = $1 ORDER BY reminder_time', [req.auth.userId]);
  res.json(rows);
});
app.post('/api/reminders', requireAuth(), async (req, res) => {
  const { type, title, reminder_time } = req.body;
  const { rows } = await pool.query('INSERT INTO reminders (user_id, type, title, reminder_time) VALUES ($1, $2, $3, $4) RETURNING *', [req.auth.userId, type, title, reminder_time]);
  res.status(201).json(rows[0]);
});
app.delete('/api/reminders/:id', requireAuth(), async (req, res) => {
  await pool.query('DELETE FROM reminders WHERE id = $1 AND user_id = $2', [req.params.id, req.auth.userId]);
  res.json({ success: true });
});

// Doctors & Consultations
app.get('/api/doctors', requireAuth(), async (req, res) => {
  const { rows } = await pool.query("SELECT clerk_id as id, name, email FROM users WHERE role = 'doctor' OR role = 'admin'");
  res.json(rows);
});
app.get('/api/consultations', requireAuth(), async (req, res) => {
  const query = req.auth.sessionClaims?.metadata?.role === 'doctor' 
    ? 'SELECT c.*, u.name as patient_name FROM consultations c JOIN users u ON c.patient_id = u.clerk_id WHERE c.doctor_id = $1 ORDER BY appointment_time DESC'
    : 'SELECT c.*, u.name as doctor_name FROM consultations c JOIN users u ON c.doctor_id = u.clerk_id WHERE c.patient_id = $1 ORDER BY appointment_time DESC';
  const { rows } = await pool.query(query, [req.auth.userId]);
  res.json(rows);
});
app.post('/api/consultations', requireAuth(), async (req, res) => {
  const { doctor_id, appointment_time, type, reason } = req.body;
  const { rows } = await pool.query('INSERT INTO consultations (patient_id, doctor_id, appointment_time, type, reason) VALUES ($1, $2, $3, $4, $5) RETURNING *', [req.auth.userId, doctor_id, appointment_time, type || 'video', reason]);
  res.status(201).json(rows[0]);
});

// Doctor Applications (Public)
app.post('/api/doctor/apply', async (req, res) => {
  try {
    const { name, email, phone, medical_license, specialization, experience, education, bio } = req.body;
    const { rows } = await pool.query('INSERT INTO doctor_applications (name, email, phone, medical_license, specialization, experience, education, bio) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *', [name, email, phone, medical_license, specialization, experience, education, bio]);
    res.status(201).json(rows[0]);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});
app.get('/api/doctor/applications', requireAuth(), async (req, res) => {
  if (req.auth.sessionClaims?.metadata?.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const { rows } = await pool.query('SELECT * FROM doctor_applications ORDER BY created_at DESC');
  res.json(rows);
});
app.put('/api/doctor/applications/:id', requireAuth(), async (req, res) => {
  if (req.auth.sessionClaims?.metadata?.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  await pool.query('UPDATE doctor_applications SET status = $1 WHERE id = $2', [req.body.status, req.params.id]);
  res.json({ success: true });
});

// Clinician Dashboard
app.get('/api/clinician/patients', requireAuth(), async (req, res) => {
  if (req.auth.sessionClaims?.metadata?.role !== 'doctor' && req.auth.sessionClaims?.metadata?.role !== 'admin') return res.status(403).json({ error: 'Doctors only' });
  const { rows } = await pool.query(`
    SELECT clerk_id as id, name, email, blood_group, age,
      (SELECT COUNT(*) FROM checkins WHERE user_id = users.clerk_id)::int as checkin_count,
      (SELECT COUNT(*) FROM medications WHERE user_id = users.clerk_id)::int as med_count,
      (SELECT COUNT(*) FROM consultations WHERE patient_id = users.clerk_id)::int as consult_count
    FROM users WHERE role = 'patient' ORDER BY created_at DESC
  `);
  res.json(rows);
});
app.get('/api/clinician/patient/:id', requireAuth(), async (req, res) => {
  if (req.auth.sessionClaims?.metadata?.role !== 'doctor' && req.auth.sessionClaims?.metadata?.role !== 'admin') return res.status(403).json({ error: 'Doctors only' });
  const { rows: user } = await pool.query('SELECT clerk_id as id, name, email, dob, sex, age, blood_group, allergies, conditions FROM users WHERE clerk_id = $1', [req.params.id]);
  const { rows: checkins } = await pool.query('SELECT * FROM checkins WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10', [req.params.id]);
  const { rows: meds } = await pool.query('SELECT * FROM medications WHERE user_id = $1 ORDER BY created_at DESC', [req.params.id]);
  const { rows: vitals } = await pool.query('SELECT * FROM vitals WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10', [req.params.id]);
  res.json({ user: user[0], checkins, meds, vitals });
});

// Profile Update
app.put('/api/profile', requireAuth(), async (req, res) => {
  const { name, dob, sex, age, blood_group, allergies, conditions } = req.body;
  const { rows } = await pool.query(
    'UPDATE users SET name=$1, dob=$2, sex=$3, age=$4, blood_group=$5, allergies=$6, conditions=$7 WHERE clerk_id=$8 RETURNING *',
    [name, dob, sex, age, blood_group, allergies, conditions, req.auth.userId]
  );
  res.json(rows[0]);
});

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

initDatabase().then(() => {
  app.listen(PORT, () => {
    console.log(`\n🏥 MedScale Platform (Clerk Auth)`);
    console.log(`🚀 Running on port ${PORT}`);
    console.log(`💡 Connected to Neon PostgreSQL\n`);
  });
});
