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
  } catch (e) {
    return null;
  }
}

/* ---------- Health ---------- */
app.get('/api/health', (req, res) => {
  res.json({ ok: true, time: Date.now(), bot: process.env.BOT_USERNAME });
});

/* ---------- GET /api/state (Live Game + Claimed Cards) ---------- */
app.get('/api/state', async (req, res) => {
  try {
    const [stateSnap, cardsSnap] = await Promise.all([
      db.ref('game/state').once('value'),
      db.ref('game/cards').once('value')
    ]);
    res.json({
      state: stateSnap.val() || { calledNumbers: [], round: 0, prizePot: 0, betPerPlayer: 50 },
      cards: cardsSnap.val() || {}
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ---------- POST /api/auth & /api/register ---------- */
app.post('/api/auth', async (req, res) => {
  const { initData, referrerId } = req.body;
  const user = validateTelegram(initData);
  if (!user) return res.status(401).json({ error: 'Invalid Telegram auth' });

  const playerRef = db.ref(`players/${user.id}`);
  const snap = await playerRef.once('value');
  const existing = snap.val();

  if (!existing) {
    await playerRef.set({
      id: user.id,
      first_name: user.first_name || 'Player',
      username: user.username || '',
      balance: 0,
      referrerId: referrerId || null,
      createdAt: Date.now(),
      last_seen: Date.now()
    });
  } else {
    await playerRef.update({
      first_name: user.first_name || existing.first_name,
      username: user.username || existing.username,
      last_seen: Date.now()
    });
  }

  const updated = await playerRef.once('value');
  res.json({
    user,
    isAdmin: user.id === Number(process.env.ADMIN_ID),
    profile: updated.val()
  });
});

/* ---------- POST /api/claim-card (Cards 1-200) ---------- */
app.post('/api/claim-card', async (req, res) => {
  const { initData, cardNumber } = req.body;
  const user = validateTelegram(initData);
  if (!user) return res.status(401).json({ error: 'Invalid Telegram auth' });

  const num = Number(cardNumber);
  if (!num || num < 1 || num > 200) {
    return res.status(400).json({ error: 'Card must be between 1 and 200' });
  }

  try {
    const stateSnap = await db.ref('game/state').once('value');
    const state = stateSnap.val() || { betPerPlayer: 50, prizePot: 0 };
    const bet = Number(state.betPerPlayer || 50);

    const playerRef = db.ref(`players/${user.id}`);
    const playerSnap = await playerRef.once('value');
    const player = playerSnap.val();
    if (!player || (player.balance || 0) < bet) {
      return res.status(400).json({ error: `Insufficient balance (${bet} ETB required)` });
    }

    const cardRef = db.ref(`game/cards/${num}`);
    const txResult = await cardRef.transaction((current) => {
      if (current) return; // Already claimed
      return {
        cardNumber: num,
        userId: user.id,
        name: user.first_name || 'Player',
        username: user.username || '',
        claimedAt: Date.now()
      };
    });

    if (!txResult.committed) {
      return res.status(409).json({ error: `Card #${num} is already taken` });
    }

    await playerRef.update({ balance: (player.balance || 0) - bet });
    await db.ref('game/state').update({
      prizePot: Number(state.prizePot || 0) + bet
    });

    res.json({ ok: true, cardNumber: num, newBalance: (player.balance || 0) - bet });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ---------- POST /api/deposit & /api/withdrawal ---------- */
app.post('/api/transaction', async (req, res) => {
  const { initData, type, amount, targetUserId } = req.body;
  const user = validateTelegram(initData);
  if (!user) return res.status(401).json({ error: 'Invalid Telegram auth' });

  const value = Number(amount);
  if (!value || value <= 0) return res.status(400).json({ error: 'Invalid amount' });

  const isAdmin = user.id === Number(process.env.ADMIN_ID);
  const uid = isAdmin && targetUserId ? Number(targetUserId) : user.id;

  try {
    const txRef = db.ref('transactions').push();
    const record = {
      id: txRef.key,
      userId: uid,
      name: user.first_name || '',
      type, // 'deposit' or 'withdrawal'
      amount: value,
      status: isAdmin ? 'approved' : 'pending',
      createdAt: Date.now()
    };
    await txRef.set(record);

    // If admin executes directly, update player balance immediately
    if (isAdmin) {
      const pRef = db.ref(`players/${uid}`);
      const pSnap = await pRef.once('value');
      const currentBal = Number(pSnap.val()?.balance || 0);
      const nextBal = type === 'deposit' ? currentBal + value : Math.max(0, currentBal - value);
      await pRef.update({ balance: nextBal });
    }

    res.json({ ok: true, transaction: record });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ---------- POST /api/draw (Admin Only) ---------- */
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
    do {
      n = Math.floor(Math.random() * 75) + 1;
    } while (called.includes(n));

    called.push(n);
    await db.ref('game/state').update({
      calledNumbers: called,
      currentBall: n,
      updatedAt: Date.now()
    });
    res.json({ ball: n, total: called.length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ---------- POST /api/newgame (Admin Reset Round) ---------- */
app.post('/api/newgame', async (req, res) => {
  const { initData } = req.body;
  const user = validateTelegram(initData);
  if (!user || user.id !== Number(process.env.ADMIN_ID)) {
    return res.status(403).json({ error: 'Admin only' });
  }
  try {
    const stateSnap = await db.ref('game/state').once('value');
    const prevRound = Number(stateSnap.val()?.round || 0);

    await db.ref('game/cards').remove();
    await db.ref('game/state').update({
      calledNumbers: [],
      currentBall: null,
      prizePot: 0,
      round: prevRound + 1,
      updatedAt: Date.now()
    });
    res.json({ ok: true, round: prevRound + 1 });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ---------- Serve WebApp ---------- */
app.get('*', (req, res) => res.sendFile(__dirname + '/../public/index.html'));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 API listening on port ${PORT}`);
  console.log(`🌐 WebApp URL: ${process.env.WEBAPP_URL}`);
});
