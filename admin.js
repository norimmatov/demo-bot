const { Markup } = require("telegraf");
const cfg = require("./config");
const db = require("./db");
const {
  fmt,
  isAdmin,
  STATUS,
  FLOW,
  ACTIVE,
  formatTime,
  startOfDay,
  buildReceipt,
  render,
  itemTitle,
  perfumeCard,
  priceTag,
} = require("./helpers");
const { BTN, MAIN_BUTTONS, getMainMenu } = require("./keyboards");

const B = Markup.button.callback;
const states = new Map();

const ack = (ctx, text, alert) =>
  ctx.answerCbQuery(text, alert ? { show_alert: true } : undefined).catch(() => {});

const SETTING_FIELDS = {
  fee: { key: "deliveryFee", label: "Yetkazib berish narxi", type: "num", hint: "so'mda. 0 = bepul" },
  free: {
    key: "freeDeliveryFrom",
    label: "Bepul yetkazish chegarasi",
    type: "num",
    hint: "shu summadan oshsa yetkazish bepul. 0 = o'chirilgan",
  },
  min: { key: "minOrder", label: "Minimal buyurtma summasi", type: "num", hint: "so'mda. 0 = cheklovsiz" },
  info: { key: "info", label: "Aloqa ma'lumoti", type: "text", hint: "manzil, telefon, ish vaqti (\"📞 Aloqa\" tugmasida chiqadi)" },
};

const cancelKb = () => Markup.inlineKeyboard([[B("❌ Bekor qilish", "a:x")]]);

function parseNumber(text, { allowZero = false } = {}) {
  const n = Number(String(text).replace(/[\s,._]/g, ""));
  if (!Number.isSafeInteger(n) || n < 0 || (!allowZero && n === 0)) {
    throw new Error("Faqat raqam kiriting. Masalan: 25000");
  }
  return n;
}

// =====================================
// BUYURTMALAR
// =====================================

function orderKeyboard(order) {
  const rows = [];
  const idx = FLOW.indexOf(order.status);

  if (idx !== -1 && order.status !== "delivered") {
    for (const s of FLOW.slice(idx + 1)) {
      rows.push([B(`${STATUS[s].icon} ${STATUS[s].label}`, `a:s:${order.orderId}:${s}`)]);
    }
    rows.push([B("❌ Buyurtmani bekor qilish", `a:cx:${order.orderId}`)]);
  }

  rows.push([B("⬅️ Buyurtmalar", "a:orders:active")]);
  return Markup.inlineKeyboard(rows);
}

function clientStatusText(o) {
  const map = {
    preparing: `📦 Buyurtmangiz #${o.orderId} qadoqlanmoqda.`,
    on_the_way: `🚚 Buyurtmangiz #${o.orderId} yo‘lda! Kuryer tez orada yetib boradi.`,
    delivered: `✅ Buyurtmangiz #${o.orderId} yetkazildi. Xaridingiz muborak bo‘lsin! 🙌`,
    cancelled: `❌ Buyurtmangiz #${o.orderId} bekor qilindi.\nSavollar bo‘lsa, "📞 Aloqa" kategoriyaidan bog‘laning.`,
  };
  return map[o.status];
}

// Yangi buyurtma haqida barcha adminlarga xabar
async function notifyAdmins(telegram, order) {
  let sent = 0;

  for (const adminId of cfg.ADMIN_IDS) {
    try {
      await telegram.sendMessage(
        adminId,
        buildReceipt(order, { admin: true }),
        orderKeyboard(order)
      );
      sent++;

      const c = order.locationCoords;
      if (c && c.latitude != null && c.longitude != null) {
        await telegram.sendLocation(adminId, c.latitude, c.longitude);
        await telegram.sendMessage(
          adminId,
          "🗺 Kuryer uchun navigatsiya havolalari:",
          Markup.inlineKeyboard([
            [Markup.button.url("🚕 Yandex Navigatsiyada ochish", `https://yandex.com/maps/?pt=${c.longitude},${c.latitude}&z=17&l=map`)],
            [Markup.button.url("🗺 Google Maps'da ochish", `https://maps.google.com/?q=${c.latitude},${c.longitude}`)],
          ])
        );
      }
    } catch (err) {
      console.error(`Adminga (${adminId}) xabar yuborilmadi:`, err.message);
    }
  }

  return sent;
}

async function showImportPicker(ctx) {
  const cats = await db.getCategories();
  if (!cats.length) return ctx.reply("Avval kategoriya qo‘shing (Admin Panel → 📂 Kategoriyalar).");

  const rows = cats.map((c) => [B(c.name, `a:impc:${c.cid}`)]);
  rows.push([B("⬅️ Panel", "a:home")]);

  return render(
    ctx,
    "📥 EXCEL IMPORT\n\nJadvalda kategoriyasi ko‘rsatilmagan atirlar qaysi kategoriyaga qo‘shilsin?\n" +
      "(Varaq nomi “Erkaklar” / “Ayollar” / “Unisex” bo‘lsa yoki jadvalda “Kategoriya” ustuni bo‘lsa, o‘sha ishlatiladi.)",
    Markup.inlineKeyboard(rows)
  );
}

async function showHome(ctx) {
  const active = (await db.getOrdersByStatus(ACTIVE, 200)).length;

  return render(
    ctx,
    `🛠 ADMIN PANEL\n\n📦 Faol buyurtmalar: ${active}\n\nKerakli kategoriyani tanlang:`,
    Markup.inlineKeyboard([
      [B("📦 Buyurtmalar", "a:orders:active"), B("📊 Statistika", "a:stats")],
      [B("🧴 Atirlar", "a:menu"), B("📂 Kategoriyalar", "a:cats")],
      [B("⚙️ Sozlamalar", "a:set"), B("📥 Excel import", "a:imp")],
    ])
  );
}

async function showOrders(ctx, mode) {
  const recent = mode === "recent";
  const orders = recent ? await db.getRecentOrders(15) : await db.getOrdersByStatus(ACTIVE, 30);

  const rows = orders.map((o) => [
    B(`${(STATUS[o.status] || {}).icon || "•"} ${o.orderId} · ${fmt(o.total)} · ${formatTime(o.createdAt)}`, `a:o:${o.orderId}`),
  ]);
  rows.push([B(recent ? "🟡 Faol buyurtmalar" : "📜 Oxirgi buyurtmalar", `a:orders:${recent ? "active" : "recent"}`)]);
  rows.push([B("⬅️ Panel", "a:home")]);

  const title = recent ? "📜 OXIRGI BUYURTMALAR" : "📦 FAOL BUYURTMALAR";
  const body = orders.length ? "Batafsil ko‘rish uchun tanlang:" : "Hozircha buyurtma yo‘q 🙂";

  return render(ctx, `${title} (${orders.length})\n\n${body}`, Markup.inlineKeyboard(rows));
}

function showOrder(ctx, order) {
  return render(ctx, buildReceipt(order, { admin: true }), orderKeyboard(order));
}

async function changeStatus(ctx, orderId, status) {
  if (!STATUS[status]) return ack(ctx, "Noto‘g‘ri holat");

  const cur = await db.getOrder(orderId);
  if (!cur) return ack(ctx, "Buyurtma topilmadi", true);
  if (cur.status === status) return ack(ctx, "Allaqachon shu holatda");
  if (cur.status === "delivered" || cur.status === "cancelled") {
    return ack(ctx, "Buyurtma yakunlangan", true);
  }

  const order = await db.setOrderStatus(orderId, status);
  await ack(ctx, "Holat yangilandi ✅");

  const text = clientStatusText(order);
  if (text) {
    try {
      await ctx.telegram.sendMessage(order.telegramId, text);
    } catch (err) {
      console.error("Mijozga holat xabari yuborilmadi:", err.message);
    }
  }

  return showOrder(ctx, order);
}

async function showStats(ctx) {
  const periods = [["📅 Bugun", 0], ["🗓 Oxirgi 7 kun", 6], ["🗓 Oxirgi 30 kun", 29]];
  const results = await Promise.all([
    ...periods.map(([, d]) => db.getStats(startOfDay(d))),
    db.getStats(null),
  ]);

  const labels = [...periods.map(([l]) => l), "📚 Jami"];
  const lines = results.map(
    (r, i) =>
      `${labels[i]}\n   Buyurtma: ${r.count} ta\n   Tushum: ${fmt(r.revenue)}` +
      (r.cancelled ? `\n   Bekor qilingan: ${r.cancelled} ta` : "")
  );

  return render(
    ctx,
    `📊 STATISTIKA\n(bekor qilinganlar tushumga kirmaydi)\n\n${lines.join("\n\n")}`,
    Markup.inlineKeyboard([[B("⬅️ Panel", "a:home")]])
  );
}

// =====================================
// ATIRLAR
// =====================================

// Atir maydonlari: kod -> sozlama (qo'shishda ham, tahrirlashda ham shu ishlatiladi)
const FIELDS = {
  n: { key: "name", label: "Atir nomi", max: 100, ask: "Atir nomini kiriting (masalan: Sauvage):" },
  k: { key: "code", label: "Kod", max: 20, opt: true, ask: "Atir kodini kiriting (do‘kon katalogidagi, masalan: A34):" },
  b: { key: "brand", label: "Brend", max: 60, opt: true, ask: "Brendni kiriting (masalan: Dior):" },
  c: { key: "country", label: "Davlat", max: 40, opt: true, ask: "Qaysi davlatda ishlab chiqarilgan? (masalan: Fransiya):" },
  v: { key: "volume", label: "Original flakon hajmi", num: true, opt: true, ask: "Original (zavod) flakon hajmini ml da kiriting (masalan: 100):" },
  p: { key: "price", label: "Original flakon narxi", num: true, opt: true, ask: "Original flakonning narxini so‘mda kiriting (original sotilmasa — o‘tkazib yuboring):" },
  g: { key: "vp", label: "Gramm narxlari", vp: true, opt: true, ask: "Gramm narxlarini “gramm=narx” ko‘rinishida yozing, probel yoki vergul bilan ajrating:\n2=50000 3=70000 7=150000 5=90000 10=160000 30=400000\n(surtiladigan flakon: 2, 3, 7 gr; sepiladigan: 5, 10, 30 gr; narxni probelsiz yozing)" },
  x: { key: "gramPrice", label: "1 gramm narxi", num: true, opt: true, ask: "1 gramm narxini kiriting. Aniq narx yozilmagan gramm uchun “gramm × shu narx” hisoblanadi (masalan: 20000):" },
  t: { key: "top", label: "Yuqori notalar", max: 150, opt: true, ask: "Yuqori notalarni vergul bilan yozing (masalan: bergamot, qalampir):" },
  h: { key: "heart", label: "O‘rta notalar", max: 150, opt: true, ask: "O‘rta (yurak) notalarni vergul bilan yozing (masalan: lavanda, geran):" },
  s: { key: "base", label: "Baza notalar", max: 150, opt: true, ask: "Baza notalarni vergul bilan yozing (masalan: amber, sedr):" },
  d: { key: "description", label: "Tavsif", max: 300, opt: true, ask: "Qisqa tavsif yozing (300 belgigacha):" },
};
const ADD_ORDER = ["n", "k", "b", "c", "v", "p", "g", "x", "t", "h", "s", "d"];

const ALLOWED_GRAMS = { 2: "r2", 3: "r3", 7: "r7", 5: "s5", 10: "s10", 30: "s30" };

// "2=50000 3=70000 5gr=90000" -> { r2: 50000, r3: 70000, s5: 90000 }
function parseVariantPrices(text) {
  const out = {};
  for (const tok of text.split(/[\s,;]+/).filter(Boolean)) {
    const m = tok.match(/^(\d+)(?:gr|g)?[=:](\d+)$/i);
    if (!m) throw new Error(`“${tok}” noto‘g‘ri. Format: 3=70000 (narxni probelsiz yozing)`);
    const key = ALLOWED_GRAMS[Number(m[1])];
    if (!key) throw new Error(`${m[1]} gr mavjud emas. Faqat: 2, 3, 7 (surtiladigan) va 5, 10, 30 (sepiladigan).`);
    out[key] = Number(m[2]);
  }
  return out;
}

function readField(f, text, canClear = false) {
  if (canClear && f.opt && text === "-") return f.num ? 0 : f.vp ? {} : "";
  if (f.vp) return parseVariantPrices(text);
  if (f.num) return parseNumber(text, { allowZero: !!f.opt });
  if (text.length > f.max) throw new Error(`${f.label} ${f.max} belgidan oshmasligi kerak.`);
  return text;
}

// Yangi atir qo'shishda navbatdagi savolni beradi
async function askField(ctx, st) {
  const d = st.data;
  if (st.i >= ADD_ORDER.length && !(d.price > 0 || d.gramPrice > 0 || Object.keys(d.vp || {}).length)) {
    st.i = ADD_ORDER.indexOf("p");
    await ctx.reply("⚠️ Kamida bitta narx kerak: original narx, gramm narxlari yoki 1 gramm narxi.");
  }
  if (st.i >= ADD_ORDER.length) {
    st.step = "ITEM_PHOTO";
    return render(
      ctx,
      "🖼 Atir rasmini yuboring yoki rasmsiz saqlang:",
      Markup.inlineKeyboard([[B("⏭ Rasmsiz saqlash", "a:skip")], [B("❌ Bekor qilish", "a:x")]])
    );
  }

  const f = FIELDS[ADD_ORDER[st.i]];
  const rows = [];
  if (f.opt) rows.push([B("⏭ O‘tkazib yuborish", "a:fs")]);
  rows.push([B("❌ Bekor qilish", "a:x")]);

  return render(ctx, `(${st.i + 1}/${ADD_ORDER.length}) ${f.ask}`, Markup.inlineKeyboard(rows));
}

async function showCatalogCats(ctx) {
  const cats = await db.getCategories();

  if (!cats.length) {
    return render(
      ctx,
      "Hali kategoriyalar yo‘q. Avval kategoriya qo‘shing (masalan: 👨 Erkaklar atirlari).",
      Markup.inlineKeyboard([[B("➕ Yangi kategoriya", "a:cn")], [B("⬅️ Panel", "a:home")]])
    );
  }

  const rows = cats.map((c) => [B(c.name, `a:c:${c.cid}`)]);
  rows.push([B("⬅️ Panel", "a:home")]);

  return render(ctx, "🧴 ATIRLAR\n\nKategoriyani tanlang:", Markup.inlineKeyboard(rows));
}

async function showCatItems(ctx, cid, page = 0) {
  const cat = await db.getCategory(cid);
  if (!cat) return showCatalogCats(ctx);

  const d = await db.getItemsPage(cat.name, page);
  const rows = d.items.map((i) => [
    B(`${i.available ? "" : "🔴 "}${itemTitle(i)} — ${priceTag(i)}`, `a:i:${i.id}`),
  ]);

  if (d.pages > 1) {
    const nav = [];
    if (d.page > 0) nav.push(B("◀️", `a:c:${cat.cid}:${d.page - 1}`));
    nav.push(B(`${d.page + 1}/${d.pages}`, "a:noop"));
    if (d.page < d.pages - 1) nav.push(B("▶️", `a:c:${cat.cid}:${d.page + 1}`));
    rows.push(nav);
  }

  rows.push([B("➕ Atir qo‘shish", `a:ia:${cat.cid}`)]);
  rows.push([B("⬅️ Kategoriyalar", "a:menu")]);

  return render(
    ctx,
    `${cat.name} (${d.total} ta)\n\n${d.total ? "Tahrirlash uchun atirni tanlang:" : "Bu kategoriyada hali atir yo‘q."}`,
    Markup.inlineKeyboard(rows)
  );
}

async function showItem(ctx, id) {
  const item = await db.getItem(id);
  if (!item) {
    await ack(ctx, "Atir topilmadi", true);
    return showCatalogCats(ctx);
  }

  const cat = await db.getCategoryByName(item.category);
  const text =
    `${perfumeCard(item)}\n\n` +
    `📂 ${item.category} · ${item.available ? "🟢 Mavjud" : "🔴 Tugagan"} · 🖼 ${item.photo ? "bor" : "yo‘q"}`;
  const e = (code) => `a:ie:${id}:${code}`;

  return render(
    ctx,
    text,
    Markup.inlineKeyboard([
      [B("✏️ Nomi", e("n")), B("🔖 Kod", e("k")), B("🏷 Brend", e("b"))],
      [B("🌍 Davlat", e("c")), B("📏 Hajm", e("v"))],
      [B("💵 Original narx", e("p")), B("📄 Tavsif", e("d"))],
      [B("⚖️ Gramm narxlari", e("g")), B("1 gr narxi", e("x"))],
      [B("🔝 Yuqori", e("t")), B("💚 O‘rta", e("h")), B("🪵 Baza", e("s"))],
      [B("🖼 Rasm", e("f")), B(item.available ? "🔴 Tugadi" : "🟢 Mavjud qilish", `a:it:${id}`)],
      [B("🗑 O‘chirish", `a:id:${id}`)],
      [B("⬅️ Orqaga", cat ? `a:c:${cat.cid}` : "a:menu")],
    ]),
    item.photo
  );
}

// =====================================
// KATEGORIYALAR
// =====================================

async function showCats(ctx) {
  const cats = await db.getCategories();
  const rows = cats.map((c) => [B(`📂 ${c.name}`, `a:cat:${c.cid}`)]);
  rows.push([B("➕ Yangi kategoriya", "a:cn")]);
  rows.push([B("⬅️ Panel", "a:home")]);

  return render(
    ctx,
    `📂 KATEGORIYALAR\n\n${cats.length ? "Tahrirlash uchun tanlang:" : "Hali kategoriya yo‘q."}`,
    Markup.inlineKeyboard(rows)
  );
}

async function showCat(ctx, cid) {
  const cat = await db.getCategory(cid);
  if (!cat) return showCats(ctx);

  const n = await db.countItems(cat.name);

  return render(
    ctx,
    `📂 ${cat.name}\n\nAtirlar soni: ${n}`,
    Markup.inlineKeyboard([
      [B("✏️ Nomini o‘zgartirish", `a:cr:${cat.cid}`)],
      [B("🗑 Kategoriyani o‘chirish", `a:cd:${cat.cid}`)],
      [B("⬅️ Kategoriyalar", "a:cats")],
    ])
  );
}

// =====================================
// SOZLAMALAR
// =====================================

async function showSettings(ctx) {
  const s = await db.getSettings();

  const text =
    "⚙️ SOZLAMALAR\n\n" +
    `🚚 Yetkazib berish: ${s.deliveryFee > 0 ? fmt(s.deliveryFee) : "bepul"}\n` +
    `🎁 Bepul yetkazish: ${s.freeDeliveryFrom > 0 ? fmt(s.freeDeliveryFrom) + " dan" : "o‘chirilgan"}\n` +
    `🛒 Minimal buyurtma: ${s.minOrder > 0 ? fmt(s.minOrder) : "cheklovsiz"}\n\n` +
    `📞 Aloqa ma‘lumoti:\n${s.info}`;

  return render(
    ctx,
    text,
    Markup.inlineKeyboard([
      [B("🚚 Yetkazish narxi", "a:se:fee")],
      [B("🎁 Bepul yetkazish chegarasi", "a:se:free")],
      [B("🛒 Minimal buyurtma", "a:se:min")],
      [B("📞 Aloqa ma‘lumoti", "a:se:info")],
      [B("⬅️ Panel", "a:home")],
    ])
  );
}

// =====================================
// HANDLERS
// =====================================

function setupAdminHandlers(bot) {
  bot.hears(BTN.ADMIN, async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("Siz admin emassiz ❌");
    states.delete(ctx.from.id);
    return showHome(ctx);
  });

  bot.command("admin", async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("Siz admin emassiz ❌");
    states.delete(ctx.from.id);
    return showHome(ctx);
  });

  // ---- Tugmalar (bitta dispatcher) ----
  bot.action(/^a:(.+)$/, async (ctx) => {
    const uid = ctx.from.id;
    if (!isAdmin(uid)) return ack(ctx);

    const [cmd, p1, p2] = ctx.match[1].split(":");

    try {
      switch (cmd) {
        case "home":
          states.delete(uid);
          await ack(ctx);
          return showHome(ctx);

        case "x":
          states.delete(uid);
          await ack(ctx, "Bekor qilindi");
          return showHome(ctx);

        // --- buyurtmalar ---
        case "orders":
          await ack(ctx);
          return showOrders(ctx, p1 === "recent" ? "recent" : "active");

        case "o": {
          const order = await db.getOrder(p1);
          if (!order) return ack(ctx, "Buyurtma topilmadi", true);
          await ack(ctx);
          return showOrder(ctx, order);
        }

        case "s":
          return changeStatus(ctx, p1, p2);

        case "cx":
          await ack(ctx);
          return render(
            ctx,
            `❌ #${p1} buyurtmani bekor qilasizmi?\nMijozga xabar yuboriladi.`,
            Markup.inlineKeyboard([
              [B("✅ Ha, bekor qilish", `a:s:${p1}:cancelled`)],
              [B("⬅️ Yo‘q", `a:o:${p1}`)],
            ])
          );

        case "stats":
          await ack(ctx);
          return showStats(ctx);

        // --- atirlar ---
        case "menu":
          await ack(ctx);
          return showCatalogCats(ctx);

        // --- Excel import ---
        case "imp":
          await ack(ctx);
          return showImportPicker(ctx);

        case "impc": {
          const cat = await db.getCategory(p1);
          if (!cat) return ack(ctx, "Kategoriya topilmadi", true);
          await ack(ctx);
          states.set(uid, { step: "IMPORT", cid: cat.cid });
          return render(
            ctx,
            `📎 Endi Excel faylni (.xlsx) shu yerga yuboring.\nStandart kategoriya: ${cat.name}\n\n` +
              "Ustunlar: Kod, Nomi, Narx (Nomi va Narx majburiy).\n" +
              "Ixtiyoriy: Brend, Davlat, Hajm, Kategoriya, Tavsif, Yuqori, O‘rta, Baza.\n\n" +
              "Kod bo‘yicha mavjud atirning narxi yangilanadi, yangisi qo‘shiladi. Rasmlar o‘zgarmaydi.",
            cancelKb()
          );
        }

        case "noop":
          return ack(ctx);

        case "c":
          await ack(ctx);
          return showCatItems(ctx, p1, Number(p2) || 0);

        case "i":
          await ack(ctx);
          return showItem(ctx, p1);

        case "ia": {
          const cat = await db.getCategory(p1);
          if (!cat) return ack(ctx, "Kategoriya topilmadi", true);
          await ack(ctx);
          const st = { step: "ADD", cid: cat.cid, i: 0, data: {} };
          states.set(uid, st);
          return askField(ctx, st);
        }

        case "fs": {
          const st = states.get(uid);
          if (!st || st.step !== "ADD") return ack(ctx, "Sessiya tugagan", true);
          await ack(ctx);
          st.i++;
          return askField(ctx, st);
        }

        case "skip": {
          const st = states.get(uid);
          if (!st || st.step !== "ITEM_PHOTO") return ack(ctx, "Sessiya tugagan", true);
          await ack(ctx);
          return saveNewItem(ctx, st, "");
        }

        case "ie": {
          const item = await db.getItem(p1);
          if (!item) return ack(ctx, "Atir topilmadi", true);
          await ack(ctx);

          if (p2 === "f") {
            states.set(uid, { step: "EDIT_PHOTO", id: p1 });
            return render(ctx, "Atirning yangi rasmini yuboring 🖼", cancelKb());
          }

          const f = FIELDS[p2];
          if (!f) return;
          states.set(uid, { step: "EDIT", id: p1, code: p2 });
          return render(ctx, f.ask + (f.opt ? "\n(Tozalash uchun - belgisini yuboring)" : ""), cancelKb());
        }

        case "it": {
          const item = await db.getItem(p1);
          if (!item) return ack(ctx, "Atir topilmadi", true);
          await db.updatePerfume(p1, { available: !item.available });
          await ack(ctx, item.available ? "Tugadi deb belgilandi 🔴" : "Mavjud qilindi 🟢");
          return showItem(ctx, p1);
        }

        case "id": {
          const item = await db.getItem(p1);
          if (!item) return ack(ctx, "Atir topilmadi", true);
          await ack(ctx);
          return render(
            ctx,
            `🗑 "${item.name}" atirini o‘chirasizmi?\nBu amalni qaytarib bo‘lmaydi.`,
            Markup.inlineKeyboard([
              [B("✅ Ha, o‘chirish", `a:idc:${p1}`)],
              [B("⬅️ Yo‘q", `a:i:${p1}`)],
            ])
          );
        }

        case "idc": {
          const item = await db.getItem(p1);
          await db.deletePerfume(p1);
          await ack(ctx, "Atir o‘chirildi ✅");
          const cat = item && (await db.getCategoryByName(item.category));
          return cat ? showCatItems(ctx, cat.cid) : showCatalogCats(ctx);
        }

        // --- kategoriyalar ---
        case "cats":
          await ack(ctx);
          return showCats(ctx);

        case "cat":
          await ack(ctx);
          return showCat(ctx, p1);

        case "cn":
          await ack(ctx);
          states.set(uid, { step: "CAT_NEW" });
          return render(ctx, "Yangi kategoriya nomini kiriting (masalan: 🌸 Ayollar atirlari):", cancelKb());

        case "cr": {
          const cat = await db.getCategory(p1);
          if (!cat) return ack(ctx, "Kategoriya topilmadi", true);
          await ack(ctx);
          states.set(uid, { step: "CAT_RENAME", cid: p1 });
          return render(ctx, `"${cat.name}" uchun yangi nom kiriting:`, cancelKb());
        }

        case "cd": {
          const cat = await db.getCategory(p1);
          if (!cat) return ack(ctx, "Kategoriya topilmadi", true);
          await ack(ctx);
          return render(
            ctx,
            `🗑 "${cat.name}" kategoriyasini o‘chirasizmi?\n(Faqat ichi bo‘sh bo‘lsa o‘chadi)`,
            Markup.inlineKeyboard([
              [B("✅ Ha, o‘chirish", `a:cdc:${p1}`)],
              [B("⬅️ Yo‘q", `a:cat:${p1}`)],
            ])
          );
        }

        case "cdc":
          try {
            await db.deleteCategory(p1);
          } catch (err) {
            return ack(ctx, err.message, true);
          }
          await ack(ctx, "Kategoriya o‘chirildi ✅");
          return showCats(ctx);

        // --- sozlamalar ---
        case "set":
          await ack(ctx);
          return showSettings(ctx);

        case "se": {
          const f = SETTING_FIELDS[p1];
          if (!f) return ack(ctx);
          await ack(ctx);
          states.set(uid, { step: "SETTING", field: p1 });
          return render(ctx, `${f.label}\n(${f.hint})\n\nYangi qiymatni kiriting:`, cancelKb());
        }

        default:
          return ack(ctx);
      }
    } catch (err) {
      console.error("Admin action xatosi:", err);
      return ack(ctx, `Xatolik: ${err.message}`.slice(0, 190), true);
    }
  });

  // ---- Matn kiritish ----
  bot.on("text", async (ctx, next) => {
    const uid = ctx.from.id;
    if (!isAdmin(uid)) return next();

    const st = states.get(uid);
    if (!st) return next();

    const text = ctx.message.text.trim();

    // Admin boshqa tugmani bosib ketsa, jarayon to'xtaydi
    if (text.startsWith("/") || MAIN_BUTTONS.includes(text)) {
      states.delete(uid);
      return next();
    }

    try {
      switch (st.step) {
        case "ADD": {
          const f = FIELDS[ADD_ORDER[st.i]];
          const v = readField(f, text);
          if (f.key === "code" && v && (await db.isCodeTaken(v))) throw new Error(`“${v}” kodi allaqachon boshqa atirda bor!`);
          st.data[f.key] = v;
          st.i++;
          return askField(ctx, st);
        }

        case "EDIT": {
          const f = FIELDS[st.code];
          const v = readField(f, text, true);
          if (f.key === "code" && v && (await db.isCodeTaken(v, st.id))) throw new Error(`“${v}” kodi allaqachon boshqa atirda bor!`);
          await db.updatePerfume(st.id, { [f.key]: v });
          states.delete(uid);
          await ctx.reply("✅ Saqlandi!");
          return showItem(ctx, st.id);
        }

        case "ITEM_PHOTO":
        case "EDIT_PHOTO":
          return ctx.reply("Iltimos, rasm yuboring 🖼 (matn emas).", cancelKb());

        case "CAT_NEW":
          await db.addCategory(text);
          states.delete(uid);
          await ctx.reply("✅ Kategoriya qo‘shildi!");
          return showCats(ctx);

        case "CAT_RENAME":
          await db.renameCategory(st.cid, text);
          states.delete(uid);
          await ctx.reply("✅ Kategoriya nomi o‘zgartirildi!");
          return showCat(ctx, st.cid);

        case "SETTING": {
          const f = SETTING_FIELDS[st.field];
          const value =
            f.type === "num"
              ? parseNumber(text, { allowZero: true })
              : text.slice(0, 500);
          await db.updateSettings({ [f.key]: value });
          states.delete(uid);
          await ctx.reply("✅ Saqlandi!");
          return showSettings(ctx);
        }

        default:
          states.delete(uid);
          return next();
      }
    } catch (err) {
      return ctx.reply(`❌ ${err.message}`, cancelKb());
    }
  });

  // ---- Rasm qabul qilish ----
  bot.on("photo", async (ctx, next) => {
    const uid = ctx.from.id;
    if (!isAdmin(uid)) return next();

    const st = states.get(uid);
    if (!st || (st.step !== "ITEM_PHOTO" && st.step !== "EDIT_PHOTO")) {
      // Holatsiz rasm + izohda kod = shu kodli atirga rasm biriktirish (ko'p atirga tez rasm qo'shish uchun)
      const caption = (ctx.message.caption || "").trim();
      if (!caption) return next();
      try {
        const item = await db.getItemByCode(caption);
        if (!item) return ctx.reply(`❌ “${caption}” kodli atir topilmadi.`);
        const ps = ctx.message.photo;
        await db.updatePerfume(item.id, { photo: ps[ps.length - 1].file_id });
        return ctx.reply(`✅ ${itemTitle(item)} uchun rasm yangilandi.`);
      } catch (err) {
        return ctx.reply(`❌ ${err.message}`);
      }
    }

    const photos = ctx.message.photo;
    const fileId = photos[photos.length - 1].file_id;

    try {
      if (st.step === "ITEM_PHOTO") {
        return await saveNewItem(ctx, st, fileId);
      }

      await db.updatePerfume(st.id, { photo: fileId });
      states.delete(uid);
      await ctx.reply("✅ Rasm yangilandi!");
      return showItem(ctx, st.id);
    } catch (err) {
      return ctx.reply(`❌ ${err.message}`, cancelKb());
    }
  });

  bot.command("import", async (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    return showImportPicker(ctx);
  });

  // ---- Excel katalog qabul qilish ----
  bot.on("document", async (ctx, next) => {
    const uid = ctx.from.id;
    if (!isAdmin(uid)) return next();

    const st = states.get(uid);
    if (!st || st.step !== "IMPORT") return next();

    const doc = ctx.message.document;
    if (!/\.xlsx$/i.test(doc.file_name || "")) {
      return ctx.reply(
        "Faqat .xlsx fayl kerak. Eski .xls bo‘lsa, Excel’da “Saqlash turi → Excel Workbook (.xlsx)” ni tanlab qayta saqlang.",
        cancelKb()
      );
    }
    if (doc.file_size > 10 * 1024 * 1024) return ctx.reply("Fayl 10 MB dan katta.", cancelKb());

    await ctx.reply("⏳ Jadval o‘qilmoqda...");

    try {
      const cat = await db.getCategory(st.cid);
      if (!cat) throw new Error("Kategoriya topilmadi!");

      const link = await ctx.telegram.getFileLink(doc.file_id);
      const res = await fetch(link.href);
      if (!res.ok) throw new Error("Faylni yuklab bo‘lmadi.");

      const parsed = await require("./importer").parseWorkbook(Buffer.from(await res.arrayBuffer()));

      if (!parsed.rows.length) {
        const why = [...parsed.notes, ...parsed.errors].slice(0, 8).join("\n");
        return ctx.reply(
          `❌ Jadvaldan atir topilmadi.\n${why}\n\nKerakli ustunlar: Nomi va Narx (ixtiyoriy: Kod, Brend, Davlat, Hajm...). Tuzatib qayta yuboring.`,
          cancelKb()
        );
      }

      const r = await db.importItems(parsed.rows, cat.name);
      states.delete(uid);

      const problems = [...parsed.notes, ...parsed.errors, ...r.errors];
      const list = problems.length
        ? `\n⚠️ Muammolar: ${problems.length} ta\n${problems.slice(0, 8).join("\n")}${problems.length > 8 ? "\n…" : ""}`
        : "";

      return ctx.reply(
        `✅ Import tugadi\n\n🆕 Yangi atirlar: ${r.created}\n🔄 Mavjud atirlar (yangilandi): ${r.updated}${list}\n\n` +
          "📷 Rasm qo‘shish: rasmni yuboring va izohiga atir kodini yozing (masalan: A34).",
        getMainMenu(uid)
      );
    } catch (err) {
      console.error("Import xatosi:", err);
      return ctx.reply(`❌ Import xatosi: ${err.message}`, cancelKb());
    }
  });
}

async function saveNewItem(ctx, st, photo) {
  const cat = await db.getCategory(st.cid);
  if (!cat) throw new Error("Kategoriya topilmadi!");

  const item = await db.savePerfume({ category: cat.name, ...st.data, photo });

  states.delete(ctx.from.id);
  await ctx.reply(`✅ "${item.name}" qo‘shildi! Mijozlarda shu zahoti ko‘rinadi.`, getMainMenu(ctx.from.id));
  return showItem(ctx, item.id);
}

module.exports = { setupAdminHandlers, notifyAdmins };
