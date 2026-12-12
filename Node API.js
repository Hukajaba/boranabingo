require('dotenv').config();
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const { db } = require('./firebase');

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use(express.static('public'));

/* ---------- Telegram initData validation ---------- */
function validateTelegram(initData) {
  if (!initData) return null;
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get('hash');
    params.delete('hash');
    const dataCheckString = [...params.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const secret = crypto
      .createHmac('sha256', 'WebAppData')
      .update(process.env.BOT_TOKEN)
      .digest();
    const calcHash = crypto
      .createHmac('sha256', secret)
      .update(dataCheckString)
      .digest('hex');
    if (calcHash !== hash) return null;
    return JSON.parse(params.get('user'));
  } catch (e) { return null; }
}

/* ---------- Health ---------- */
app.get('/api/health', (req, res) => {
  res.json({ ok: true, time: Date.now(), bot: process.env.BOT_USERNAME });
});

/* ---------- GET /api/player/:id ---------- */
app.get('/api/player/:id', async (req, res) => {
  try {
    const snap = await db.ref(`players/${req.params.id}`).once('value');
    res.json(snap.val() || { error: 'Not found' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

/* ---------- GET /api/state ---------- */
app.get('/api/state', async (req, res) => {
  try {
    const snap = await db.ref('game/state').once('value');
    res.json(snap.val() || { calledNumbers: [], round: 0 });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

/* ---------- POST /api/auth ---------- */
app.post('/api/auth', async (req, res) => {
  const { initData } = req.body;
  const user = validateTelegram(initData);
  if (!user) return res.status(401).json({ error: 'Invalid Telegram auth' });

  await db.ref(`players/${user.id}`).update({
    id: user.id,
    first_name: user.first_name || '',
    username: user.username || '',
    last_seen: Date.now()
  });

  const snap = await db.ref(`players/${user.id}`).once('value');
  res.json({ user, profile: snap.val() });
});

/* ---------- POST /api/draw (admin only) ---------- */
app.post('/api/draw', async (req, res) => {
  const { initData } = req.body;
  const user = validateTelegram(initData);
  if (!user || user.id !== Number(process.env.ADMIN_ID)) {
    return res.status(403).json({ error: 'Admin only' });
  }
  try {
    const stateSnap = await db.ref('game/state').once('value');
    const state = stateSnap.val() || { calledNumbers: [] };
    const called = state.calledNumbers || [];
    if (called.length >= 75) return res.json({ done: true, ball: null });
    let n;
    do { n = Math.floor(Math.random() * 75) + 1; } while (called.includes(n));
    called.push(n);
    await db.ref('game/state').update({
      calledNumbers: called,
      currentBall: n,
      updatedAt: Date.now()
    });
    res.json({ ball: n, total: called.length });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

/* ---------- Serve WebApp ---------- */
app.get('*', (req, res) => res.sendFile(__dirname + '/../public/index.html'));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 API listening on port ${PORT}`);
  console.log(`🌐 WebApp URL: ${process.env.WEBAPP_URL}`);
});
