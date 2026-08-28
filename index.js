const TelegramBot = require('node-telegram-bot-api');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const axios = require('axios');

const TOKEN = '8864331106:AAEjSAEjfStt1SY5eRocM0NmBUL5MeK4SFk';
const ADMIN_ID = 8187614600;
const GEMINI_API_KEY = ''; 

const bot = new TelegramBot(TOKEN, { polling: true });
const DB_FILE = './db.json';
let db = {
  users: []
  companies: [],
  packages: [],
  orders: [],
  coupons: [],
  suggestions: [],
  twist_settings: {
    is_paid: f
    subscriptions: [] // {days: 1, price: 25, operations: 10}
  },
  twist_subscriptions: [], // تفعيل اشتراكات المستخدمين النشطة {user_id, expiry_date, operations_left}
  settings: {
    forced_channel: '@elqanawistore',
    extra_channels: [],
    welcome_message: '🎉 مرحباً بك في QENAWWY STORE\n\n🏪 متجرك الموثوق لشحن الباقات\n📱 فودافون | اتصالات | اورنج | وي\n\nاختر من القائمة:',
    ai_bot_enabled: true,
    subscription_free: '1',
    subscription_daily: '10',
    subscription_weekly: '50',
    subscription_monthly: '150'
  }
};

function loadDB() {
  try {
    if (fs.existsSync(DB_FILE)) {
      db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      if (!db.settings.forced_channel) db.settings.forced_channel = '@elqanawistore';
      if (!db.settings.extra_channels) db.settings.extra_channels = [];
      if (!db.coupons) db.coupons = [];
      if (!db.suggestions) db.suggestions = [];
      if (!db.twist_subscriptions) db.twist_subscriptions = [];
      if (!db.twist_settings) db.twist_settings = { is_paid: false, subscriptions: [] };
      if (db.settings.ai_bot_enabled === undefined) db.settings.ai_bot_enabled = true;
      if (!db.settings.welcome_message) {
        db.settings.welcome_message = '🎉 مرحباً بك في QENAWWY STORE\n\n🏪 متجرك الموثوق لشحن الباقات\n📱 فودافون | اتصالات | اورنج | وي\n\nاختر من القائمة:';
      }
      db.companies = db.companies.filter(c => c.name && !c.name.includes('/admin') && !c.name.includes('رجوع'));
    } else {
      saveDB();
    }
  } catch (e) {
    saveDB();
  }
}

function saveDB() {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
}

loadDB();

function isAdmin(userId) {
  return userId === ADMIN_ID;
}

function addUser(msg) {
  const userId = msg.from.id;
  if (!db.users.find(u => u.user_id === userId)) {
    db.users.push({
      user_id: userId,
      username: msg.from.username || 'none',
      first_name: msg.from.first_name || 'none',
      is_banned: false,
      joined_date: new Date().toISOString()
    });
    saveDB();
  }
}

function hasActiveTwistSub(userId) {
  if (isAdmin(userId)) return true;
  let activeSub = db.twist_subscriptions.find(s => s.user_id === userId && new Date(s.expiry_date) > new Date() && s.operations_left > 0);
  return !!activeSub;
}

function useTwistOperation(userId) {
  if (isAdmin(userId)) return true;
  let activeSub = db.twist_subscriptions.find(s => s.user_id === userId && new Date(s.expiry_date) > new Date() && s.operations_left > 0);
  if (activeSub) {
    activeSub.operations_left--;
    saveDB();
    return true;
  }
  return false;
}

async function checkSubscription(userId) {
  if (isAdmin(userId)) return true;

  let channels = [db.settings.forced_channel, ...(db.settings.extra_channels || [])];
  
  for (let ch of channels) {
    if (!ch || ch.trim() === '' || ch.includes('إضافة قناة') || ch.length < 3) continue;
    let cleanChannel = ch.trim();
    if (cleanChannel.includes('t.me/')) {
      cleanChannel = '@' + cleanChannel.split('t.me/')[1].replace('/', '');
    } else if (!cleanChannel.startsWith('@') && !cleanChannel.startsWith('-100')) {
      cleanChannel = '@' + cleanChannel;
    }

    try {
      const chatMember = await bot.getChatMember(cleanChannel, userId);
      const status = chatMember.status;
      if (!['creator', 'administrator', 'member'].includes(status)) {
        return false;
      }
    } catch (e) {
      return false;
    }
  }
  return true;
}

async function sendForceSubMessage(chatId) {
  let channels = [db.settings.forced_channel, ...(db.settings.extra_channels || [])].filter(c => c && c.trim() !== '' && !c.includes('إضافة قناة') && c.length >= 3);
  let inlineKeyboard = [];

  channels.forEach((ch, index) => {
    let cleanChannel = ch.trim();
    let channelUrl = cleanChannel;
    if (cleanChannel.includes('t.me/')) {
      channelUrl = cleanChannel;
    } else {
      let username = cleanChannel.replace('@', '');
      channelUrl = `https://t.me/${username}`;
    }
    inlineKeyboard.push([{ text: `📢 انضم للقناة (${index + 1})`, url: channelUrl }]);
  });

  inlineKeyboard.push([{ text: '🔄 تحقق من الاشتراك', callback_data: 'check_sub' }]);

  const keyboard = { inline_keyboard: inlineKeyboard };
  await bot.sendMessage(chatId, `⚠️ **عذراً، يجب عليك الاشتراك في جميع قنوات المتجر الإجبارية لتتمكن من استخدام البوت.**\n\nبعد الانضمام للجميع، اضغط على زر "تحقق من الاشتراك" بالأسفل 👇`, {
    reply_markup: keyboard,
    parse_mode: 'Markdown'
  });
}

async function askAI(userText) {
  if (!db.settings.ai_bot_enabled) return null;
  if (!GEMINI_API_KEY) {
    return "أهلاً بيك يا غالي! أنا مساعد المتجر الذكي. تقدر تختار الشركات أو الباقات المتاحة من القائمة تحت، ولو محتاج أي مساعدة أنا معاك! 🤖🔥";
  }
  try {
    let prompt = `أنت مساعد ذكي لمتجر شحن باقات مصري اسمه QENAWWY STORE. تكلم باللهجة المصرية الودودة والواضحة. ساعد الزبون في معرفة الباقات أو الشركات المتاحة فقط. ممنوع منعاً باتاً ذكر أي معلومات تقنية أو أكواد أو سيرفرات أو كلمات سر أو أدوات حماية تخص البوت. سؤال الزبون هو: ${userText}`;
    let response = await axios.post(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${GEMINI_API_KEY}`, {
      contents: [{ parts: [{ text: prompt }] }]
    }, { timeout: 15000 });
    return response.data.candidates[0].content.parts[0].text;
  } catch (e) {
    return "منور المتجر يا غالي! اختر من القائمة أسفل لاختيار باقتك المفضلة 📱🔥";
  }
}

const userStates = {};
const userSessions = {};

class TwistMusicAPI {
  constructor(user_id=null) {
    this.base_url = "https://api.twistmena.com/music";
    this.device_id = "AP3A.240905.015.A2";
    this.session_id = uuidv4();
    this.token = null;
    this.access_token = null;
    this.tg_token = null;
    this.refresh_token = null;
    this.balance = 0;
    this.phone = null;
    this.monthly_used = 0;
    this.user_id = user_id;
  }

  get_headers(extra=null) {
    let headers = {
      "user-agent": "Twist-Mobile/11.2.10 (Android; 15; Infinix X6885; music; ar-EG)",
      "app_version": "11.2.10",
      "appversion": "11.2.10",
      "channel": "mobileapp",
      "platform": "android",
      "accept": "application/json",
      "accept-language": "ar",
      "content-type": "application/json",
      "device_id": this.device_id,
      "sessionid": this.session_id,
      "host": "api.twistmena.com",
      "connection": "keep-alive",
    };
    if (this.token) headers["Authorization"] = `Bearer ${this.token}`;
    if (this.access_token) headers["access-token"] = this.access_token;
    if (this.tg_token) headers["tg-token"] = this.tg_token;
    if (this.refresh_token) headers["tg-refresh-token"] = this.refresh_token;
    if (extra) Object.assign(headers, extra);
    return headers;
  }

  format_phone(phone) {
    phone = phone.trim().replace(/\s+/g, "").replace("+", "");
    if (phone.startsWith("0")) return "20" + phone.substring(1);
    if (phone.startsWith("20")) return phone;
    return "20" + phone;
  }

  async send_otp(phone) {
    let formatted_phone = this.format_phone(phone);
    let url = `${this.base_url}/Dlogin/sendCode`;
    let payload = { dial: formatted_phone };
    try {
      let response = await axios.post(url, payload, { headers: this.get_headers(), timeout: 30000 });
      if (response.status === 200) {
        this.phone = formatted_phone;
        return [true, "✅ تم إرسال كود التحقق بنجاح!"];
      } else {
        return [false, "❌ فشل الإرسال"];
      }
    } catch (e) {
      return [false, `❌ خطأ: ${e.message}`];
    }
  }

  async verify_otp(code) {
    if (!this.phone) return [false, "❌ لم يتم إرسال كود بعد!"];
    let url = `${this.base_url}/Dlogin/verify`;
    let payload = {
      dial: this.phone,
      verifyCode: code,
      socialServiceName: "",
      socialServiceToken: "",
    };
    try {
      let response = await axios.post(url, payload, { headers: this.get_headers(), timeout: 30000 });
      if (response.status === 200) {
        let data = response.data;
        this.token = data.token;
        this.access_token = data.accessToken;
        this.tg_token = data.tgToken;
        this.refresh_token = data.refreshToken;
        await this.get_balance();
        return [true, "✅ تم تسجيل الدخول بنجاح!"];
      } else {
        return [false, "❌ كود غير صحيح!"];
      }
    } catch (e) {
      return [false, `❌ خطأ: ${e.message}`];
    }
  }

  async get_balance() {
    if (!this.token) return 0;
    let url = `${this.base_url}/user/loyalty/balance/details`;
    try {
      let response = await axios.get(url, { headers: this.get_headers(), timeout: 30000 });
      if (response.status === 200) {
        this.balance = response.data.balance || 0;
        return this.balance;
      }
      return 0;
    } catch {
      return 0;
    }
  }

  async complete_tasks() {
    if (!this.token) return [false, "❌ يجب تسجيل الدخول أولاً!"];
    let url = `${this.base_url}/user/loyalty/achievements/v2`;
    try {
      let response = await axios.get(url, { headers: this.get_headers(), timeout: 30000 });
      if (response.status !== 200) return [false, "❌ فشل جلب المهام"];
      let data = response.data;
      let badges = data.badges || [];
      let completed = 0;
      let points = 0;
      for (let category of badges) {
        for (let task of (category.badges || [])) {
          if (!task.rewarded) {
            let action_url = `${this.base_url}/loyalty/action/${task.id}`;
            await axios.post(action_url, {}, { headers: this.get_headers(), timeout: 30000 }).catch(() => {});
            completed++;
            points += (task.reward && task.reward.points) || 0;
          }
        }
      }
      await this.get_balance();
      return [true, `✅ تم إنجاز ${completed} مهمة\n💰 ربحت ${points} كوينز\n📊 رصيدك: ${this.balance} كوينز`];
    } catch (e) {
      return [false, `❌ خطأ: ${e.message}`];
    }
  }

  async redeem_units(package_id) {
    if (!this.token) return [false, "❌ يجب تسجيل الدخول أولاً!"];
    let packages = {
      "1": "EAND_50_UNITS_ID_9",
      "2": "EAND_100_UNITS_ID_10",
      "3": "EAND_150_UNITS_ID_11",
      "4": "EAND_300_UNITS_ID_12",
      "5": "EAND_500_UNITS_ID_13",
      "6": "EAND_750_UNITS_ID_14",
      "7": "EAND_1000_UNITS_ID_15",
    };
    let costs = {"1": 100, "2": 200, "3": 300, "4": 600, "5": 1000, "6": 1500, "7": 2000};
    let units = {"1": 50, "2": 100, "3": 150, "4": 300, "5": 500, "6": 750, "7": 1000};
    if (!packages[package_id]) return [false, "❌ باقة غير معروفة"];
    if (this.monthly_used + units[package_id] > 2000) return [false, "⚠️ تم تجاوز الحد الشهري!"];
    if (this.balance < costs[package_id]) return [false, `⚠️ رصيدك غير كافٍ! تحتاج ${costs[package_id]} كوينز.`];
    let url = `${this.base_url}/loyalty/redeem/${packages[package_id]}`;
    try {
      let response = await axios.post(url, {}, { headers: this.get_headers(), timeout: 30000 });
      if (response.status === 200) {
        this.monthly_used += units[package_id];
        await this.get_balance();
        return [true, `✅ تم استبدال ${units[package_id]} وحدة بنجاح!`];
      } else {
        return [false, "❌ فشل الاستبدال"];
      }
    } catch (e) {
      return [false, `❌ خطأ: ${e.message}`];
    }
  }
}

bot.onText(/\/start/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  
  if (!(await checkSubscription(userId))) {
    await sendForceSubMessage(chatId);
    return;
  }

  addUser(msg);
  const keyboard = {
    reply_markup: {
      keyboard: [
        ['🏢 الشركات المتاحة', '📦 الباقات المتاحة'],
        ['🎵 شحن نقاط تويست', '📋 طلباتي'],
        ['💡 اقتراحات وشكاوي', 'ℹ️ معلومات', '📞 تواصل معنا']
      ],
      resize_keyboard: true
    }
  };
  bot.sendMessage(chatId, db.settings.welcome_message, keyboard);
});

bot.onText(/\/admin/, (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) {
    bot.sendMessage(chatId, '⛔ غير مصرح لك');
    return;
  }
  const keyboard = {
    reply_markup: {
      keyboard: [
        ['🏢 إدارة الشركات', '📦 إدارة الباقات'],
        ['🤖 إدارة خدمة تويست', '🎟 إدارة الكوبونات'],
        ['💡 عرض الاقتراحات', '🤖 حالة الذكاء الاصطناعي'],
        ['📋 الطلبات', '📊 إحصائيات'],
        ['👥 المستخدمين', '📢 بث عام'],
        ['⚙️ الإعدادات', '🔙 رجوع']
      ],
      resize_keyboard: true
    }
  };
  bot.sendMessage(chatId, '🔐 لوحة تحكم المتجر الشاملة', keyboard);
});

bot.onText(/🏢 الشركات المتاحة/, async (msg) => {
  const chatId = msg.chat.id;
  if (!(await checkSubscription(msg.from.id))) { await sendForceSubMessage(chatId); return; }
  const companies = db.companies.filter(c => c.is_active !== false && c.name && !c.name.includes('/admin'));
  if (companies.length === 0) {
    bot.sendMessage(chatId, '⚠️ لا توجد شركات متاحة حالياً');
    return;
  }
  let text = '🏢 الشركات المتاحة:\n\n';
  companies.forEach((c, i) => {
    text += `${i + 1}. ${c.logo || '📱'} ${c.name}\n`;
  });
  bot.sendMessage(chatId, text);
});

bot.onText(/📦 الباقات المتاحة/, async (msg) => {
  const chatId = msg.chat.id;
  if (!(await checkSubscription(msg.from.id))) { await sendForceSubMessage(chatId); return; }
  const packages = db.packages.filter(p => p.is_active !== false);
  if (packages.length === 0) {
    bot.sendMessage(chatId, '⚠️ لا توجد باقات متاحة حالياً');
    return;
  }
  let text = '📦 الباقات المتاحة:\n\n';
  const inlineKeyboard = [];
  packages.forEach(p => {
    const company = db.companies.find(c => c.id === p.company_id);
    text += `${company ? company.logo || '📱' : '📱'} ${company ? company.name : ''} - ${p.name}\n`;
    text += `💰 السعر: ${p.price} جنيه\n`;
    if (p.description) text += `📝 ${p.description}\n`;
    text += '➖➖➖➖➖➖➖\n';
    inlineKeyboard.push([{ text: `🛒 طلب: ${p.name}`, callback_data: `order_${p.id}` }]);
  });
  bot.sendMessage(chatId, text, { reply_markup: { inline_keyboard: inlineKeyboard } });
});

bot.onText(/🎵 شحن نقاط تويست/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!(await checkSubscription(userId))) { await sendForceSubMessage(chatId); return; }
  
  if (!db.twist_settings.is_paid) {
    userSessions[chatId] = new TwistMusicAPI(chatId);
    const text = (
      "🔄✨ <b>تجميع نقاط تويست</b>\n" +
      "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n" +
      "📱 يرجى إدخال رقم هاتفك مع مفتاح الدولة أو البداية\n" +
      "📞 مثال: 011XXXXXXXX\n\n" +
      "🔙 للرجوع أرسل إلغاء"
    );
    bot.sendMessage(chatId, text, { parse_mode: "HTML" }).then(() => {
      userStates[userId] = { step: 'twist_phone' };
    });
  } else {
    if (!hasActiveTwistSub(userId)) {
      let subs = db.twist_settings.subscriptions || [];
      if (subs.length === 0) {
        bot.sendMessage(chatId, '⚠️ عذراً، خدمة تويست مدفوعة حالياً ولم يتم إعداد باقات اشتراك لها من الإدارة بعد.');
        return;
      }
      let inlineKeyboard = subs.map((s, idx) => [{ text: `⏳ اشتراك ${s.days} يوم (${s.operations} عملية) - ${s.price} جنيه`, callback_data: `buy_twist_${idx}` }]);
      bot.sendMessage(chatId, '💳 <b>خدمة تويست المدفوعة</b>\n\nعذراً ليس لديك اشتراك نشط. اختر باقة الاشتراك المناسبة لك:', {
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: inlineKeyboard }
      });
      return;
    }

    let activeSub = db.twist_subscriptions.find(s => s.user_id === userId && new Date(s.expiry_date) > new Date() && s.operations_left > 0);
    userSessions[chatId] = new TwistMusicAPI(chatId);
    bot.sendMessage(chatId, `✅ <b>أهلاً بك في خدمة تويست المدفوعة!</b>\n⏳ اشتراكك ساري حتى: ${new Date(activeSub.expiry_date).toLocaleDateString()}\n🔢 العمليات المتبقية: ${activeSub.operations_left}\n\n📱 يرجى إدخال رقم هاتفك لخدمة تويست:`, { parse_mode: 'HTML' });
    userStates[userId] = { step: 'twist_phone' };
  }
});

bot.onText(/💡 اقتراحات وشكاوي/, async (msg) => {
  const chatId = msg.chat.id;
  if (!(await checkSubscription(msg.from.id))) { await sendForceSubMessage(chatId); return; }
  userStates[chatId] = { step: 'send_suggestion' };
  bot.sendMessage(chatId, '💡 <b>أرسل الآن اقتراحك أو شكواك وسنقوم بمراجعتها بعناية:</b>\n\n(اكتب رسالتك وقم بإرسالها في الشات الآن)', { parse_mode: 'HTML' });
});

bot.onText(/📞 تواصل معنا/, async (msg) => {
  const chatId = msg.chat.id;
  const keyboard = {
    reply_markup: {
      inline_keyboard: [
        [{ text: '💬 تواصل مباشر مع المطور', url: 'https://t.me/elqanawistore' }]
      ]
    }
  };
  bot.sendMessage(chatId, '📞 للتواصل مع الدعم الفني للمتجر:\n\nاضغط على الزر أدناه لمراسلة الأدمن مباشرة 24/7:', keyboard);
});

bot.on('callback_query', async (query) => {
  const chatId = query.message.chat.id;
  const userId = query.from.id;
  const data = query.data;

  if (data === 'check_sub') {
    if (await checkSubscription(userId)) {
      bot.answerCallbackQuery(query.id, { text: '✅ تم التحقق من اشتراكك بنجاح!' });
      bot.sendMessage(chatId, '🎉 شكراً لاشتراكك! يمكنك الآن استخدام البوت بشكل طبيعي. أرسل /start للبدء.');
    } else {
      bot.answerCallbackQuery(query.id, { text: '❌ أنت لم تشترك في كافة القنوات الإجبارية بعد!', show_alert: true });
    }
    return;
  }

  if (!(await checkSubscription(userId))) {
    bot.answerCallbackQuery(query.id, { text: '⚠️ يجب الاشتراك في القنوات أولاً!', show_alert: true });
    await sendForceSubMessage(chatId);
    return;
  }

  if (data.startsWith('approve_sug_')) {
    let sugId = parseInt(data.split('_')[2]);
    let sug = db.suggestions.find(s => s.id === sugId);
    if (sug) {
      sug.status = 'approved';
      saveDB();
      bot.answerCallbackQuery(query.id, { text: '✅ تم قبول الاقتراح' });
      bot.sendMessage(sug.user_id, `🎉 أهلاً بك! تم الموافقة على اقتراحك من إدارة المتجر. شكراً لمساهمتك معنا!`);
      bot.sendMessage(chatId, `✅ تم قبول الاقتراح رقم #${sugId}`);
    }
    return;
  } else if (data.startsWith('reject_sug_')) {
    let sugId = parseInt(data.split('_')[2]);
    let sug = db.suggestions.find(s => s.id === sugId);
    if (sug) {
      sug.status = 'rejected';
      saveDB();
      bot.answerCallbackQuery(query.id, { text: '❌ تم رفض الاقتراح' });
      bot.sendMessage(chatId, `❌ تم رفض الاقتراح رقم #${sugId}`);
    }
    return;
  }

  if (data.startsWith('buy_twist_')) {
    let subIdx = parseInt(data.split('_')[2]);
    let sub = db.twist_settings.subscriptions[subIdx];
    if (sub) {
      userStates[userId] = { step: 'twist_phone_input', twistSub: sub };
      bot.sendMessage(chatId, `💳 الباقة المختارة: اشتراك ${sub.days} يوم (${sub.operations} عملية) بسعر ${sub.price} جنيه.\n\n📱 أولاً: أرسل الآن رقم المحفظة التي قمت بالتحويل منها:`);
    }
    return;
  }

  if (data.startsWith('del_extra_')) {
    let index = parseInt(data.split('_')[2]);
    if (db.settings.extra_channels && db.settings.extra_channels[index] !== undefined) {
      let removed = db.settings.extra_channels.splice(index, 1);
      saveDB();
      bot.answerCallbackQuery(query.id, { text: `✅ تم الحذف بنجاح` });
      bot.sendMessage(chatId, `🗑 تم حذف القناة الإضافية: ${removed}`);
    } else {
      bot.answerCallbackQuery(query.id, { text: `⚠️ القناة غير موجودة`, show_alert: true });
    }
    return;
  }

  if (data.startsWith('order_')) {
    const packageId = parseInt(data.split('_')[1]);
    const pkg = db.packages.find(p => p.id === packageId && p.is_active !== false);
    if (!pkg) {
      bot.sendMessage(chatId, '⚠️ الباقة غير متاحة');
      return;
    }
    let text = `📦 ${pkg.name}\n\n💰 السعر الأصلي: ${pkg.price} جنيه\n\n`;
    if (pkg.terms) text += `📋 الشروط والأحكام:\n${pkg.terms}\n\n`;
    text += '⚠️ هل توافق على الشروط؟';
    bot.sendMessage(chatId, text, {
      reply_markup: {
        inline_keyboard: [
          [{ text: '✅ أوافق', callback_data: `agree_${packageId}` }, { text: '❌ لا أوافق', callback_data: 'cancel_order' }]
        ]
      }
    });
  } else if (data.startsWith('agree_')) {
    const packageId = parseInt(data.split('_')[1]);
    userStates[userId] = { step: 'phone', packageId: packageId };
    bot.sendMessage(chatId, '📱 أدخل رقم التليفون للشحن:');
  } else if (data === 'cancel_order') {
    bot.sendMessage(chatId, '❌ تم إلغاء الطلب');
  } else if (data.startsWith('select_company_')) {
    const companyId = parseInt(data.split('_')[2]);
    userStates[userId] = { step: 'package_name', companyId: companyId };
    bot.sendMessage(chatId, '📝 أرسل اسم الباقة:');
  } else if (data.startsWith('approve_order_')) {
    const orderId = parseInt(data.split('_')[2]);
    const order = db.orders.find(o => o.id === orderId);
    if (order) {
      order.status = 'approved';
      saveDB();

      if (order.twist_sub_data) {
        let subData = order.twist_sub_data;
        let daysCount = parseInt(subData.days) || 1;
        let opsCount = parseInt(subData.operations) || 10;
        
        let expiryDate = new Date();
        expiryDate.setDate(expiryDate.getDate() + daysCount);

        db.twist_subscriptions.push({
          user_id: order.user_id,
          expiry_date: expiryDate.toISOString(),
          operations_left: opsCount
        });
        saveDB();

        bot.sendMessage(order.user_id, `🎉 مبروك! تم قبول طلبك وتفعيل اشتراك تويست لمدة ${daysCount} يوم (${opsCount} عملية) بنجاح.`);
      } else {
        bot.sendMessage(order.user_id, `🎉 مبروك! تم قبول طلبك بنجاح وتأكيد الشحن.`);
      }

      bot.answerCallbackQuery(query.id, { text: '✅ تم قبول الطلب وتفعيل الخدمة' });
      bot.sendMessage(chatId, `✅ تم قبول الطلب رقم #${orderId} وتفعيل اشتراك العميل بنجاح.`);
    }
  } else if (data.startsWith('reject_order_')) {
    const orderId = parseInt(data.split('_')[2]);
    const order = db.orders.find(o => o.id === orderId);
    if (order) {
      order.status = 'rejected';
      saveDB();
      bot.answerCallbackQuery(query.id, { text: '❌ تم رفض الطلب' });
      bot.sendMessage(order.user_id, `❌ عذراً، تم رفض طلبك يرجى مراجعة الدعم الفني.`);
      bot.sendMessage(chatId, `❌ تم رفض الطلب رقم #${orderId}`);
    }
  } else if (data.startsWith('delete_company_')) {
    const companyId = parseInt(data.split('_')[2]);
    const companyIndex = db.companies.findIndex(c => c.id === companyId);
    if (companyIndex !== -1) {
      let compName = db.companies[companyIndex].name;
      db.companies.splice(companyIndex, 1);
      saveDB();
      bot.answerCallbackQuery(query.id, { text: '✅ تم حذف الشركة بنجاح' });
      bot.sendMessage(chatId, `✅ تم حذف شركة "${compName}" نهائياً.`);
    }
  } else if (data.startsWith('delete_package_')) {
    const packageId = parseInt(data.split('_')[2]);
    const pkgIndex = db.packages.findIndex(p => p.id === packageId);
    if (pkgIndex !== -1) {
      let pkgName = db.packages[pkgIndex].name;
      db.packages.splice(pkgIndex, 1);
      saveDB();
      bot.answerCallbackQuery(query.id, { text: '✅ تم حذف الباقة بنجاح' });
      bot.sendMessage(chatId, `✅ تم حذف الباقة "${pkgName}" نهائياً.`);
    }
  }
});

async function showTwistPackages(chatId, api) {
  let remaining = 2000 - api.monthly_used;
  let text = `📊 <b>رصيدك الحالي:</b> ${api.balance} كوينز\n📉 <b>الحد الشهري المتبقي:</b> ${remaining} وحدة\n\n🎁 <b>اختر الباقة التي تريد استبدالها:</b>`;
  let keyboard = {
    inline_keyboard: [
      [{ text: "🎁 50 وحدة (100 كوينز)", callback_data: "twist_redeem_1" }],
      [{ text: "🎁 100 وحدة (200 كوينز)", callback_data: "twist_redeem_2" }],
      [{ text: "🎁 150 وحدة (300 كوينز)", callback_data: "twist_redeem_3" }],
      [{ text: "🎁 300 وحدة (600 كوينز)", callback_data: "twist_redeem_4" }],
      [{ text: "🎁 500 وحدة (1000 كوينز)", callback_data: "twist_redeem_5" }],
      [{ text: "🎁 750 وحدة (1500 كوينز)", callback_data: "twist_redeem_6" }],
      [{ text: "🎁 1000 وحدة (2000 كوينز)", callback_data: "twist_redeem_7" }]
    ]
  };
  bot.sendMessage(chatId, text, { reply_markup: keyboard, parse_mode: "HTML" });
}

bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const text = msg.text;

  if (!text && !msg.photo) return;
  if (text && (text.startsWith('/start') || text.startsWith('/admin'))) return;

  const allButtons = [
    '🏢 الشركات المتاحة', '📦 الباقات المتاحة', '🎵 شحن نقاط تويست', '📋 طلباتي',
    '💡 اقتراحات وشكاوي', 'ℹ️ معلومات', '📞 تواصل معنا',
    '🏢 إدارة الشركات', '➕ إضافة شركة', '❌ حذف شركة', '📋 قائمة الشركات',
    '📦 إدارة الباقات', '➕ إضافة باقة', '❌ حذف باقة', '📋 قائمة الباقات',
    '🤖 إدارة خدمة تويست', '🔄 تبديل نظام تويست (مجاني/مدفوع)', '➕ إضافة باقة تويست', '📋 عرض باقات تويست',
    '🎟 إدارة الكوبونات', '➕ إضافة كوبون خصم', '📋 قائمة الكوبونات', '🤖 حالة الذكاء الاصطناعي',
    '💡 عرض الاقتراحات', '➕ إضافة قناة إجبارية', '❌ حذف قناة إجبارية', '📋 القنوات الإضافية', 
    '✏️ تعديل رسالة الترحيب', '💰 أسعار الاشتراك', '🔙 رجوع', '⚙️ الإعدادات', '📋 الطلبات', '📊 إحصائيات', '👥 المستخدمين', '📢 بث عام'
  ];

  if (allButtons.includes(text)) {
    delete userStates[userId];
    return;
  }

  if (userStates[userId] && userStates[userId].step === 'twist_phone_input') {
    if (allButtons.includes(text)) {
      bot.sendMessage(chatId, '⚠️ يرجى إرسال رقم المحفظة أو رقم التحويل أولاً.');
      return;
    }
    userStates[userId].walletPhone = text.trim();
    userStates[userId].step = 'twist_receipt_input';
    bot.sendMessage(chatId, '📸 ثانياً: أرسل الآن صورة الإيصال (سكرين شوت التحويل) لتأكيد طلبك للإدارة:');
    return;
  }

  if (userStates[userId] && userStates[userId].step === 'twist_receipt_input') {
    let receiptProof = 'بدون إيصال';
    if (msg.photo && msg.photo.length > 0) {
      const photoObj = msg.photo[msg.photo.length - 1];
      receiptProof = `[صورة تحويل تويست](${photoObj.file_id})`;
    } else {
      receiptProof = text;
    }

    let state = userStates[userId];
    let sub = state.twistSub;
    let wallet = state.walletPhone;
    let userMention = msg.from.username ? `@${msg.from.username}` : (msg.from.first_name || userId);

    const newOrder = {
      id: db.orders.length > 0 ? Math.max(...db.orders.map(o => o.id)) + 1 : 1,
      user_id: userId,
      user_mention: userMention,
      package_id: `اشتراك تويست (${sub.days} يوم - ${sub.operations} عملية)`,
      phone: `رقم المحفظة: ${wallet}`,
      final_price: sub.price,
      receipt: receiptProof,
      twist_sub_data: sub,
      status: 'pending',
      created_date: new Date().toISOString()
    };
    db.orders.push(newOrder);
    saveDB();
    delete userStates[userId];

    bot.sendMessage(chatId, '✅ تم إرسال طلب اشتراك تويست ورقم التحويل والإيصال للإدارة بنجاح، بانتظار التأكيد والمراجعة!');

    let adminMsg = `🔔 <b>طلب اشتراك تويست مدفوع جديد!</b>\n\n👤 العميل: ${userMention} (<code>${userId}</code>)\n📦 الباقة: اشتراك ${sub.days} يوم (${sub.operations} عملية)\n💰 السعر: ${sub.price} جنيه\n📱 رقم المحفظة: ${wallet}\n📸 الإيصال: ${receiptProof}`;
    bot.sendMessage(ADMIN_ID, adminMsg, {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: '✅ تأكيد وتفعيل', callback_data: `approve_order_${newOrder.id}` }, { text: '❌ رفض', callback_data: `reject_order_${newOrder.id}` }]
        ]
      }
    });
    return;
  }

  if (userStates[userId] && userStates[userId].step === 'send_suggestion') {
    if (allButtons.includes(text)) {
      bot.sendMessage(chatId, '⚠️ يرجى كتابة محتوى الاقتراح أو الشكوى.');
      return;
    }
    let userMention = msg.from.username ? `@${msg.from.username}` : (msg.from.first_name || userId);
    const newSug = {
      id: db.suggestions.length > 0 ? Math.max(...db.suggestions.map(s => s.id)) + 1 : 1,
      user_id: userId,
      user_mention: userMention,
      content: text,
      status: 'pending',
      created_date: new Date().toISOString()
    };
    db.suggestions.push(newSug);
    saveDB();
    delete userStates[userId];
    bot.sendMessage(chatId, '✅ شكراً لك! تم إرسال اقتراحك للإدارة بنجاح.');

    let adminSugMsg = `💡 <b>اقتراح أو شكوى جديدة من عميل!</b>\n\n👤 العميل: ${userMention} (<code>${userId}</code>)\n📝 النص: ${text}`;
    bot.sendMessage(ADMIN_ID, adminSugMsg, {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: '✅ قبول الاقتراح', callback_data: `approve_sug_${newSug.id}` }, { text: '❌ رفض', callback_data: `reject_sug_${newSug.id}` }]
        ]
      }
    });
    return;
  }

  if (userStates[userId] && userStates[userId].step === 'edit_welcome') {
    if (allButtons.includes(text)) {
      bot.sendMessage(chatId, '⚠️ يرجى إرسال نص رسالة الترحيب الجديد.');
      return;
    }
    db.settings.welcome_message = text.trim();
    saveDB();
    delete userStates[userId];
    bot.sendMessage(chatId, `✅ تم تحديث رسالة الترحيب بنجاح!`);
    return;
  }

  if (userStates[userId] && userStates[userId].step === 'add_twist_sub') {
    if (allButtons.includes(text)) return;
    let parts = text.split(' ');
    if (parts.length < 3) {
      bot.sendMessage(chatId, '⚠️ صيغة خطأ! أرسل عدد الأيام وعدد العمليات والسعر هكذا:\nمثال: `3 10 25` (3 أيام، 10 عمليات، بـ 25 جنيه)', { parse_mode: 'Markdown' });
      return;
    }
    let days = parseInt(parts[0]) || 1;
    let operations = parseInt(parts[1]) || 5;
    let price = parseFloat(parts[2]) || 10;
    db.twist_settings.subscriptions.push({ days, operations, price });
    saveDB();
    delete userStates[userId];
    bot.sendMessage(chatId, `✅ تمت إضافة باقة تويست (${days} يوم، ${operations} عملية، بسعر ${price} جنيه) بنجاح!`);
    return;
  }

  if (userStates[userId] && userStates[userId].step === 'add_extra_channel') {
    if (allButtons.includes(text)) {
      bot.sendMessage(chatId, '⚠️ يرجى إرسال يوزر القناة الصحيح فقط.');
      return;
    }
    if (!db.settings.extra_channels) db.settings.extra_channels = [];
    db.settings.extra_channels.push(text.trim());
    saveDB();
    delete userStates[userId];
    bot.sendMessage(chatId, `✅ تمت إضافة القناة الإضافية بنجاح: ${text}`);
    return;
  }

  if (userStates[userId] && userStates[userId].step === 'add_coupon') {
    if (allButtons.includes(text)) return;
    let parts = text.split(' ');
    if (parts.length < 2) {
      bot.sendMessage(chatId, '⚠️ صيغة خاطئة! أرسل الكود وقيمة الخصم هكذا:\nمثال: QENA50 10');
      return;
    }
    let code = parts[0].toUpperCase();
    let discount = parseFloat(parts[1]) || 5;
    db.coupons.push({ code, discount });
    saveDB();
    delete userStates[userId];
    bot.sendMessage(chatId, `✅ تم إضافة الكوبون "${code}" بخصم ${discount} جنيه بنجاح!`);
    return;
  }

  if (userStates[userId] && userStates[userId].step === 'company_name') {
    if (allButtons.includes(text)) return;
    userStates[userId].companyName = text;
    userStates[userId].step = 'company_logo';
    bot.sendMessage(chatId, '🖼 أرسل الآن صورة اللوجو (ارفع صورة من هاتفك مباشرة في الشات، أو أرسل رابط، أو اكتب "تخطي"):');
    return;
  }

  if (userStates[userId] && userStates[userId].step === 'company_logo') {
    let logoSymbol = '📱';
    if (msg.photo && msg.photo.length > 0) {
      const photoObj = msg.photo[msg.photo.length - 1];
      logoSymbol = `[صورة](${photoObj.file_id})`;
    } else if (text && text !== 'تخطي') {
      logoSymbol = text;
    }
    
    let state = userStates[userId];
    const newCompany = {
      id: db.companies.length > 0 ? Math.max(...db.companies.map(c => c.id)) + 1 : 1,
      name: state.companyName,
      logo: logoSymbol,
      is_active: true,
      created_date: new Date().toISOString()
    };
    db.companies.push(newCompany);
    saveDB();
    delete userStates[userId];
    bot.sendMessage(chatId, `✅ تمت إضافة شركة "${state.companyName}" بنجاح!`);
    return;
  }

  if (allButtons.includes(text)) return;

  if (!(await checkSubscription(userId))) {
    await sendForceSubMessage(chatId);
    return;
  }

  const state = userStates[userId];
  if (!state) {
    let aiReply = await askAI(text);
    if (aiReply) {
      bot.sendMessage(chatId, aiReply);
    }
    return;
  }

  if (state.step === 'twist_phone') {
    if (db.twist_settings.is_paid && !hasActiveTwistSub(userId)) {
      bot.sendMessage(chatId, '⚠️ عذراً، يجب عليك الاشتراك في باقة تويست المدفوعة أولاً لاستخدام الخدمة.');
      delete userStates[userId];
      return;
    }

    if (text.toLowerCase() === 'إلغاء' || text.toLowerCase() === 'cancel') {
      delete userStates[userId];
      bot.sendMessage(chatId, '❌ تم الإلغاء.');
      return;
    }

    if (db.twist_settings.is_paid) {
      if (!useTwistOperation(userId)) {
        bot.sendMessage(chatId, '⚠️ لقد نفذت عدد العمليات المتاحة في اشتراكك أو انتهت مدة الاشتراك!');
        delete userStates[userId];
        return;
      }
    }

    bot.sendMessage(chatId, '⏳ جاري إرسال كود التحقق...');
    let api = userSessions[chatId] || new TwistMusicAPI(chatId);
    userSessions[chatId] = api;
    let [success, msgText] = await api.send_otp(text);
    bot.sendMessage(chatId, msgText);
    if (success) {
      state.step = 'twist_otp';
      bot.sendMessage(chatId, '🔐 <b>أدخل الكود المكون من 6 أرقام:</b>', { parse_mode: "HTML" });
    } else {
      bot.sendMessage(chatId, '❌ فشل إرسال الكود، حاول مرة أخرى أو أرسل إلغاء:');
    }
    return;
  } else if (state.step === 'twist_otp') {
    if (text.toLowerCase() === 'إلغاء' || text.toLowerCase() === 'cancel') {
      delete userStates[userId];
      bot.sendMessage(chatId, '❌ تم الإلغاء.');
      return;
    }
    bot.sendMessage(chatId, '⏳ جاري التحقق من الكود...');
    let api = userSessions[chatId];
    if (!api) {
      bot.sendMessage(chatId, '⚠️ حدث خطأ في الجلسة، أعد المحاولة.');
      delete userStates[userId];
      return;
    }
    let [success, msgText] = await api.verify_otp(text);
    bot.sendMessage(chatId, msgText);
    if (success) {
      bot.sendMessage(chatId, '⚡ جاري تنفيذ المهام التلقائية وحصد الكوينز...');
      let [taskSuccess, taskMsg] = await api.complete_tasks();
      bot.sendMessage(chatId, taskMsg);
      delete userStates[userId];
      showTwistPackages(chatId, api);
    } else {
      bot.sendMessage(chatId, '❌ كود غير صحيح، حاول مرة أخرى:');
    }
    return;
  }

  if (state.step === 'phone') {
    state.phone = text;
    const pkg = db.packages.find(p => p.id === state.packageId);
    state.step = 'coupon';
    bot.sendMessage(chatId, '🎟 هل لديك كوبون خصم؟ أرسل الكود أو اكتب (تخطي):');
  } else if (state.step === 'coupon') {
    let couponCode = text.trim().toUpperCase();
    if (couponCode !== 'تخطي') {
      let foundCoupon = db.coupons.find(c => c.code === couponCode);
      if (foundCoupon) {
        state.discount = foundCoupon.discount;
        bot.sendMessage(chatId, `✅ تم تطبيق الكوبون بنجاح! خصم ${foundCoupon.discount} جنيه.`);
      } else {
        bot.sendMessage(chatId, `⚠️ كوبون غير صحيح، تم المتابعة بدون خصم.`);
      }
    }
    state.step = 'receipt';
    bot.sendMessage(chatId, '📸 من فضلك أرسل الآن إيصال الدفع (سكرين شوت التحويل أو صورة الإيصال) لتأكيد طلبك:');
  } else if (state.step === 'receipt') {
    let receiptProof = 'بدون إيصال';
    if (msg.photo && msg.photo.length > 0) {
      const photoObj = msg.photo[msg.photo.length - 1];
      receiptProof = `[صورة إيصال](${photoObj.file_id})`;
    } else {
      receiptProof = text;
    }
    state.receipt = receiptProof;
    completeOrder(chatId, userId, state, msg);
  } else if (state.step === 'package_name') {
    state.packageName = text;
    state.step = 'package_price';
    bot.sendMessage(chatId, '💰 أرسل سعر الباقة:');
  } else if (state.step === 'package_price') {
    state.packagePrice = parseFloat(text);
    savePackage(chatId, userId, state);
  } else if (state.step === 'broadcast') {
    db.users.forEach(user => {
      if (!user.is_banned) {
        bot.sendMessage(user.user_id, `📢 ${text}`).catch(() => {});
      }
    });
    delete userStates[userId];
    bot.sendMessage(chatId, `✅ تم إرسال البث إلى ${db.users.filter(u => !u.is_banned).length} مستخدم`);
  }
});

function completeOrder(chatId, userId, state, msg) {
  const pkg = db.packages.find(p => p.id === state.packageId);
  let finalPrice = pkg ? pkg.price : 0;
  if (state.discount) finalPrice = Math.max(0, finalPrice - state.discount);

  let userMention = msg.from.username ? `@${msg.from.username}` : (msg.from.first_name || userId);

  const newOrder = {
    id: db.orders.length > 0 ? Math.max(...db.orders.map(o => o.id)) + 1 : 1,
    user_id: userId,
    user_mention: userMention,
    package_id: state.packageId,
    phone: state.phone,
    final_price: finalPrice,
    receipt: state.receipt || 'غير متوفر',
    status: 'pending',
    created_date: new Date().toISOString()
  };
  db.orders.push(newOrder);
  saveDB();
  delete userStates[userId];

  bot.sendMessage(chatId, '✅ تم إرسال طلبك وإيصال الدفع بنجاح للإدارة، في انتظار المراجعة والتأكيد!');
  
  let adminMsg = `🔔 <b>طلب شحن باقة جديد بانتظار التأكيد!</b>\n\n👤 العميل: ${userMention} (<code>${userId}</code>)\n📦 الباقة ID: ${state.packageId}\n📱 الرقم: ${state.phone}\n💰 السعر النهائي: ${finalPrice} جنيه\n📸 الإيصال: ${state.receipt}`;
  bot.sendMessage(ADMIN_ID, adminMsg, {
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [{ text: '✅ تأكيد (قبول)', callback_data: `approve_order_${newOrder.id}` }, { text: '❌ إلغاء (رفض)', callback_data: `reject_order_${newOrder.id}` }]
      ]
    }
  });
}

function savePackage(chatId, userId, state) {
  const newPackage = {
    id: db.packages.length > 0 ? Math.max(...db.packages.map(p => p.id)) + 1 : 1,
    company_id: state.companyId,
    name: state.packageName,
    price: state.packagePrice,
    is_active: true,
    created_date: new Date().toISOString()
  };
  db.packages.push(newPackage);
  saveDB();
  delete userStates[userId];
  bot.sendMessage(chatId, `✅ تم إضافة باقة ${state.packageName} بنجاح!`);
}

bot.onText(/💡 عرض الاقتراحات/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  let sugs = db.suggestions.filter(s => s.status === 'pending');
  if (sugs.length === 0) {
    bot.sendMessage(chatId, '💡 لا توجد اقتراحات أو شكاوى معلقة حالياً.');
    return;
  }
  let text = '💡 <b>الاقتراحات والشكاوى المعلقة:</b>\n\n';
  sugs.forEach(s => {
    text += `🆔 ID: ${s.id}\n👤 العميل: ${s.user_mention} (<code>${s.user_id}</code>)\n📝 الاقتراح: ${s.content}\n➖➖➖➖➖➖➖\n`;
    bot.sendMessage(chatId, text, {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: '✅ قبول الاقتراح', callback_data: `approve_sug_${s.id}` }, { text: '❌ رفض', callback_data: `reject_sug_${s.id}` }]
        ]
      }
    });
    text = '';
  });
});

bot.onText(/🤖 إدارة خدمة تويست/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  const keyboard = {
    reply_markup: {
      keyboard: [
        ['🔄 تبديل نظام تويست (مجاني/مدفوع)'],
        ['➕ إضافة باقة تويست', '📋 عرض باقات تويست'],
        ['🔙 رجوع']
      ],
      resize_keyboard: true
    }
  };
  let statusText = db.twist_settings.is_paid ? '💳 النظام حالياً: مدفوع (بباقات الأيام والعمليات)' : '🎁 النظام حالياً: مجاني (تجميع كوينز)';
  bot.sendMessage(chatId, `🤖 إدارة خدمة تويست\n\n${statusText}`, keyboard);
});

bot.onText(/🔄 تبديل نظام تويست \(مجاني\/مدفوع\)/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  db.twist_settings.is_paid = !db.twist_settings.is_paid;
  saveDB();
  bot.sendMessage(chatId, `✅ تم تبديل النظام بنجاح!\nالحالة الآن: ${db.twist_settings.is_paid ? '💳 مدفوع' : '🎁 مجاني'}`);
});

bot.onText(/➕ إضافة باقة تويست/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  userStates[userId] = { step: 'add_twist_sub' };
  bot.sendMessage(chatId, '➕ أرسل عدد الأيام وعدد العمليات والسعر هكذا:\n\nمثال: `3 10 25` (تعني 3 أيام، 10 عمليات، بسعر 25 جنيه)', { parse_mode: 'Markdown' });
});

bot.onText(/📋 عرض باقات تويست/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  let subs = db.twist_settings.subscriptions || [];
  if (subs.length === 0) {
    bot.sendMessage(chatId, '⚠️ لا توجد باقات تويست مدفوعة مضافة حالياً.');
    return;
  }
  let text = '📋 باقات تويست المدفوعة الحالية:\n\n';
  subs.forEach((s, idx) => {
    text += `${idx + 1}. اشتراك ${s.days} يوم | ${s.operations} عملية - السعر: ${s.price} جنيه\n`;
  });
  bot.sendMessage(chatId, text);
});

bot.onText(/🏢 إدارة الشركات/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  const keyboard = {
    reply_markup: {
      keyboard: [
        ['➕ إضافة شركة', '❌ حذف شركة'],
        ['📋 قائمة الشركات', '🔙 رجوع']
      ],
      resize_keyboard: true
    }
  };
  bot.sendMessage(chatId, '🏢 إدارة الشركات', keyboard);
});

bot.onText(/➕ إضافة شركة/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  userStates[userId] = { step: 'company_name' };
  bot.sendMessage(chatId, '📝 أرسل اسم الشركة الجديدة:');
});

bot.onText(/❌ حذف شركة/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  const companies = db.companies.filter(c => c.is_active !== false && c.name && !c.name.includes('/admin'));
  if (companies.length === 0) {
    bot.sendMessage(chatId, '⚠️ لا توجد شركات للحذف');
    return;
  }
  const inlineKeyboard = companies.map(c => [{ text: `🗑 حذف: ${c.name}`, callback_data: `delete_company_${c.id}` }]);
  bot.sendMessage(chatId, 'اختر الشركة التي تريد حذفها:', { reply_markup: { inline_keyboard: inlineKeyboard } });
});

bot.onText(/📋 قائمة الشركات/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  const companies = db.companies.filter(c => c.name && !c.name.includes('/admin'));
  if (companies.length === 0) {
    bot.sendMessage(chatId, '⚠️ لا توجد شركات مسجلة');
    return;
  }
  let text = '📋 قائمة الشركات الحالية:\n\n';
  companies.forEach(c => {
    text += `ID: ${c.id}\nالاسم: ${c.name}\nاللوجو: ${c.logo || '📱'}\n➖➖➖➖➖➖➖\n`;
  });
  bot.sendMessage(chatId, text);
});

bot.onText(/📦 إدارة الباقات/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  const keyboard = {
    reply_markup: {
      keyboard: [
        ['➕ إضافة باقة', '❌ حذف باقة'],
        ['📋 قائمة الباقات', '🔙 رجوع']
      ],
      resize_keyboard: true
    }
  };
  bot.sendMessage(chatId, '📦 إدارة الباقات', keyboard);
});

bot.onText(/➕ إضافة باقة/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  const companies = db.companies.filter(c => c.is_active !== false && c.name && !c.name.includes('/admin'));
  if (companies.length === 0) {
    bot.sendMessage(chatId, '⚠️ يجب إضافة شركة أولاً قبل إضافات الباقات!');
    return;
  }
  const inlineKeyboard = companies.map(c => [{ text: c.name, callback_data: `select_company_${c.id}` }]);
  bot.sendMessage(chatId, 'اختر الشركة التابعة لها الباقة:', { reply_markup: { inline_keyboard: inlineKeyboard } });
});

bot.onText(/❌ حذف باقة/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  const packages = db.packages.filter(p => p.is_active !== false);
  if (packages.length === 0) {
    bot.sendMessage(chatId, '⚠️ لا توجد باقات للحذف');
    return;
  }
  const inlineKeyboard = packages.map(p => [{ text: `🗑 حذف: ${p.name}`, callback_data: `delete_package_${p.id}` }]);
  bot.sendMessage(chatId, 'اختر الباقة التي تريد حذفها:', { reply_markup: { inline_keyboard: inlineKeyboard } });
});

bot.onText(/📋 قائمة الباقات/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  const packages = db.packages;
  if (packages.length === 0) {
    bot.sendMessage(chatId, '⚠️ لا توجد باقات مسجلة');
    return;
  }
  let text = '📋 قائمة الباقات الحالية:\n\n';
  packages.forEach(p => {
    const company = db.companies.find(c => c.id === p.company_id);
    text += `ID: ${p.id}\nالشركة: ${company ? company.name : 'غير معروف'}\nالباقة: ${p.name}\nالسعر: ${p.price} جنيه\n➖➖➖➖➖➖➖\n`;
  });
  bot.sendMessage(chatId, text);
});

bot.onText(/🎟 إدارة الكوبونات/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  const keyboard = {
    reply_markup: {
      keyboard: [
        ['➕ إضافة كوبون خصم', '📋 قائمة الكوبونات'],
        ['🔙 رجوع']
      ],
      resize_keyboard: true
    }
  };
  bot.sendMessage(chatId, '🎟 إدارة كوبونات الخصم', keyboard);
});

bot.onText(/➕ إضافة كوبون خصم/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  userStates[userId] = { step: 'add_coupon' };
  bot.sendMessage(chatId, '🎟 أرسل كود الكوبون وقيمة الخصم بالجنيه هكذا:\n\nمثال: `QENA50 10`', { parse_mode: 'Markdown' });
});

bot.onText(/📋 قائمة الكوبونات/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  let coupons = db.coupons || [];
  if (coupons.length === 0) {
    bot.sendMessage(chatId, '⚠️ لا توجد كوبونات خصم مسجلة حالياً.');
    return;
  }
  let text = '📋 كوبونات الخصم الحالية:\n\n';
  coupons.forEach((c, idx) => {
    text += `${idx + 1}. الكود: <b>${c.code}</b> | الخصم: ${c.discount} جنيه\n`;
  });
  bot.sendMessage(chatId, text, { parse_mode: 'HTML' });
});

bot.onText(/🤖 حالة الذكاء الاصطناعي/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  db.settings.ai_bot_enabled = !db.settings.ai_bot_enabled;
  saveDB();
  bot.sendMessage(chatId, `🤖 تم تغيير حالة المساعد الذكي بنجاح!\nالحالة الآن: ${db.settings.ai_bot_enabled ? '✅ مَفْعَّل' : '❌ مُعَطَّل'}`);
});

bot.onText(/📋 الطلبات/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  const orders = db.orders.filter(o => o.status === 'pending');
  if (orders.length === 0) {
    bot.sendMessage(chatId, '📋 لا توجد طلبات معلقة');
    return;
  }
  let text = '📋 الطلبات المعلقة بانتظار المراجعة:\n\n';
  orders.forEach(o => {
    text += `🆔 ${o.id}\n👤 العميل: ${o.user_mention} (<code>${o.user_id}</code>)\n📦 الباقة: ${o.package_id}\n📱 الرقم: ${o.phone}\n💰 السعر: ${o.final_price} جنيه\n📸 الإيصال: ${o.receipt}\n➖➖➖➖➖➖➖\n`;
  });
  bot.sendMessage(chatId, text, { parse_mode: 'HTML' });
});

bot.onText(/📊 إحصائيات/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  let totalRevenue = db.orders.filter(o => o.status === 'approved').reduce((sum, o) => sum + (o.final_price || 0), 0);
  const stats = {
    users: db.users.length,
    companies: db.companies.filter(c => c.name && !c.name.includes('/admin')).length,
    packages: db.packages.filter(p => p.is_active !== false).length,
    orders: db.orders.length,
    revenue: totalRevenue
  };
  bot.sendMessage(chatId, `📊 الإحصائيات والأرباح الشاملة\n\n👥 إجمالي المستخدمين: ${stats.users}\n🏢 الشركات: ${stats.companies}\n📦 الباقات: ${stats.packages}\n📋 إجمالي الطلبات: ${stats.orders}\n💵 إجمالي الأرباح المؤكدة: ${stats.revenue} جنيه`);
});

bot.onText(/👥 المستخدمين/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  const users = db.users;
  if (users.length === 0) {
    bot.sendMessage(chatId, '⚠️ لا يوجد مستخدمين مسجلين');
    return;
  }
  let text = `👥 المستخدمين (${users.length}):\n\n`;
  users.forEach(u => {
    text += `🆔 ${u.user_id}\n👤 ${u.first_name}\n📱 @${u.username}\n➖➖➖➖➖➖➖\n`;
  });
  bot.sendMessage(chatId, text);
});

bot.onText(/📢 بث عام/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  userStates[userId] = { step: 'broadcast' };
  bot.sendMessage(chatId, '📢 أرسل رسالة البث العام لجميع المستخدمين:');
});

bot.onText(/⚙️ الإعدادات/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  const keyboard = {
    reply_markup: {
      keyboard: [
        ['✏️ تعديل رسالة الترحيب'],
        ['➕ إضافة قناة إجبارية', '❌ حذف قناة إجبارية'],
        ['📋 القنوات الإضافية', '💰 أسعار الاشتراك'],
        ['🔙 رجوع']
      ],
      resize_keyboard: true
    }
  };
  bot.sendMessage(chatId, '⚙️ لوحة الإعدادات وقنوات الاشتراك رسالة الترحيب', keyboard);
});

bot.onText(/✏️ تعديل رسالة الترحيب/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  userStates[userId] = { step: 'edit_welcome' };
  bot.sendMessage(chatId, `💬 أرسل نص رسالة الترحيب الجديد (الحالية:\n\n${db.settings.welcome_message}):`);
});

bot.onText(/➕ إضافة قناة إجبارية/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  userStates[userId] = { step: 'add_extra_channel' };
  bot.sendMessage(chatId, '➕ أرسل معرف القناة الإضافية فقط (مثال: @mychannel):');
});

bot.onText(/❌ حذف قناة إجبارية/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  if (!isAdmin(userId)) return;
  let extras = db.settings.extra_channels || [];
  if (extras.length === 0) {
    bot.sendMessage(chatId, '⚠️ لا توجد قنوات إضافية مضافة لحذفها.');
    return;
  }
  let inlineKeyboard = extras.map((ch, idx) => [{ text: `🗑 حذف: ${ch}`, callback_data: `del_extra_${idx}` }]);
  bot.sendMessage(chatId, '🗑 اختر القناة الإضافية التي تريد حذفها:', { rep
