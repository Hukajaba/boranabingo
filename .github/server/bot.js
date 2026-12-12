require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const { db } = require('./firebase');

const bot = new TelegramBot(process.env.BOT_TOKEN, { polling: true });
const WEBAPP_URL = process.env.WEBAPP_URL;

console.log('🤖 Bot starting...');

// ---------- /start ----------
bot.onText(/\/start(?: (.+))?/, async (msg, match) => {
  const chatId = msg.chat.id;
  const user = msg.from;
  const refCode = match[1];

  try {
    await db.ref(`players/${user.id}`).update({
      id: user.id,
      first_name: user.first_name || '',
      last_name: user.last_name || '',
      username: user.username || '',
      registeredAt: Date.now(),
      referredBy: refCode || null
    });

    const balance = (await db.ref(`players/${user.id}/balance`).once('value')).val() || 0;

    const kb = {
      inline_keyboard: [
        [{ text: '🎰 Open Bingo Game', web_app: { url: WEBAPP_URL } }],
        [
          { text: '💰 Balance', callback_data: 'balance' },
          { text: '📥 Deposit', callback_data: 'deposit' }
        ],
        [
          { text: '💳 Withdrawal', callback_data: 'withdrawal' },
          { text: '🔗 Invite', callback_data: 'invite' }
        ],
        [{ text: '📞 Support', url: 'https://t.me/NageelleBooranaAdmin' }]
      ]
    };

    await bot.sendMessage(chatId,
      `🎰 *NAGEELLE BOORANA BINGO* 🎰\n\n` +
      `Welcome, *${user.first_name}*! 👋\n\n` +
      `💰 Balance: *ETB ${balance.toLocaleString()}*\n` +
      `🆔 ID: \`${user.id}\`\n\n` +
      `Tap "Open Bingo Game" to play:`,
      { parse_mode: 'Markdown', reply_markup: kb }
    );
  } catch (e) {
    console.error('start error:', e);
    bot.sendMessage(chatId, '⚠️ Error: ' + e.message);
  }
});

// ---------- /register ----------
bot.onText(/\/register/, async (msg) => {
  const user = msg.from;
  await db.ref(`players/${user.id}`).update({
    id: user.id,
    first_name: user.first_name || '',
    username: user.username || '',
    registeredAt: Date.now(),
    balance: 1000
  });
  bot.sendMessage(msg.chat.id,
    `✅ *Registration successful!*\n\n` +
    `👤 Name: ${user.first_name}\n` +
    `🆔 ID: \`${user.id}\`\n` +
    `💰 Welcome bonus: ETB 1,000`,
    { parse_mode: 'Markdown' }
  );
});

// ---------- /deposit ----------
bot.onText(/\/deposit(?:\s+(\d+))?/, async (msg, match) => {
  const amount = Number(match[1]);
  if (!amount || amount < 100) {
    return bot.sendMessage(msg.chat.id,
      `💰 *Deposit*\n\nUsage: \`/deposit 500\`\nMinimum: ETB 100\n\n` +
      `📞 Contact @NageelleBooranaAdmin for payment.`,
      { parse_mode: 'Markdown' }
    );
  }
  const txId = 'DEP' + Date.now();
  await db.ref(`deposits/${txId}`).set({
    userId: msg.from.id,
    amount,
    status: 'pending',
    createdAt: Date.now()
  });
  bot.sendMessage(msg.chat.id,
    `📥 *Deposit Request Received*\n\n` +
    `💰 Amount: ETB ${amount.toLocaleString()}\n` +
    `🆔 Tx ID: \`${txId}\`\n` +
    `⏳ Status: Pending approval`,
    { parse_mode: 'Markdown' }
  );
});

// ---------- /withdrawal ----------
bot.onText(/\/withdrawal(?:\s+(\d+))?/, async (msg, match) => {
  const amount = Number(match[1]);
  const userId = msg.from.id;
  if (!amount || amount < 100) {
    return bot.sendMessage(msg.chat.id,
      '💳 Usage: `/withdrawal 500` (min ETB 100)',
      { parse_mode: 'Markdown' });
  }
  const snap = await db.ref(`players/${userId}/balance`).once('value');
  const balance = snap.val() || 0;
  if (balance < amount) {
    return bot.sendMessage(msg.chat.id,
      `❌ Insufficient balance. Your balance: ETB ${balance.toLocaleString()}`,
      { parse_mode: 'Markdown' });
  }
  const txId = 'WDR' + Date.now();
  await db.ref(`withdrawals/${txId}`).set({
    userId, amount, status: 'pending', createdAt: Date.now()
  });
  bot.sendMessage(msg.chat.id,
    `💳 *Withdrawal Request Received*\n\n` +
    `💰 Amount: ETB ${amount.toLocaleString()}\n` +
    `🆔 Tx ID: \`${txId}\`\n` +
    `⏳ Awaiting admin approval`,
    { parse_mode: 'Markdown' }
  );
});

// ---------- /invite ----------
bot.onText(/\/invite/, async (msg) => {
  const link = `https://t.me/${process.env.BOT_USERNAME}?start=ref_${msg.from.id}`;
  bot.sendMessage(msg.chat.id,
    `🔗 *Your Invite Link*\n\n\`${link}\`\n\n` +
    `Share this link and earn rewards when friends join!`,
    { parse_mode: 'Markdown' }
  );
});

// ---------- /balance ----------
bot.onText(/\/balance/, async (msg) => {
  const snap = await db.ref(`players/${msg.from.id}/balance`).once('value');
  const bal = snap.val() || 0;
  bot.sendMessage(msg.chat.id,
    `💰 *Balance:* ETB ${bal.toLocaleString()}`,
    { parse_mode: 'Markdown' });
});

// ---------- /support ----------
bot.onText(/\/support/, (msg) => {
  bot.sendMessage(msg.chat.id,
    `📞 *Support*\n\nContact: @NageelleBooranaAdmin\nHours: 8 AM – 10 PM (EAT)`,
    { parse_mode: 'Markdown' });
});

// ---------- Callback query ----------
bot.on('callback_query', async (q) => {
  const chatId = q.message.chat.id;
  bot.answerCallbackQuery(q.id);

  if (q.data === 'balance') {
    const snap = await db.ref(`players/${q.from.id}/balance`).once('value');
    bot.sendMessage(chatId, `💰 Balance: ETB ${(snap.val()||0).toLocaleString()}`);
  } else if (q.data === 'deposit') {
    bot.sendMessage(chatId, '💰 Use: `/deposit 500`', { parse_mode: 'Markdown' });
  } else if (q.data === 'withdrawal') {
    bot.sendMessage(chatId, '💳 Use: `/withdrawal 500`', { parse_mode: 'Markdown' });
  } else if (q.data === 'invite') {
    const link = `https://t.me/${process.env.BOT_USERNAME}?start=ref_${q.from.id}`;
    bot.sendMessage(chatId, `🔗 Your link:\n\`${link}\``, { parse_mode: 'Markdown' });
  }
});

console.log('✅ Bot is running');
