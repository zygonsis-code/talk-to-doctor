
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');
const path = require('path');
const fs = require('fs');
const multer = require('multer');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'change-this-to-a-random-secret';

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// File upload setup
if (!fs.existsSync('./uploads')) fs.mkdirSync('./uploads', { recursive: true });
const upload = multer({
  storage: multer.diskStorage({
    destination: './uploads',
    filename: (req, file, cb) => cb(null, Date.now() + '-' + file.originalname)
  }),
  limits: { fileSize: 5 * 1024 * 1024 }
});
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Neon PostgreSQL Pool
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
});

// Gemini AI Integration
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/gemini-pro:generateContent?key=${GEMINI_API_KEY}`;

async function getGeminiResponse(specialist, userMessage) {
  const specialistPrompts = {
    general: "You are a helpful general health assistant. Provide clear, empathetic, and safe health guidance. Always remind users to consult a doctor for serious concerns.",
    derm: "You are a dermatology assistant. Help users understand skin conditions, but always recommend seeing a dermatologist for diagnosis. Be cautious and never diagnose.",
    therapist: "You are a mental health support assistant. Be empathetic, supportive, and non-judgmental. Always provide crisis resources if the user mentions self-harm or severe distress.",
    fitness: "You are a fitness and wellness coach. Provide encouraging, evidence-based advice about exercise, nutrition, and healthy habits. Be realistic and safe."
  };

  const systemPrompt = specialistPrompts[specialist] || specialistPrompts.general;
  
  try {
    const response = await fetch(GEMINI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{
          parts: [{
            text: `${systemPrompt}\n\nUser message: ${userMessage}\n\nProvide a helpful, concise response (2-3 sentences max).`
          }]
        }]
      })
    });

    const data = await response.json();
    if (data.candidates && data.candidates[0]?.content?.parts[0]?.text) {
      return data.candidates[0].content.parts[0].text;
    }
    return "I'm here to help. Could you tell me more about what you're experiencing?";
  } catch (error) {
    console.error('Gemini API error:', error);
    return "I'm having trouble connecting right now. Please try again in a moment, or reach out to a healthcare professional if this is urgent.";
  }
}

// Initialize Database Tables
async function initDatabase() {
  try {
    const client = await pool.connect();
    console.log('✅ Connected to Neon PostgreSQL!');
    
    const createTables = `
      CREATE TABLE IF NOT EXISTS users (id SERIAL PRIMARY KEY, name TEXT, email TEXT UNIQUE, password TEXT, dob TEXT, sex TEXT, age INTEGER, blood_group TEXT, allergies TEXT, conditions TEXT, role TEXT DEFAULT 'patient', share_with_clinician BOOLEAN DEFAULT false, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE IF NOT EXISTS medical_profiles (id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id), height REAL, weight REAL, pcp_name TEXT, pcp_phone TEXT, insurance_provider TEXT, insurance_id TEXT, emergency_contact TEXT);
      CREATE TABLE IF NOT EXISTS chat_messages (id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id), specialist_id TEXT, role TEXT, content TEXT, flagged BOOLEAN DEFAULT false, triage_level TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE IF NOT EXISTS checkins (id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id), flow_type TEXT, mood INTEGER, symptoms TEXT, severity INTEGER, notes TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE IF NOT EXISTS medications (id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id), name TEXT, dosage TEXT, frequency TEXT, status TEXT DEFAULT 'pending', prescriber TEXT, notes TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE IF NOT EXISTS medication_logs (id SERIAL PRIMARY KEY, medication_id INTEGER REFERENCES medications(id), status TEXT, logged_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE IF NOT EXISTS vitals (id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id), bp TEXT, hr INTEGER, temp REAL, weight REAL, sugar INTEGER, oxygen INTEGER, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE IF NOT EXISTS goals (id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id), name TEXT, target INTEGER, unit TEXT, current INTEGER DEFAULT 0, streak INTEGER DEFAULT 0, last_updated DATE, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE IF NOT EXISTS family_members (id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id), name TEXT, relation TEXT, dob TEXT, allergies TEXT, conditions TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE IF NOT EXISTS reminders (id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id), type TEXT, title TEXT, reminder_time TIMESTAMP, notified BOOLEAN DEFAULT false, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE IF NOT EXISTS feedback (id SERIAL PRIMARY KEY, user_id INTEGER, type TEXT, message TEXT, email TEXT, status TEXT DEFAULT 'new', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE IF NOT EXISTS audit_logs (id SERIAL PRIMARY KEY, user_id TEXT, category TEXT, action TEXT, details TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE IF NOT EXISTS health_tips (id SERIAL PRIMARY KEY, tip_text TEXT, category TEXT);
    `;
    await client.query(createTables);

    // Seed demo users securely
    const adminHash = await bcrypt.hash('admin123', 10);
    const patientHash = await bcrypt.hash('patient123', 10);
    await client.query(`
      INSERT INTO users (name, email, password, dob, sex, age, blood_group, role) 
      VALUES ('Alex Morgan', 'alex@medscale.health', $1, '1995-01-15', 'Female', 31, 'O+', 'admin'),
             ('Patient User', 'patient@demo.com', $2, '1995-08-20', 'Female', 29, 'A+', 'patient')
      ON CONFLICT (email) DO NOTHING
    `, [adminHash, patientHash]);

    // Seed health tips
    const tipCount = await client.query('SELECT COUNT(*) as count FROM health_tips');
    if (parseInt(tipCount.rows[0].count) === 0) {
      await client.query(`
        INSERT INTO health_tips (tip_text, category) VALUES 
        ('Pairing hydration reminders with morning vitals improves BP consistency.', 'hydration'),
        ('Aim for 7-9 hours of sleep for optimal immune function.', 'sleep'),
        ('Regular 30-minute walks can reduce heart disease risk by 35%.', 'fitness'),
        ('Deep breathing for 5 minutes reduces cortisol levels significantly.', 'mental'),
        ('Track your medications daily - adherence improves outcomes by 50%.', 'meds')
      `);
    }

    client.release();
    console.log('✅ Database tables initialized and demo users created!');
  } catch (err) {
    console.error('❌ Database initialization error:', err);
  }
}

async function dbQuery(text, params) {
  const res = await pool.query(text, params);
  return res;
}

function logAudit(userId, category, action, details = '') {
  dbQuery('INSERT INTO audit_logs (user_id, category, action, details) VALUES ($1, $2, $3, $4)', [userId, category, action, details]);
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

// --- CORE ROUTES ---
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const { rows } = await dbQuery('SELECT * FROM users WHERE email = $1', [email]);
    const user = rows[0];
    if (!user || !await bcrypt.compare(password, user.password)) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
    logAudit(email, 'AUTH', 'Logged in');
    res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role, age: user.age, blood_group: user.blood_group } });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/auth/me', auth, async (req, res) => {
  try {
    const { rows } = await dbQuery('SELECT id, name, email, dob, sex, age, blood_group, allergies, conditions, role, share_with_clinician, created_at FROM users WHERE id = $1', [req.user.id]);
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/checkins', auth, async (req, res) => {
  try {
    const { rows } = await dbQuery('SELECT * FROM checkins WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100', [req.user.id]);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/checkins', auth, async (req, res) => {
  try {
    const { flow_type, mood, symptoms, severity, notes } = req.body;
    const { rows } = await dbQuery('INSERT INTO checkins (user_id, flow_type, mood, symptoms, severity, notes) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [req.user.id, flow_type, mood, symptoms, severity, notes]);
    logAudit(req.user.email, 'CHECKIN', `Completed ${flow_type} flow`);
    res.status(201).json({ id: rows[0].id });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/medications', auth, async (req, res) => {
  try {
    const { rows: meds } = await dbQuery('SELECT * FROM medications WHERE user_id = $1 ORDER BY created_at DESC', [req.user.id]);
    const medsWithLogs = await Promise.all(meds.map(async (m) => {
      const { rows: logs } = await dbQuery('SELECT * FROM medication_logs WHERE medication_id = $1 ORDER BY logged_at DESC', [m.id]);
      return { ...m, logs };
    }));
    res.json(medsWithLogs);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/medications', auth, async (req, res) => {
  try {
    const { name, dosage, frequency, notes, prescriber } = req.body;
    const { rows } = await dbQuery('INSERT INTO medications (user_id, name, dosage, frequency, notes, prescriber) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [req.user.id, name, dosage, frequency, notes, prescriber]);
    res.status(201).json({ id: rows[0].id });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.put('/api/medications/:id/status', auth, async (req, res) => {
  try {
    const { status } = req.body;
    await dbQuery('UPDATE medications SET status = $1 WHERE id = $2 AND user_id = $3', [status, req.params.id, req.user.id]);
    await dbQuery('INSERT INTO medication_logs (medication_id, status) VALUES ($1, $2)', [req.params.id, status]);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/vitals', auth, async (req, res) => {
  try {
    const { rows } = await dbQuery('SELECT * FROM vitals WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100', [req.user.id]);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/vitals', auth, async (req, res) => {
  try {
    const { bp, hr, temp, weight, sugar, oxygen } = req.body;
    const { rows } = await dbQuery('INSERT INTO vitals (user_id, bp, hr, temp, weight, sugar, oxygen) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id', [req.user.id, bp, hr, temp, weight, sugar, oxygen]);
    res.status(201).json({ id: rows[0].id });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/tips/daily', auth, async (req, res) => {
  try {
    const { rows } = await dbQuery('SELECT * FROM health_tips');
    if (rows.length === 0) return res.json({ tip_text: 'Stay hydrated and get enough sleep!' });
    res.json(rows[new Date().getDate() % rows.length]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// --- AI-POWERED CHAT ENDPOINT ---
app.post('/api/chat', auth, async (req, res) => {
  try {
    const { doctorId, messages, save } = req.body;
    const lastUserMsg = messages.filter(m => m.role === 'user').pop();
    if (!lastUserMsg) return res.status(400).json({ error: 'No user message' });

    const text = lastUserMsg.content.toLowerCase();
    let reply;
    
    // Emergency detection (always check this first)
    if (/(chest pain|trouble breathing|severe bleeding|suicide|kill myself|end my life)/i.test(text)) {
      reply = "💙 I am concerned about what you shared. You are not alone. Please reach out immediately:\n\n📞 988 Suicide & Crisis Lifeline: Call/text 988\n📱 Crisis Text Line: Text HOME to 741741\n🚨 Emergency: Call 911 or your local emergency number\n\nPlease seek help right away.";
      if (save) logAudit(req.user.email, 'CHAT', 'Danger phrase detected', doctorId);
    } else {
      // Use Gemini AI for intelligent responses
      reply = await getGeminiResponse(doctorId, lastUserMsg.content);
    }

    if (save) {
      await dbQuery('INSERT INTO chat_messages (user_id, specialist_id, role, content, flagged) VALUES ($1, $2, $3, $4, $5)', [req.user.id, doctorId, 'user', lastUserMsg.content, /(chest pain|suicide|kill myself)/i.test(text)]);
      await dbQuery('INSERT INTO chat_messages (user_id, specialist_id, role, content) VALUES ($1, $2, $3, $4)', [req.user.id, doctorId, 'ai', reply]);
    }
    res.json({ reply });
  } catch (e) { 
    console.error('Chat error:', e);
    res.status(500).json({ error: e.message }); 
  }
});

app.get('/api/health', (req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

initDatabase().then(() => {
  app.listen(PORT, () => {
    console.log(`\n🏥 MedScale Unified Platform`);
    console.log(`🚀 Running on port ${PORT}`);
    console.log(`💡 Connected to Neon PostgreSQL`);
    console.log(`🤖 Gemini AI Integration Active\n`);
  });
});
