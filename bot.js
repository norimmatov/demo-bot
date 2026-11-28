const http = require("http");
const crypto = require("crypto");
const { Telegraf, Markup } = require("telegraf");

const cfg = require("./config");
const db = require("./db");
const { BTN, MAIN_BUTTONS, getMainMenu } = require("./keyboards");
const {
  fmt,
  STATUS,
  formatDate,
  calcDelivery,
  buildReceipt,
  render,
  itemTitle,
  perfumeCard,
  variantPrice,
  variantLabel,
  itemVariants,
  priceTag,
  num,
  isAdmin,
} = require("./helpers");
const { setupAdminHandlers, notifyAdmins } = require("./admin");

if (!cfg.BOT_TOKEN) {
  throw new Error("BOT_TOKEN Environment Variables ichida ko'rsatilishi shart");
}

const bot = new Telegraf(cfg.BOT_TOKEN);

const carts = new Map(); // uid -> { itemId: qty } (xotira keshi; asl nusxa bazada)
const orderSteps = new Map(); // uid -> buyurtma jarayoni holati
const processing = new Set(); // ikki marta bosilishdan himoya

const MAX_QTY = 50;
const NOTE_MAX = 300;
const ignore = () => {};
const ack = (ctx, text, alert) =>
  ctx.answerCbQuery(text, alert ? { show_alert: true } : undefined).catch(ignore);

// Savat bazadan yuklanadi, shuning uchun Render uxlab qolsa ham yo'qolmaydi
async function getCart(uid) {
  if (!carts.has(uid)) {
    const loaded = await db.loadCart(uid);
    // eski savat kalitlari (variantsiz) = original flakon
    for (const k of Object.keys(loaded)) {
      if (!k.includes("~")) {
        loaded[`${k}~o`] = (loaded[`${k}~o`] || 0) + loaded[k];
        delete loaded[k];
      }
    }
    if (!carts.has(uid)) carts.set(uid, loaded);
  }
  return carts.get(uid);
}

const saveCart = (uid) =>
  db.saveCart(uid, carts.get(uid) || {}).catch((e) => console.error("Savat saqlanmadi:", e.message));

const clearOrder = (uid) => {
  orderSteps.delete(uid);
  processing.delete(uid);
};

const clientName = (u) =>
  [u.first_name, u.last_name].filter(Boolean).join(" ") || u.username || String(u.id);

// +998901234567 ko'rinishiga keltiradi; 9 xonali (90 123 45 67) raqamga 998 qo'shadi
function normPhone(raw) {
  let d = String(raw).replace(/\D/g, "");
  if (d.length === 9) d = "998" + d;
  return d.length >= 11 && d.length <= 15 ? "+" + d : null;
}

// =====================================
// SAVAT (narxlar har safar bazadan olinadi)
// =====================================

async function cartInfo(uid) {
  const cart = await getCart(uid);
  const keys = Object.keys(cart); // kalit: "atirId~variant" (masalan i12ab~r3)
  const found = await db.getItemsByIds([...new Set(keys.map((k) => k.split("~")[0]))]);
  const map = new Map(found.map((i) => [i.id, i]));

  const list = [];
  const removed = [];
  let subtotal = 0;
  let dirty = false;

  for (const key of keys) {
    const [id, vk = "o"] = key.split("~");
    const qty = cart[key];
    const item = map.get(id);
    const price = item && item.available ? variantPrice(item, vk) : 0;

    if (!price) {
      removed.push(item ? `${itemTitle(item)} (${variantLabel(item, vk)})` : "O‘chirilgan atir");
      delete cart[key];
      dirty = true;
      continue;
    }

    if (!Number.isInteger(qty) || qty <= 0) {
      delete cart[key];
      dirty = true;
      continue;
    }

    subtotal += price * qty;
    list.push({ id: key, name: `${itemTitle(item)} — ${variantLabel(item, vk)}`, price, qty });
  }

  if (dirty) await saveCart(uid);

  const settings = await db.getSettings();
  const delivery = calcDelivery(subtotal, settings);

  return { empty: list.length === 0, list, removed, subtotal, delivery, total: subtotal + delivery, settings };
}

const linesText = (list) =>
  list.map((i) => `• ${i.name} × ${i.qty} = ${fmt(i.price * i.qty)}`).join("\n");

const deliveryText = (info) => (info.delivery > 0 ? fmt(info.delivery) : "Bepul");

async function showCart(ctx) {
  const info = await cartInfo(ctx.from.id);
  const note = info.removed.length
    ? `⚠️ Mavjud bo‘lmagan atirlar savatdan olib tashlandi: ${info.removed.join(", ")}\n\n`
    : "";

  if (info.empty) {
    return render(
      ctx,
      `${note}Savat hozircha bo‘sh 🙂`,
      Markup.inlineKeyboard([[Markup.button.callback("🛍 Katalogga o‘tish", "menu")]])
    );
  }

  const s = info.settings;
  let hint = "";
  if (s.freeDeliveryFrom > 0 && info.subtotal < s.freeDeliveryFrom) {
    hint = `\n💡 Yana ${fmt(s.freeDeliveryFrom - info.subtotal)} qo‘shsangiz, yetkazib berish bepul!`;
  }

  const text =
    `${note}🛒 SAVATINGIZ\n\n${linesText(info.list)}\n\n` +
    `━━━━━━━━━━━━━━\n` +
    `🧴 Atirlar: ${fmt(info.subtotal)}\n` +
    `🚚 Yetkazib berish: ${deliveryText(info)}${hint}\n` +
    `💰 Jami: ${fmt(info.total)}`;

  const rows = [];
  for (const i of info.list) {
    rows.push([
      Markup.button.callback("➖", `dec:${i.id}:c`),
      Markup.button.callback(`${i.name} × ${i.qty}`, "noop"),
      Markup.button.callback("➕", `inc:${i.id}:c`),
    ]);
  }
  rows.push([Markup.button.callback("✅ Buyurtma berish", "order")]);
  rows.push([
    Markup.button.callback("🗑 Tozalash", "clear"),
    Markup.button.callback("🛍 Katalog", "menu"),
  ]);

  return render(ctx, text, Markup.inlineKeyboard(rows));
}

// =====================================
// KATALOG: kategoriya -> atirlar (sahifalab) -> atir kartochkasi
// =====================================

async function showCategories(ctx) {
  const cats = await db.getCatalogCategories();

  if (!cats.length) {
    const hint = isAdmin(ctx.from.id)
      ? "\n\n👑 Admin: atirlarni qo‘shish uchun /import (Excel fayl) yoki Admin Panel → 🧴 Atirlar."
      : "";
    return render(ctx, `Hozircha katalog bo‘sh 🙂${hint}`);
  }

  const rows = cats.map((c) => [Markup.button.callback(c.name, `cat:${c.cid}:0`)]);
  rows.push([
    Markup.button.callback("🔎 Qidirish", "search"),
    Markup.button.callback("🛒 Savat", "cart"),
  ]);

  return render(ctx, "📂 Kategoriyani tanlang:", Markup.inlineKeyboard(rows));
}

async function showCategory(ctx, cid, page = 0) {
  const cat = await db.getCategory(cid);
  if (!cat) return showCategories(ctx);

  const data = await db.getItemsPage(cat.name, page);
  if (!data.total) return showCategories(ctx);

  const rows = data.items.map((i) => [
    Markup.button.callback(
      i.available ? `${itemTitle(i)} — ${priceTag(i)}` : `❌ ${itemTitle(i)} (tugagan)`,
      `item:${i.id}:${cat.cid}:${data.page}`
    ),
  ]);

  if (data.pages > 1) {
    const nav = [];
    if (data.page > 0) nav.push(Markup.button.callback("◀️ Oldingi", `cat:${cat.cid}:${data.page - 1}`));
    nav.push(Markup.button.callback(`${data.page + 1}/${data.pages}`, "noop"));
    if (data.page < data.pages - 1) nav.push(Markup.button.callback("Keyingi ▶️", `cat:${cat.cid}:${data.page + 1}`));
    rows.push(nav);
  }

  rows.push([
    Markup.button.callback("⬅️ Kategoriyalar", "menu"),
    Markup.button.callback("🛒 Savat", "cart"),
  ]);

  return render(ctx, `${cat.name} (${data.total} ta)\n\nAtirni tanlang:`, Markup.inlineKeyboard(rows));
}

// Har bir variant uchun alohida qator: [➖] [Surt. 3gr · 70 000 ×2] [➕]
function cardKeyboard(item, cart, back) {
  const rows = [];

  for (const v of item.available ? itemVariants(item) : []) {
    const key = `${item.id}~${v.k}`;
    const qty = cart[key] || 0;
    rows.push([
      Markup.button.callback("➖", `dec:${key}:i`),
      Markup.button.callback(`${v.icon} ${v.short} · ${num(v.price)}${qty ? ` ×${qty}` : ""}`, "noop"),
      Markup.button.callback("➕", `inc:${key}:i`),
    ]);
  }

  rows.push([Markup.button.callback("🛒 Savatni ko‘rish", "cart")]);
  rows.push([Markup.button.callback("⬅️ Orqaga", back)]); // oxirgi qator doim "orqaga" (backOf shunga tayanadi)

  return Markup.inlineKeyboard(rows);
}

// Atir kartochkasidagi "Orqaga" tugmasining callback'i (qaysi sahifaga qaytishni eslab qoladi)
function backOf(ctx) {
  const rows = ctx.callbackQuery?.message?.reply_markup?.inline_keyboard || [];
  const data = rows[rows.length - 1]?.[0]?.callback_data;
  return data && /^(cat:|menu$)/.test(data) ? data : "menu";
}

async function categoryIdOf(item) {
  const cat = await db.getCategoryByName(item.category);
  return cat ? cat.cid : null;
}

// =====================================
// QIDIRUV (hech qanday holat saqlanmaydi: mijoz yozgan oddiy matn qidiruv hisoblanadi)
// =====================================

const promptSearch = (ctx) =>
  ctx.reply("🔎 Atir nomi, brend yoki KODini yozib yuboring (masalan: A34, sauvage, dior):");

async function showSearch(ctx, raw) {
  const q = raw.replace(/\s+/g, " ").trim().slice(0, 40);
  if (q.length < 2) return ctx.reply("Kamida 2 ta harf yozing 🙂");

  // Kod aniq mos kelsa, to'g'ridan-to'g'ri atir kartochkasini ochamiz
  const exact = await db.getItemByCode(q);
  if (exact) {
    const cid = await categoryIdOf(exact);
    const cart = await getCart(ctx.from.id);
    return render(ctx, perfumeCard(exact), cardKeyboard(exact, cart, cid ? `cat:${cid}:0` : "menu"), exact.photo);
  }

  const { items, total } = await db.searchItems(q);
  const tail = [
    Markup.button.callback("🔎 Yangi qidiruv", "search"),
    Markup.button.callback("🛍 Katalog", "menu"),
  ];

  if (!total) {
    return ctx.reply(
      `“${q}” bo‘yicha hech narsa topilmadi.\nBoshqacha yozib ko‘ring yoki katalogdan tanlang.`,
      Markup.inlineKeyboard([tail])
    );
  }

  const rows = items.map((i) => [
    Markup.button.callback(
      i.available ? `${itemTitle(i)} — ${priceTag(i)}` : `❌ ${itemTitle(i)} (tugagan)`,
      `item:${i.id}`
    ),
  ]);
  rows.push(tail);

  const more = total > items.length ? `\n(Eng mos ${items.length} tasi ko‘rsatildi, aniqroq yozing)` : "";
  return ctx.reply(`🔎 “${q}” bo‘yicha ${total} ta natija:${more}`, Markup.inlineKeyboard(rows));
}

// =====================================
// ADMIN
// =====================================

setupAdminHandlers(bot);

// =====================================
// ASOSIY BUYRUQLAR
// =====================================

bot.start(async (ctx) => {
  clearOrder(ctx.from.id);

  await ctx.reply(
    `Assalomu alaykum, ${ctx.from.first_name}! 👋\n\n${cfg.SHOP_NAME} botiga xush kelibsiz!\nAtir tanlash uchun "${BTN.CATALOG}" tugmasini bosing.`,
    getMainMenu(ctx.from.id)
  );
});

bot.command("id", (ctx) => ctx.reply(`ID: ${ctx.chat.id}`));

// Qaysi versiya ishlayotganini tekshirish uchun
bot.command("version", (ctx) =>
  ctx.reply(`🧴 ${cfg.SHOP_NAME} · parfum boti v${require("./package.json").version}`)
);

async function cancelOrderFlow(ctx) {
  clearOrder(ctx.from.id);
  return ctx.reply("Buyurtma jarayoni bekor qilindi ❌\nSavatingiz saqlanib qoldi.", getMainMenu(ctx.from.id));
}

bot.command("cancel", cancelOrderFlow);
bot.hears(BTN.CANCEL, cancelOrderFlow);

bot.hears(BTN.INFO, async (ctx) => {
  const s = await db.getSettings();
  await ctx.reply(s.info);
});

bot.hears(BTN.CATALOG, (ctx) => showCategories(ctx));

// Eski versiyadan qolgan "🍽 Menyu" tugmasi: yangi menyuni qayta yuboramiz
bot.hears(["🍽 Menyu", "Menyu"], async (ctx) => {
  await ctx.reply("🧴 Menyu yangilandi 👇", getMainMenu(ctx.from.id));
  return showCategories(ctx);
});
bot.hears(BTN.CART, (ctx) => showCart(ctx));
bot.hears(BTN.SEARCH, (ctx) => promptSearch(ctx));

bot.hears(BTN.ORDERS, async (ctx) => {
  const orders = await db.getUserOrders(ctx.from.id, 5);

  if (!orders.length) return ctx.reply("Sizda hali buyurtmalar yo‘q 🙂");

  const text = orders
    .map((o) => {
      const st = STATUS[o.status] || STATUS.accepted;
      return `${st.icon} #${o.orderId} — ${fmt(o.total)}\n    ${formatDate(o.createdAt)} · ${st.label}`;
    })
    .join("\n\n");

  return ctx.reply(`📦 Oxirgi buyurtmalaringiz:\n\n${text}`);
});

// =====================================
// INLINE TUGMALAR: KATALOG / SAVAT
// =====================================

bot.action("noop", (ctx) => ack(ctx));

bot.action("menu", async (ctx) => {
  await ack(ctx);
  return showCategories(ctx);
});

bot.action("search", async (ctx) => {
  await ack(ctx);
  return promptSearch(ctx);
});

bot.action("cart", async (ctx) => {
  await ack(ctx);
  return showCart(ctx);
});

bot.action(/^cat:([^:]+)(?::(\d+))?$/, async (ctx) => {
  await ack(ctx);
  return showCategory(ctx, ctx.match[1], Number(ctx.match[2]) || 0);
});

bot.action(/^item:([^:]+)(?::([^:]+):(\d+))?$/, async (ctx) => {
  const item = await db.getItem(ctx.match[1]);

  if (!item) {
    await ack(ctx, "Atir topilmadi!");
    return showCategories(ctx);
  }

  await ack(ctx);

  const cid = ctx.match[2] || (await categoryIdOf(item));
  const back = cid ? `cat:${cid}:${ctx.match[3] || 0}` : "menu";
  const cart = await getCart(ctx.from.id);

  return render(ctx, perfumeCard(item), cardKeyboard(item, cart, back), item.photo);
});

bot.action(/^(inc|dec):([^:]+):(i|c)$/, async (ctx) => {
  const [, op, key, where] = ctx.match;
  const [id, vk = "o"] = key.split("~");
  const uid = ctx.from.id;
  const cart = await getCart(uid);
  const item = await db.getItem(id);

  if (op === "inc") {
    if (!item) return ack(ctx, "Atir topilmadi!");
    if (!item.available) return ack(ctx, "Bu atir hozircha tugagan ❌", true);
    if (!variantPrice(item, vk)) return ack(ctx, "Bu variant mavjud emas");
    if ((cart[key] || 0) >= MAX_QTY) return ack(ctx, `Maksimum ${MAX_QTY} ta`);
    cart[key] = (cart[key] || 0) + 1;
  } else {
    if (!cart[key]) return ack(ctx);
    cart[key] -= 1;
    if (cart[key] <= 0) delete cart[key];
  }

  await saveCart(uid);
  await ack(ctx);

  if (where === "i" && item) {
    return ctx.editMessageReplyMarkup(cardKeyboard(item, cart, backOf(ctx)).reply_markup).catch(ignore);
  }

  return showCart(ctx);
});

bot.action("clear", async (ctx) => {
  carts.delete(ctx.from.id);
  await saveCart(ctx.from.id);
  await ack(ctx, "Savat tozalandi 🗑");
  return showCart(ctx);
});

// =====================================
// BUYURTMA BERISH: telefon -> manzil -> to'lov -> izoh -> tasdiqlash
// =====================================

bot.action("order", async (ctx) => {
  const uid = ctx.from.id;
  const info = await cartInfo(uid);

  if (info.empty) return ack(ctx, "Savatingiz bo‘sh!");

  if (info.settings.minOrder > 0 && info.subtotal < info.settings.minOrder) {
    return ack(ctx, `Minimal buyurtma summasi: ${fmt(info.settings.minOrder)}`, true);
  }

  await ack(ctx);

  if (info.removed.length) {
    await ctx.reply(`⚠️ Mavjud bo‘lmagan atirlar savatdan olib tashlandi: ${info.removed.join(", ")}`);
  }

  const last = await db.getLastOrder(uid);
  orderSteps.set(uid, { step: "WAIT_CONTACT", last });

  return ctx.reply(
    "📞 Buyurtmani rasmiylashtirish uchun telefon raqamingizni yuboring:",
    Markup.keyboard([[Markup.button.contactRequest("📱 Raqamni yuborish")], [BTN.CANCEL]]).resize()
  );
});

function shortAddress(addr) {
  if (addr.startsWith("📍 Geo-Manzil")) return "xaritadagi joylashuv";
  return addr.length > 30 ? addr.slice(0, 30) + "…" : addr;
}

async function askAddress(ctx, state) {
  state.step = "WAIT_ADDRESS";

  const rows = [[Markup.button.locationRequest("📍 Joylashuvni yuborish")], [BTN.MANUAL]];

  state.lastBtn = null;
  if (state.last && state.last.address) {
    state.lastBtn = `🔁 Oxirgi manzil: ${shortAddress(state.last.address)}`;
    rows.push([state.lastBtn]);
  }

  rows.push([BTN.CANCEL]);

  return ctx.reply("📍 Yetkazib berish manzilini qanday yubormoqchisiz?", Markup.keyboard(rows).resize());
}

async function goToPayment(ctx, state, intro) {
  state.step = "WAIT_PAYMENT";

  await ctx.reply(intro, Markup.removeKeyboard());

  return ctx.reply(
    "💳 To‘lov turini tanlang:",
    Markup.inlineKeyboard([
      [Markup.button.callback("💵 Naqd pul", "pay:cash")],
      [Markup.button.callback("💳 Karta orqali", "pay:card")],
      [Markup.button.callback("❌ Bekor qilish", "ord_cancel")],
    ])
  );
}

// Do'konga izoh (ixtiyoriy)
function askNote(ctx, state) {
  state.step = "WAIT_NOTE";
  state.promptId = ctx.callbackQuery?.message?.message_id;

  const current = state.note ? `\n\nHozirgi izoh: ${state.note}` : "";

  return render(
    ctx,
    "📝 Do‘konga izohingiz bormi?\n(masalan: sovg‘a qutisiga solib bering, kechqurun yetkazing)\n\n" +
      `Izohni yozib yuboring (${NOTE_MAX} belgigacha) yoki pastdagi tugmani bosing.${current}`,
    Markup.inlineKeyboard([
      [Markup.button.callback("⏭ Izohsiz davom etish", "note:skip")],
      [Markup.button.callback("❌ Bekor qilish", "ord_cancel")],
    ])
  );
}

async function acceptPhone(ctx, state, rawPhone) {
  const phone = normPhone(rawPhone);
  if (!phone) return ctx.reply("Raqam noto‘g‘ri. Masalan: +998901234567");

  state.phone = phone;
  return askAddress(ctx, state);
}

bot.on("contact", async (ctx) => {
  const uid = ctx.from.id;
  const state = orderSteps.get(uid);

  if (!state) return ctx.reply("Buyurtma jarayoni topilmadi. Savatdan qayta boshlang 🛒", getMainMenu(uid));
  if (state.step !== "WAIT_CONTACT") return;

  const contact = ctx.message.contact;

  if (contact.user_id && contact.user_id !== uid) {
    return ctx.reply("Iltimos, o‘zingizning telefon raqamingizni yuboring.");
  }

  return acceptPhone(ctx, state, contact.phone_number);
});

bot.on("location", async (ctx) => {
  const uid = ctx.from.id;
  const state = orderSteps.get(uid);

  if (!state || state.step !== "WAIT_ADDRESS") return;

  const { latitude, longitude } = ctx.message.location;

  state.address = `📍 Geo-Manzil: https://maps.google.com/?q=${latitude},${longitude}`;
  state.locationCoords = { latitude, longitude };

  return goToPayment(ctx, state, "Joylashuv qabul qilindi ✅");
});

bot.on("text", async (ctx, next) => {
  const uid = ctx.from.id;
  const state = orderSteps.get(uid);

  if (!state) return next();

  const text = ctx.message.text.trim();

  // Asosiy tugmalar jarayon ichida manzil/telefon/izoh bo'lib ketmasin
  if (text.startsWith("/") || MAIN_BUTTONS.includes(text)) return next();

  if (state.step === "WAIT_CONTACT") {
    if (/^\+?\d[\d\s\-()]{8,16}$/.test(text)) return acceptPhone(ctx, state, text);
    return ctx.reply("Telefon raqamini tugma orqali yuboring yoki yozing. Masalan: +998901234567");
  }

  if (state.step === "WAIT_ADDRESS") {
    if (text === BTN.MANUAL) {
      state.step = "WAIT_TEXT_ADDRESS";
      return ctx.reply(
        "Iltimos, manzilingizni batafsil yozib yuboring (ko‘cha, uy, mo‘ljal):",
        Markup.keyboard([[BTN.CANCEL]]).resize()
      );
    }

    if (state.lastBtn && text === state.lastBtn) {
      state.address = state.last.address;
      state.locationCoords =
        state.last.locationCoords && state.last.locationCoords.latitude != null
          ? state.last.locationCoords
          : undefined;
      return goToPayment(ctx, state, "Manzil qabul qilindi ✅");
    }

    return ctx.reply("Iltimos, pastdagi tugmalardan birini tanlang 👇");
  }

  if (state.step === "WAIT_TEXT_ADDRESS") {
    if (text.length < 5) return ctx.reply("Iltimos, manzilni to‘liqroq yozing.");
    if (text.length > 250) return ctx.reply("Manzil juda uzun. Qisqaroq yozing.");

    state.address = text;
    state.locationCoords = undefined;

    return goToPayment(ctx, state, "Manzil qabul qilindi ✅");
  }

  if (state.step === "WAIT_NOTE") {
    if (text.length > NOTE_MAX) {
      return ctx.reply(`Izoh juda uzun (${text.length}/${NOTE_MAX}). Qisqaroq yozing.`);
    }

    state.note = text;

    if (state.promptId) {
      ctx.telegram
        .editMessageReplyMarkup(ctx.chat.id, state.promptId, undefined, { inline_keyboard: [] })
        .catch(ignore);
    }

    return showSummary(ctx, uid, state);
  }

  if (state.step === "WAIT_PAYMENT" || state.step === "WAIT_CONFIRM") {
    return ctx.reply("Iltimos, yuqoridagi tugmalardan birini tanlang 👆");
  }

  return next();
});

async function showSummary(ctx, uid, state, prefix = "") {
  const info = await cartInfo(uid);

  if (info.empty) {
    clearOrder(uid);
    await ctx.reply("Savat bo‘sh.", getMainMenu(uid));
    return;
  }

  state.step = "WAIT_CONFIRM";
  state.expectedTotal = info.total;

  const text =
    `${prefix}📋 BUYURTMANI TEKSHIRING\n\n` +
    `${linesText(info.list)}\n\n` +
    `━━━━━━━━━━━━━━\n` +
    `🧴 Atirlar: ${fmt(info.subtotal)}\n` +
    `🚚 Yetkazib berish: ${deliveryText(info)}\n` +
    `💰 Jami: ${fmt(info.total)}\n` +
    `━━━━━━━━━━━━━━\n` +
    `📞 Tel: ${state.phone}\n` +
    `📍 Manzil: ${state.address}\n` +
    `💳 To‘lov: ${state.payment}` +
    (state.note ? `\n📝 Izoh: ${state.note}` : "");

  return render(
    ctx,
    text,
    Markup.inlineKeyboard([
      [Markup.button.callback("✅ Tasdiqlash", "ord_ok")],
      [Markup.button.callback(state.note ? "📝 Izohni o‘zgartirish" : "📝 Izoh qo‘shish", "note:edit")],
      [Markup.button.callback("❌ Bekor qilish", "ord_cancel")],
    ])
  );
}

bot.action(/^pay:(cash|card)$/, async (ctx) => {
  const uid = ctx.from.id;
  const state = orderSteps.get(uid);

  if (!state || !["WAIT_PAYMENT", "WAIT_CONFIRM"].includes(state.step) || !state.phone || !state.address) {
    return ack(ctx, "Avval telefon va manzilni kiriting!", true);
  }

  await ack(ctx);

  const firstTime = state.step === "WAIT_PAYMENT";
  state.paymentType = ctx.match[1];
  state.payment = state.paymentType === "cash" ? "💵 Naqd pul" : "💳 Karta orqali";

  return firstTime ? askNote(ctx, state) : showSummary(ctx, uid, state);
});

bot.action(/^note:(skip|edit)$/, async (ctx) => {
  const uid = ctx.from.id;
  const state = orderSteps.get(uid);

  if (!state || !state.phone || !state.address || !state.payment) {
    return ack(ctx, "Buyurtma jarayoni topilmadi. Savatdan qayta boshlang.", true);
  }

  if (ctx.match[1] === "edit") {
    await ack(ctx);
    return askNote(ctx, state);
  }

  if (state.step !== "WAIT_NOTE") return ack(ctx, "Bu tugma eskirgan.");

  await ack(ctx);
  state.note = "";
  return showSummary(ctx, uid, state);
});

bot.action("ord_cancel", async (ctx) => {
  await ack(ctx, "Bekor qilindi");
  clearOrder(ctx.from.id);
  await render(ctx, "Buyurtma bekor qilindi ❌");
  return ctx.reply("Savatingiz saqlanib qoldi.", getMainMenu(ctx.from.id));
});

bot.action("ord_ok", async (ctx) => {
  const uid = ctx.from.id;

  if (processing.has(uid)) return ack(ctx, "Buyurtmangiz qayta ishlanmoqda...");

  const state = orderSteps.get(uid);
  if (!state || state.step !== "WAIT_CONFIRM") {
    return ack(ctx, "Buyurtma jarayoni topilmadi. Savatdan qayta boshlang.", true);
  }

  processing.add(uid);

  try {
    const info = await cartInfo(uid);

    if (info.empty) {
      await ack(ctx, "Savatingiz bo‘sh!");
      clearOrder(uid);
      return ctx.reply("Savat bo‘sh.", getMainMenu(uid));
    }

    // Admin narxni o'zgartirgan bo'lsa, mijoz yangi summani ko'rib tasdiqlaydi
    if (info.total !== state.expectedTotal) {
      await ack(ctx, "Narxlar yangilandi!", true);
      return showSummary(ctx, uid, state, "⚠️ Katalog o‘zgargani uchun summa yangilandi.\n\n");
    }

    const orderId = await db.getNextOrderId();

    const order = await db.saveOrder({
      orderId,
      telegramId: uid,
      clientName: clientName(ctx.from),
      phone: state.phone,
      address: state.address,
      locationCoords: state.locationCoords || undefined,
      payment: state.payment,
      paymentType: state.paymentType,
      note: state.note || "",
      items: info.list,
      itemsText: linesText(info.list),
      subtotal: info.subtotal,
      deliveryFee: info.delivery,
      total: info.total,
      status: "accepted",
    });

    // Buyurtma saqlandi: savatni darhol tozalaymiz (takroriy buyurtmadan himoya)
    carts.delete(uid);
    await saveCart(uid);
    clearOrder(uid);

    await ack(ctx, "Buyurtma qabul qilindi ✅");
    await render(ctx, `✅ Buyurtmangiz #${orderId} qabul qilindi!`);
    await ctx.reply(buildReceipt(order), getMainMenu(uid));

    const sent = await notifyAdmins(ctx.telegram, order);
    if (!sent) {
      console.warn(`Buyurtma #${orderId} hech bir adminga yuborilmadi! ADMIN_ID ni tekshiring.`);
    }

    console.log(`Buyurtma #${orderId} yakunlandi. Mijoz: ${uid}`);
  } catch (err) {
    console.error("Buyurtmani yakunlash xatosi:", err);
    await ctx
      .reply("Buyurtmani rasmiylashtirishda xatolik yuz berdi. Iltimos, qayta urinib ko‘ring.")
      .catch(ignore);
  } finally {
    processing.delete(uid);
  }
});

// Hech qaysi handlerga tushmagan oddiy matn = atir qidiruvi
bot.on("text", (ctx) => {
  const q = ctx.message.text.trim();
  if (q.startsWith("/")) {
    return ctx.reply("Kerakli bo‘limni pastdagi tugmalardan tanlang 👇", getMainMenu(ctx.from.id));
  }
  return showSearch(ctx, q);
});

// =====================================
// XATOLIKLAR
// =====================================

bot.catch((err, ctx) => {
  console.error(`Telegram bot xatosi (${ctx.updateType}):`, err);
});

// =====================================
// SERVER (Render uchun): webhook yoki polling
// =====================================

const secret = crypto
  .createHash("sha256")
  .update(String(cfg.BOT_TOKEN))
  .digest("hex")
  .slice(0, 40);
const hookPath = `/tg/${secret}`;

let webhookHandler = null;

const server = http.createServer((req, res) => {
  if (webhookHandler && req.method === "POST" && req.url === hookPath) {
    return webhookHandler(req, res);
  }

  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Bot muvaffaqiyatli ishlamoqda! 🚀");
});

async function start() {
  server.listen(cfg.PORT, () => {
    console.log(`HTTP server ${cfg.PORT}-portda ishlamoqda.`);
  });

  await db.initDB();

  const base = cfg.WEBHOOK_URL.replace(/\/+$/, "");

  if (base && !cfg.USE_POLLING) {
    bot.botInfo = await bot.telegram.getMe();
    webhookHandler = bot.webhookCallback(hookPath, { secretToken: secret });
    await bot.telegram.setWebhook(base + hookPath, { secret_token: secret });
    console.log("Bot webhook rejimida ishga tushdi ✅");
  } else {
    bot.launch().catch((err) => {
      console.error("Botni ishga tushirishda xato:", err);
      process.exit(1);
    });
    console.log("Bot polling rejimida ishga tushdi ✅");
  }
}

async function shutdown(signal) {
  console.log(`${signal}: Bot to‘xtatilmoqda...`);

  try {
    bot.stop(signal);
  } catch (err) {
    // webhook rejimida bot.stop() xato berishi normal
  }

  server.close(() => {
    console.log("HTTP server yopildi.");
    process.exit(0);
  });

  setTimeout(() => process.exit(1), 10000).unref();
}

if (require.main === module) {
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));

  start().catch((err) => {
    console.error("Ishga tushirish xatosi:", err);
    process.exit(1);
  });
}

module.exports = { bot };
