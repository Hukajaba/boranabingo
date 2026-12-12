/* Nageelle Boorana Bingo — Client */
const tg = window.Telegram?.WebApp;
if (tg) { tg.ready(); tg.expand(); }

const API_BASE = window.location.origin;
const state = {
  player: null,
  calledNumbers: [],
  currentBall: null
};

async function authenticate() {
  if (!tg?.initData) {
    console.warn('⚠️ Not in Telegram — guest mode');
    return null;
  }
  try {
    const r = await fetch(`${API_BASE}/api/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: tg.initData })
    });
    const data = await r.json();
    state.player = data.profile || data.user;
    console.log('✅ Authenticated:', state.player);
    return state.player;
  } catch (e) {
    console.error('Auth failed:', e);
    return null;
  }
}

let pollTimer = null;
function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    try {
      const r = await fetch(`${API_BASE}/api/state`);
      const data = await r.json();
      if ((data.calledNumbers?.length || 0) !== state.calledNumbers.length) {
        state.calledNumbers = data.calledNumbers || [];
        state.currentBall = data.currentBall;
        if (typeof window.updateUIFromState === 'function') window.updateUIFromState();
      }
    } catch (e) {}
  }, 2000);
}

document.addEventListener('DOMContentLoaded', async () => {
  await authenticate();
  startPolling();
  if (typeof window.initGame === 'function') window.initGame();
});
