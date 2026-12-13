const http = require("http");
const crypto = require("crypto");
const { Telegraf, Markup } = require("telegraf");

const cfg = require("./config");
const db = require("./db");
const { BTN, MAIN_BUTTONS, getMainMenu } = require("./keyboards");
const {
  fmt,
  STATUS,
  BRANCHES,
  getBranch,
  formatDate,
  calcDelivery,
  buildReceipt,
  render,
  itemTitle,
  foodCard,
  promoCard,
  itemVariants,
  priceTag,
} = require("./helpers");
const { setupAdminHandlers, notifyAdmins } = require("./admin");

if (!cfg.BOT_TOKEN) {
  throw new Error("BOT_TOKEN Environment Variables ichida ko'rsatilishi shart");
}

const bot = new Telegraf(cfg.BOT_TOKEN);

const carts = new Map(); // uid -> { "itemId~variantIdx": qty }
const orderSteps = new Map(); // uid -> buyurtma jarayoni holati
const processing = new Set(); // ikki marta bosilishdan himoya

const MAX_QTY = 50;
const NOTE_MAX = 300;
const ignore = () => {};
const ack = (ctx, text, alert) =>
  ctx.answerCbQuery(text, alert ? { show_alert: true } : undefined).catch(ignore);

async function getCart(uid) {
  if (!carts.has(uid)) {
    const loaded = await db.loadCart(uid);
    carts.set(uid, loaded);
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

function normPhone(raw) {
  let d = String(raw).replace(/\D/g, "");
  if (d.length === 9) d = "998" + d;
  return d.length >= 11 && d.length <= 15 ? "+" + d : null;
}

// =====================================
// SAVAT
// =====================================

async function cartInfo(uid) {
  const cart = await getCart(uid);
  const keys = Object.keys(cart);
  const found = await db.getItemsByIds([...new Set(keys.map((k) => k.split("~")[0]))]);
  const map = new Map(found.map((i) => [i.id, i]));

  const list = [];
  const removed = [];
  let subtotal = 0;
  let dirty = false;

  for (const key of keys) {
    const [id, vIdxStr = "0"] = key.split("~");
    const vIdx = Number(vIdxStr);
    const qty = cart[key];
    const item = map.get(id);
    const variants = item && item.available ? itemVariants(item) : [];
    const variant = variants[vIdx];

    if (!variant || !Number(variant.price)) {
      removed.push(item ? item.name : "O‘chirilgan taom");
      delete cart[key];
      dirty = true;
      continue;
    }

    if (!Number.isInteger(qty) || qty <= 0) {
      delete cart[key];
      dirty = true;
      continue;
    }

    const price = Number(variant.price);
    subtotal += price * qty;
    list.push({
      id: key,
      name: `${itemTitle(item)} (${variant.label})`,
      price,
      qty,
    });
  }

  if (dirty) await saveCart(uid);

  const settings = await db.getSettings();
  const delivery = calcDelivery(subtotal, settings);
  const branchId = (await db.getUserBranch(uid)) || "sogdiana";

  return {
    empty: list.length === 0,
    list,
    removed,
    subtotal,
    delivery,
    total: subtotal + delivery,
    settings,
    branchId,
  };
}

const linesText = (list) =>
  list.map((i) => `• ${i.name} × ${i.qty} = ${fmt(i.price * i.qty)}`).join("\n");

const deliveryText = (info) => (info.delivery > 0 ? fmt(info.delivery) : "Bepul");

async function showCart(ctx) {
  const uid = ctx.from.id;
  const info = await cartInfo(uid);
  const branch = getBranch(info.branchId);
  const note = info.removed.length
    ? `⚠️ Mavjud bo‘lmagan taomlar savatdan olib tashlandi: ${info.removed.join(", ")}\n\n`
    : "";

  if (info.empty) {
    return render(
      ctx,
      `${note}🛒 Savatingiz hozircha bo‘sh 🙂\n🏢 Filial: <b>${branch.title}</b>`,
      Markup.inlineKeyboard([[Markup.button.callback("🍽 Menyuga o‘tish", "menu")]])
    );
  }

  const s = info.settings;
  let hint = "";
  if (s.freeDeliveryFrom > 0 && info.subtotal < s.freeDeliveryFrom) {
    hint = `\n💡 Yana ${fmt(s.freeDeliveryFrom - info.subtotal)} qo‘shsangiz, yetkazib berish bepul!`;
  }

  const text =
    `${note}🛒 <b>SAVATINGIZ</b>\n` +
    `🏢 Filial: <b>${branch.title}</b>\n\n` +
    `${linesText(info.list)}\n\n` +
    `━━━━━━━━━━━━━━\n` +
    `🍽 Taomlar: ${fmt(info.subtotal)}\n` +
    `🚚 Yetkazib berish: ${deliveryText(info)}${hint}\n` +
    `💰 <b>Jami: ${fmt(info.total)}</b>`;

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
    Markup.button.callback("🏢 Filialni o‘zgartirish", "pick_branch"),
    Markup.button.callback("🗑 Tozalash", "clear"),
  ]);

  return render(ctx, text, Markup.inlineKeyboard(rows));
}

// =====================================
// FILIALLAR & MENYU & AKSIYALAR
// =====================================

function branchPickerKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback("1️⃣ Sogdiana (Med kolledj)", "branch:sogdiana")],
    [Markup.button.callback("2️⃣ Selxoz (Nodirabegim, 6)", "branch:selxoz")],
    [Markup.button.callback("3️⃣ Vogzal (Beruniy, 7)", "branch:vogzal")],
  ]);
}

async function showBranches(ctx) {
  const currentId = await db.getUserBranch(ctx.from.id);
  const current = currentId ? `\n✅ Hozirgi filialingiz: <b>${getBranch(currentId).title}</b>\n` : "\n";

  const text =
    `📍 <b>TEZKOR FOOD FILIALLARI (24/7, Bepul yetkazib berish)</b>${current}\n` +
    `1️⃣ <b>${BRANCHES.sogdiana.title}</b>\n` +
    `   • Manzil: ${BRANCHES.sogdiana.address}\n` +
    `   • Tel: ${BRANCHES.sogdiana.phone}\n\n` +
    `2️⃣ <b>${BRANCHES.selxoz.title}</b>\n` +
    `   • Manzil: ${BRANCHES.selxoz.address}\n` +
    `   • Tel: ${BRANCHES.selxoz.phone}\n\n` +
    `3️⃣ <b>${BRANCHES.vogzal.title}</b>\n` +
    `   • Manzil: ${BRANCHES.vogzal.address}\n` +
    `   • Tel: ${BRANCHES.vogzal.phone}\n\n` +
    `Buyurtma uchun filialni tanlang:`;

  return ctx.reply(text, { parse_mode: "HTML", ...branchPickerKeyboard() });
}

async function showCategories(ctx) {
  const cats = await db.getCatalogCategories();
  const branchId = await db.getUserBranch(ctx.from.id);
  const branch = getBranch(branchId || "sogdiana");

  if (!cats.length) {
    return render(ctx, "Hozircha menyu bo‘sh 🙂");
  }

  const rows = cats.map((c) => [Markup.button.callback(c.name, `cat:${c.cid}:0`)]);
  rows.push([
    Markup.button.callback("🎁 Aksiyalar", "promos"),
    Markup.button.callback("🛒 Savat", "cart"),
  ]);
  rows.push([Markup.button.callback(`🏢 Filial: ${branch.short} (o‘zgartirish)`, "pick_branch")]);

  return render(
    ctx,
    `🍕🌯 <b>TEZKOR FOOD — MENYU</b>\n` +
      `🏢 Filial: <b>${branch.title}</b> • 🚚 <b>Bepul (24/7)</b>\n\n` +
      `Bo‘limni tanlang:`,
    Markup.inlineKeyboard(rows)
  );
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
    Markup.button.callback("⬅️ Bo‘limlar", "menu"),
    Markup.button.callback("🛒 Savat", "cart"),
  ]);

  return render(ctx, `<b>${cat.name}</b> (${data.total} ta)\n\nTaomni tanlang:`, Markup.inlineKeyboard(rows));
}

function cardKeyboard(item, cart, back) {
  const rows = [];
  const vs = item.available ? itemVariants(item) : [];

  vs.forEach((v, idx) => {
    const key = `${item.id}~${idx}`;
    const qty = cart[key] || 0;
    rows.push([
      Markup.button.callback("➖", `dec:${key}:i`),
      Markup.button.callback(`${v.label} · ${fmt(v.price)}${qty ? ` (×${qty})` : ""}`, "noop"),
      Markup.button.callback("➕", `inc:${key}:i`),
    ]);
  });

  rows.push([Markup.button.callback("🛒 Savatni ko‘rish", "cart")]);
  rows.push([Markup.button.callback("⬅️ Orqaga", back)]);

  return Markup.inlineKeyboard(rows);
}

function backOf(ctx) {
  const rows = ctx.callbackQuery?.message?.reply_markup?.inline_keyboard || [];
  const data = rows[rows.length - 1]?.[0]?.callback_data;
  return data && /^(cat:|menu$)/.test(data) ? data : "menu";
}

async function categoryIdOf(item) {
  const cat = await db.getCategoryByName(item.category);
  return cat ? cat.cid : null;
}

async function showPromotions(ctx) {
  const promos = await db.getPromotions();
  if (!promos.length) {
    return ctx.reply(
      "🎁 Hozircha faol aksiyalar yo‘q. Yangi aksiyalar e’lon qilinganda sizga xabar yuboramiz!",
      Markup.inlineKeyboard([[Markup.button.callback("🍽 Menyuga o‘tish", "menu")]])
    );
  }

  for (const promo of promos) {
    const kb = Markup.inlineKeyboard([
      ...(Number(promo.price) > 0
        ? [[Markup.button.callback(`🛒 Savatga qo‘shish (${fmt(promo.price)})`, `promo_add:${promo.id}`)]]
        : []),
      [Markup.button.callback("🍽 Menyuga o‘tish", "menu")],
    ]);

    const text = promoCard(promo, { isBroadcast: false });
    if (promo.photo) {
      await ctx.replyWithPhoto(promo.photo, {
        caption: text.length > 1024 ? text.slice(0, 1021) + "…" : text,
        parse_mode: "HTML",
        ...kb,
      }).catch(() => ctx.reply(text, { parse_mode: "HTML", ...kb }));
    } else {
      await ctx.reply(text, { parse_mode: "HTML", ...kb });
    }
  }
}

// =====================================
// ADMIN
// =====================================

setupAdminHandlers(bot);

// =====================================
// ASOSIY BUYRUQLAR
// =====================================

bot.start(async (ctx) => {
  const uid = ctx.from.id;
  clearOrder(uid);
  await db.touchUser(uid);

  await ctx.reply(
    `🍕🌯 <b>TEZKOR FOOD</b> botiga xush kelibsiz, ${ctx.from.first_name}!\n` +
      `<i>Tez, mazali va kayfiyat bilan!</i> ❤️\n\n` +
      `📍 Samarqand • 24/7 • <b>Bepul yetkazib berish</b>`,
    { parse_mode: "HTML", ...getMainMenu(uid) }
  );

  await ctx.reply("🏢 Buyurtma uchun filialni tanlang:", {
    parse_mode: "HTML",
    ...branchPickerKeyboard(),
  });
});

bot.command("id", (ctx) => ctx.reply(`ID: ${ctx.chat.id}`));

async function cancelOrderFlow(ctx) {
  clearOrder(ctx.from.id);
  return ctx.reply(
    "Buyurtma jarayoni bekor qilindi ❌\nSavatingiz saqlanib qoldi.",
    getMainMenu(ctx.from.id)
  );
}

bot.command("cancel", cancelOrderFlow);
bot.hears(BTN.CANCEL, cancelOrderFlow);

bot.hears(BTN.INFO, async (ctx) => {
  await db.touchUser(ctx.from.id);
  const s = await db.getSettings();
  await ctx.reply(s.info);
});

bot.hears(BTN.BRANCHES, async (ctx) => {
  await db.touchUser(ctx.from.id);
  return showBranches(ctx);
});

bot.hears(BTN.MENU, async (ctx) => {
  await db.touchUser(ctx.from.id);
  return showCategories(ctx);
});

bot.hears(BTN.PROMOS, async (ctx) => {
  await db.touchUser(ctx.from.id);
  return showPromotions(ctx);
});

bot.hears(BTN.CART, async (ctx) => {
  await db.touchUser(ctx.from.id);
  return showCart(ctx);
});

bot.hears(BTN.ORDERS, async (ctx) => {
  await db.touchUser(ctx.from.id);
  const orders = await db.getUserOrders(ctx.from.id, 5);

  if (!orders.length) return ctx.reply("Sizda hali buyurtmalar yo‘q 🙂");

  const text = orders
    .map((o) => {
      const st = STATUS[o.status] || STATUS.accepted;
      const br = getBranch(o.branchId).short;
      return `${st.icon} #${o.orderId} (${br}) — ${fmt(o.total)}\n    ${formatDate(o.createdAt)} · ${st.label}`;
    })
    .join("\n\n");

  return ctx.reply(`📦 Oxirgi buyurtmalaringiz:\n\n${text}`);
});

// =====================================
// INLINE TUGMALAR
// =====================================

bot.action("noop", (ctx) => ack(ctx));

bot.action("pick_branch", async (ctx) => {
  await ack(ctx);
  return render(ctx, "🏢 <b>Qaysi filialdan buyurtma qilasiz?</b>", branchPickerKeyboard());
});

bot.action(/^branch:(sogdiana|selxoz|vogzal)$/, async (ctx) => {
  const branchId = ctx.match[1];
  const branch = getBranch(branchId);
  await db.touchUser(ctx.from.id);
  await db.setUserBranch(ctx.from.id, branchId);
  await ack(ctx, `${branch.title} tanlandi`);
  await render(
    ctx,
    `✅ <b>${branch.title}</b> tanlandi!\n📍 ${branch.address}\n📞 ${branch.phone}`
  );
  return showCategories(ctx);
});

bot.action("menu", async (ctx) => {
  await ack(ctx);
  return showCategories(ctx);
});

bot.action("promos", async (ctx) => {
  await ack(ctx);
  return showPromotions(ctx);
});

bot.action(/^promo_add:(.+)$/, async (ctx) => {
  const promo = await db.getPromotion(ctx.match[1]);
  if (!promo || !Number(promo.price)) {
    return ack(ctx, "Bu aksiya savatga qo‘shilmaydi", true);
  }

  const uid = ctx.from.id;
  await db.touchUser(uid);

  // Aksiyani vaqtinchalik menyu mahsuloti sifatida tekshirib savatga qo'shish
  const key = `promo_${promo.id}~0`;
  const cart = await getCart(uid);
  if ((cart[key] || 0) >= MAX_QTY) return ack(ctx, `Maksimum ${MAX_QTY} ta`);
  cart[key] = (cart[key] || 0) + 1;
  await saveCart(uid);
  await ack(ctx, `✅ "${promo.title}" savatga qo‘shildi`);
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
    await ack(ctx, "Taom topilmadi!");
    return showCategories(ctx);
  }

  await ack(ctx);

  const cid = ctx.match[2] || (await categoryIdOf(item));
  const back = cid ? `cat:${cid}:${ctx.match[3] || 0}` : "menu";
  const cart = await getCart(ctx.from.id);

  return render(ctx, foodCard(item), cardKeyboard(item, cart, back), item.photo);
});

bot.action(/^(inc|dec):([^:]+):(i|c)$/, async (ctx) => {
  const [, op, key, where] = ctx.match;
  const [id, vIdxStr = "0"] = key.split("~");
  const vIdx = Number(vIdxStr);
  const uid = ctx.from.id;
  const cart = await getCart(uid);
  const item = await db.getItem(id);

  if (op === "inc") {
    if (!item) return ack(ctx, "Taom topilmadi!");
    if (!item.available) return ack(ctx, "Bu taom hozircha tugagan ❌", true);
    const vs = itemVariants(item);
    if (!vs[vIdx]) return ack(ctx, "Bu variant mavjud emas");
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
  await db.touchUser(uid);
  const info = await cartInfo(uid);

  if (info.empty) return ack(ctx, "Savatingiz bo‘sh!");

  if (info.settings.minOrder > 0 && info.subtotal < info.settings.minOrder) {
    return ack(ctx, `Minimal buyurtma summasi: ${fmt(info.settings.minOrder)}`, true);
  }

  await ack(ctx);

  if (info.removed.length) {
    await ctx.reply(`⚠️ Mavjud bo‘lmagan taomlar savatdan olib tashlandi: ${info.removed.join(", ")}`);
  }

  const last = await db.getLastOrder(uid);
  orderSteps.set(uid, { step: "WAIT_CONTACT", branchId: info.branchId, last });

  return ctx.reply(
    `🏢 Filial: <b>${getBranch(info.branchId).title}</b>\n\n` +
      "📞 Buyurtmani rasmiylashtirish uchun telefon raqamingizni yuboring:",
    {
      parse_mode: "HTML",
      ...Markup.keyboard([
        [Markup.button.contactRequest("📱 Raqamni yuborish")],
        [BTN.CANCEL],
      ]).resize(),
    }
  );
});

function shortAddress(addr) {
  if (addr.startsWith("📍 Geo-Manzil")) return "xaritadagi joylashuv";
  return addr.length > 30 ? addr.slice(0, 30) + "…" : addr;
}

async function askAddress(ctx, state) {
  state.step = "WAIT_ADDRESS";

  const rows = [
    [Markup.button.locationRequest("📍 Joylashuvni yuborish")],
    [BTN.MANUAL],
  ];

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

function askNote(ctx, state) {
  state.step = "WAIT_NOTE";
  state.promptId = ctx.callbackQuery?.message?.message_id;

  const current = state.note ? `\n\nHozirgi izoh: ${state.note}` : "";

  return render(
    ctx,
    "📝 <b>Buyurtmaga qo‘shimcha izohingiz bormi?</b>\n" +
      "<i>Masalan: piyozsiz, salfetka ko‘proq, mo‘ljal...</i>\n\n" +
      `Izohni yozib yuboring (${NOTE_MAX} belgigacha) yoki pastdagi tugmani bosing.${current}`,
    Markup.inlineKeyboard([
      [Markup.button.callback("⏭ Izohsiz davom etish", "note:skip")],
      [Markup.button.callback("❌ Bekor qilish", "ord_cancel")],
    ])
  );
}

async function acceptPhone(ctx, state, rawPhone) {
  const phone = normPhone(rawPhone);
  if (!phone) return ctx.reply("Raqam noto‘g‘ri. Masalan: +998915597400");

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
  if (text.startsWith("/") || MAIN_BUTTONS.includes(text)) return next();

  if (state.step === "WAIT_CONTACT") {
    if (/^\+?\d[\d\s\-()]{8,16}$/.test(text)) return acceptPhone(ctx, state, text);
    return ctx.reply("Telefon raqamini tugma orqali yuboring yoki yozing. Masalan: +998915597400");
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
  const branch = getBranch(state.branchId || info.branchId);

  const text =
    `${prefix}📋 <b>BUYURTMANI TEKSHIRING</b>\n\n` +
    `${linesText(info.list)}\n\n` +
    `━━━━━━━━━━━━━━\n` +
    `🏢 Filial: <b>${branch.title}</b>\n` +
    `🍽 Taomlar: ${fmt(info.subtotal)}\n` +
    `🚚 Yetkazib berish: ${deliveryText(info)}\n` +
    `💰 <b>Jami: ${fmt(info.total)}</b>\n` +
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

    if (info.total !== state.expectedTotal) {
      await ack(ctx, "Narxlar yangilandi!", true);
      return showSummary(ctx, uid, state, "⚠️ Menyu o‘zgargani uchun summa yangilandi.\n\n");
    }

    const orderId = await db.getNextOrderId();
    const branchId = state.branchId || info.branchId || "sogdiana";

    const order = await db.saveOrder({
      orderId,
      telegramId: uid,
      clientName: clientName(ctx.from),
      branchId,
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
  } catch (err) {
    console.error("Buyurtmani yakunlash xatosi:", err);
    await ctx
      .reply("Buyurtmani rasmiylashtirishda xatolik yuz berdi. Iltimos, qayta urinib ko‘ring.")
      .catch(ignore);
  } finally {
    processing.delete(uid);
  }
});

bot.on("text", (ctx) => {
  const q = ctx.message.text.trim();
  if (q.startsWith("/")) {
    return ctx.reply("Kerakli bo‘limni pastdagi tugmalardan tanlang 👇", getMainMenu(ctx.from.id));
  }
  return ctx.reply("Kerakli bo‘limni pastdagi tugmalardan tanlang 👇", getMainMenu(ctx.from.id));
});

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
  res.end("TEZKOR FOOD bot muvaffaqiyatli ishlamoqda! 🚀");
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
  } catch (_) {}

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
