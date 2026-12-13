const { Markup } = require("telegraf");
const cfg = require("./config");
const db = require("./db");
const {
  fmt,
  isAdmin,
  STATUS,
  FLOW,
  ACTIVE,
  BRANCHES,
  getBranch,
  formatTime,
  startOfDay,
  buildReceipt,
  render,
  itemTitle,
  foodCard,
  promoCard,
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
  info: {
    key: "info",
    label: "Aloqa ma'lumoti",
    type: "text",
    hint: "manzil, telefon, ish vaqti (\"📞 Aloqa\" tugmasida chiqadi)",
  },
};

const cancelKb = () => Markup.inlineKeyboard([[B("❌ Bekor qilish", "a:x")]]);

function parseNumber(text, { allowZero = false } = {}) {
  const n = Number(String(text).replace(/[\s,._]/g, ""));
  if (!Number.isSafeInteger(n) || n < 0 || (!allowZero && n === 0)) {
    throw new Error("Faqat raqam kiriting. Masalan: 45000");
  }
  return n;
}

// "Standart=35000, Pishloqli=38000" -> [{ label, price }]
function parseVariantsText(text) {
  const parts = String(text)
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (!parts.length) {
    throw new Error("Kamida bitta variant kiriting. Masalan: Standart=35000");
  }

  return parts.map((p) => {
    const idx = p.lastIndexOf("=");
    if (idx === -1) {
      const priceOnly = parseNumber(p, { allowZero: false });
      return { label: "Standart", price: priceOnly };
    }
    const label = p.slice(0, idx).trim();
    const price = parseNumber(p.slice(idx + 1).trim(), { allowZero: false });
    if (!label) throw new Error(`Variant nomi bo'sh bo'lmasin: "${p}"`);
    return { label, price };
  });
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
  const branch = getBranch(o.branchId);
  const map = {
    preparing: `👨‍🍳 Buyurtmangiz #${o.orderId} (${branch.short}) tayyorlanmoqda.`,
    on_the_way: `🛵 Buyurtmangiz #${o.orderId} (${branch.short}) yo‘lda! Kuryer tez orada yetib boradi.`,
    delivered: `✅ Buyurtmangiz #${o.orderId} yetkazildi. Yoqimli ishtaha! ❤️`,
    cancelled: `❌ Buyurtmangiz #${o.orderId} bekor qilindi.\nSavollar bo‘lsa, "📞 Aloqa" bo‘limidan bog‘laning.`,
  };
  return map[o.status];
}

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
            [
              Markup.button.url(
                "🚕 Yandex Navigatsiyada ochish",
                `https://yandex.com/maps/?pt=${c.longitude},${c.latitude}&z=17&l=map`
              ),
            ],
            [
              Markup.button.url(
                "🗺 Google Maps'da ochish",
                `https://maps.google.com/?q=${c.latitude},${c.longitude}`
              ),
            ],
          ])
        );
      }
    } catch (err) {
      console.error(`Adminga (${adminId}) xabar yuborilmadi:`, err.message);
    }
  }

  return sent;
}

// =====================================
// AKSIYALAR (ADMIN + BROADCAST)
// =====================================

async function broadcastNewPromo(ctx, promo) {
  const userIds = await db.getAllUserIds();
  let sent = 0;
  let failed = 0;

  const caption = promoCard(promo, { isBroadcast: true });
  const kb = Markup.inlineKeyboard([
    ...(Number(promo.price) > 0
      ? [[B(`🛒 Savatga qo‘shish (${fmt(promo.price)})`, `promo_add:${promo.id}`)]]
      : []),
    [B("🍽 Menyuni ko‘rish", "menu")],
  ]);

  for (const uid of userIds) {
    try {
      if (promo.photo) {
        await ctx.telegram.sendPhoto(uid, promo.photo, {
          caption: caption.length > 1024 ? caption.slice(0, 1021) + "…" : caption,
          parse_mode: "HTML",
          ...kb,
        });
      } else {
        await ctx.telegram.sendMessage(uid, caption, {
          parse_mode: "HTML",
          ...kb,
        });
      }
      sent++;
    } catch (_) {
      failed++;
    }
    await new Promise((r) => setTimeout(r, 45));
  }

  return { total: userIds.length, sent, failed };
}

async function showPromosAdmin(ctx) {
  const promos = await db.getPromotions();
  const rows = [[B("➕ Yangi aksiya qo‘shish va tarqatish", "a:pa")]];

  for (const p of promos) {
    rows.push([
      B(
        `🎁 ${p.title.slice(0, 32)}${Number(p.price) > 0 ? ` · ${fmt(p.price)}` : ""}`,
        `a:p:${p.id}`
      ),
    ]);
  }

  rows.push([B("⬅️ Panel", "a:home")]);

  const body = promos.length
    ? "Faol aksiyalar (batafsil ko‘rish yoki o‘chirish uchun tanlang):"
    : "Hozircha faol aksiyalar yo‘q.";

  return render(ctx, `🎁 AKSIYALAR BOSHQARUVI (${promos.length})\n\n${body}`, Markup.inlineKeyboard(rows));
}

async function showPromoDetailAdmin(ctx, promoId) {
  const promo = await db.getPromotion(promoId);
  if (!promo) {
    await ack(ctx, "Aksiya topilmadi", true);
    return showPromosAdmin(ctx);
  }

  return render(
    ctx,
    promoCard(promo, { isBroadcast: false }),
    Markup.inlineKeyboard([
      [B("📣 Foydalanuvchilarga qayta yuborish", `a:pb:${promo.id}`)],
      [B("🗑 O‘chirish", `a:pd:${promo.id}`)],
      [B("⬅️ Aksiyalar", "a:promos")],
    ]),
    promo.photo
  );
}

// =====================================
// PANEL, BUYURTMALAR, STATISTIKA
// =====================================

async function showHome(ctx) {
  const active = (await db.getOrdersByStatus(ACTIVE, 200)).length;
  const promos = (await db.getPromotions()).length;

  return render(
    ctx,
    `🛠 <b>TEZKOR FOOD — ADMIN PANEL</b>\n\n` +
      `📦 Faol buyurtmalar: <b>${active}</b>\n` +
      `🎁 Faol aksiyalar: <b>${promos}</b>\n\n` +
      `Bo‘limni tanlang:`,
    Markup.inlineKeyboard([
      [B("📦 Buyurtmalar", "a:orders:active"), B("📊 Statistika", "a:stats")],
      [B("🎁 Aksiyalar", "a:promos"), B("🍽 Menyu", "a:menu")],
      [B("📂 Kategoriyalar", "a:cats"), B("⚙️ Sozlamalar", "a:set")],
    ])
  );
}

async function showOrders(ctx, mode) {
  const recent = mode === "recent";
  const orders = recent ? await db.getRecentOrders(15) : await db.getOrdersByStatus(ACTIVE, 30);

  const rows = orders.map((o) => {
    const br = BRANCHES[o.branchId]?.short || "";
    return [
      B(
        `${(STATUS[o.status] || {}).icon || "•"} ${o.orderId} · ${br} · ${fmt(o.total)} · ${formatTime(o.createdAt)}`,
        `a:o:${o.orderId}`
      ),
    ];
  });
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
// MENYU & KATEGORIYALAR
// =====================================

async function showCatalogCats(ctx) {
  const cats = await db.getCategories();

  if (!cats.length) {
    return render(
      ctx,
      "Hali kategoriyalar yo‘q. Avval kategoriya qo‘shing (masalan: 🌯 Lavash).",
      Markup.inlineKeyboard([[B("➕ Yangi kategoriya", "a:cn")], [B("⬅️ Panel", "a:home")]])
    );
  }

  const rows = cats.map((c) => [B(c.name, `a:c:${c.cid}`)]);
  rows.push([B("⬅️ Panel", "a:home")]);

  return render(ctx, "🍽 MENYU BOSHQARUVI\n\nKategoriyani tanlang:", Markup.inlineKeyboard(rows));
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

  rows.push([B("➕ Taom qo‘shish", `a:ia:${cat.cid}`)]);
  rows.push([B("⬅️ Kategoriyalar", "a:menu")]);

  return render(
    ctx,
    `${cat.name} (${d.total} ta)\n\n${d.total ? "Tahrirlash uchun taomni tanlang:" : "Bu kategoriyada hali taom yo‘q."}`,
    Markup.inlineKeyboard(rows)
  );
}

async function showItem(ctx, id) {
  const item = await db.getItem(id);
  if (!item) {
    await ack(ctx, "Taom topilmadi", true);
    return showCatalogCats(ctx);
  }

  const cat = await db.getCategoryByName(item.category);
  const text =
    `${foodCard(item)}\n\n` +
    `📂 ${item.category} · ${item.available ? "🟢 Mavjud" : "🔴 Tugagan"} · 🖼 ${item.photo ? "bor" : "yo‘q"}`;

  return render(
    ctx,
    text,
    Markup.inlineKeyboard([
      [B("✏️ Nomi", `a:ie:${id}:n`), B("💰 Variantlar/Narx", `a:ie:${id}:v`)],
      [B("📝 Tavsif", `a:ie:${id}:d`), B("🖼 Rasm", `a:ie:${id}:f`)],
      [B(item.available ? "🔴 Tugadi" : "🟢 Mavjud qilish", `a:it:${id}`), B("🗑 O‘chirish", `a:id:${id}`)],
      [B("⬅️ Orqaga", cat ? `a:c:${cat.cid}` : "a:menu")],
    ]),
    item.photo
  );
}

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
    `📂 ${cat.name}\n\nTaomlar soni: ${n}`,
    Markup.inlineKeyboard([
      [B("✏️ Nomini o‘zgartirish", `a:cr:${cat.cid}`)],
      [B("🗑 Kategoriyani o‘chirish", `a:cd:${cat.cid}`)],
      [B("⬅️ Kategoriyalar", "a:cats")],
    ])
  );
}

async function showSettings(ctx) {
  const s = await db.getSettings();

  const text =
    "⚙️ SOZLAMALAR\n\n" +
    `🚚 Yetkazib berish: ${s.deliveryFee > 0 ? fmt(s.deliveryFee) : "Bepul (24/7)"}\n` +
    `🎁 Bepul yetkazish chegarasi: ${s.freeDeliveryFrom > 0 ? fmt(s.freeDeliveryFrom) + " dan" : "o‘chirilgan"}\n` +
    `🛒 Minimal buyurtma: ${s.minOrder > 0 ? fmt(s.minOrder) : "cheklovsiz"}\n\n` +
    `📞 Aloqa ma'lumoti:\n${s.info}`;

  return render(
    ctx,
    text,
    Markup.inlineKeyboard([
      [B("🚚 Yetkazish narxi", "a:se:fee")],
      [B("🎁 Bepul yetkazish chegarasi", "a:se:free")],
      [B("🛒 Minimal buyurtma", "a:se:min")],
      [B("📞 Aloqa ma'lumoti", "a:se:info")],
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

        case "noop":
          return ack(ctx);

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

        // --- aksiyalar ---
        case "promos":
          await ack(ctx);
          return showPromosAdmin(ctx);

        case "p":
          await ack(ctx);
          return showPromoDetailAdmin(ctx, p1);

        case "pa":
          await ack(ctx);
          states.set(uid, { step: "PROMO_TITLE", data: {} });
          return render(
            ctx,
            "🎁 <b>Yangi aksiya (1/5)</b>\n\nAksiya nomini kiriting:\n<i>Masalan: Xalq uchun: 3 ta lavash + olivye salati</i>",
            cancelKb()
          );

        case "pskip_desc": {
          const st = states.get(uid);
          if (!st || st.step !== "PROMO_DESC") return ack(ctx, "Sessiya tugagan", true);
          await ack(ctx);
          st.data.description = "";
          st.step = "PROMO_NOTE";
          return render(
            ctx,
            "🎁 <b>Yangi aksiya (3/5)</b>\n\nQaysi kun yoki filialga taalluqligini yozing:\n<i>Masalan: Chorshanba va payshanba • Sogdiana filialida</i>",
            Markup.inlineKeyboard([
              [B("⏭ O‘tkazib yuborish", "a:pskip_note")],
              [B("❌ Bekor qilish", "a:x")],
            ])
          );
        }

        case "pskip_note": {
          const st = states.get(uid);
          if (!st || st.step !== "PROMO_NOTE") return ack(ctx, "Sessiya tugagan", true);
          await ack(ctx);
          st.data.scheduleNote = "Barcha filiallar • 24/7";
          st.step = "PROMO_PRICE";
          return render(
            ctx,
            "🎁 <b>Yangi aksiya (4/5)</b>\n\nAksiya narxini so‘mda kiriting (masalan: <code>45000</code>):\n<i>Agar narx ko‘rsatilmasa yoki faqat e’lon bo‘lsa, <code>0</code> yozing.</i>",
            cancelKb()
          );
        }

        case "pskip_photo": {
          const st = states.get(uid);
          if (!st || st.step !== "PROMO_PHOTO") return ack(ctx, "Sessiya tugagan", true);
          await ack(ctx);
          const promo = await db.savePromotion({ ...st.data, photo: "" });
          states.delete(uid);
          await ctx.reply("⏳ Aksiya saqlandi, foydalanuvchilarga xabar yuborilmoqda...");
          const res = await broadcastNewPromo(ctx, promo);
          return ctx.reply(
            `✅ Yangi aksiya e'lon qilindi!\n📨 Yuborildi: ${res.sent}/${res.total} ta foydalanuvchiga` +
              (res.failed ? ` (${res.failed} ta yetmadi)` : ""),
            getMainMenu(uid)
          );
        }

        case "pb": {
          const promo = await db.getPromotion(p1);
          if (!promo) return ack(ctx, "Aksiya topilmadi", true);
          await ack(ctx, "Tarqatilmoqda...");
          const res = await broadcastNewPromo(ctx, promo);
          return ctx.reply(
            `📣 Aksiya foydalanuvchilarga yuborildi!\n📨 Yetib bordi: ${res.sent}/${res.total} ta foydalanuvchiga`
          );
        }

        case "pd": {
          const promo = await db.getPromotion(p1);
          if (!promo) return ack(ctx, "Aksiya topilmadi", true);
          await ack(ctx);
          return render(
            ctx,
            `🗑 "${promo.title}" aksiyasini o‘chirasizmi?`,
            Markup.inlineKeyboard([
              [B("✅ Ha, o‘chirish", `a:pdc:${p1}`)],
              [B("⬅️ Yo‘q", `a:p:${p1}`)],
            ])
          );
        }

        case "pdc":
          await db.deletePromotion(p1);
          await ack(ctx, "Aksiya o‘chirildi ✅");
          return showPromosAdmin(ctx);

        // --- menyu ---
        case "menu":
          await ack(ctx);
          return showCatalogCats(ctx);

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
          states.set(uid, { step: "ADD_NAME", cid: cat.cid, data: {} });
          return render(ctx, "➕ Yangi taom (1/3)\n\nTaom nomini kiriting:", cancelKb());
        }

        case "skip_photo": {
          const st = states.get(uid);
          if (!st || st.step !== "ITEM_PHOTO") return ack(ctx, "Sessiya tugagan", true);
          await ack(ctx);
          return saveNewMenuItem(ctx, st, "");
        }

        case "ie": {
          const item = await db.getItem(p1);
          if (!item) return ack(ctx, "Taom topilmadi", true);
          await ack(ctx);

          if (p2 === "f") {
            states.set(uid, { step: "EDIT_PHOTO", id: p1 });
            return render(ctx, "Taomning yangi rasmini yuboring 🖼", cancelKb());
          }
          if (p2 === "n") {
            states.set(uid, { step: "EDIT_NAME", id: p1 });
            return render(ctx, "Taom uchun yangi nom kiriting:", cancelKb());
          }
          if (p2 === "d") {
            states.set(uid, { step: "EDIT_DESC", id: p1 });
            return render(ctx, "Yangi tavsif kiriting (yoki tozalash uchun - yuboring):", cancelKb());
          }
          if (p2 === "v") {
            states.set(uid, { step: "EDIT_VARIANTS", id: p1 });
            return render(
              ctx,
              "Yangi variantlar va narxlarni kiriting:\n<i>Masalan: Standart=35000, Standart pishloqli=38000, Katta pishloqli=49000</i>",
              cancelKb()
            );
          }
          return;
        }

        case "it": {
          const item = await db.getItem(p1);
          if (!item) return ack(ctx, "Taom topilmadi", true);
          await db.updateMenuItem(p1, { available: !item.available });
          await ack(ctx, item.available ? "Tugadi deb belgilandi 🔴" : "Mavjud qilindi 🟢");
          return showItem(ctx, p1);
        }

        case "id": {
          const item = await db.getItem(p1);
          if (!item) return ack(ctx, "Taom topilmadi", true);
          await ack(ctx);
          return render(
            ctx,
            `🗑 "${item.name}" taomini o‘chirasizmi?`,
            Markup.inlineKeyboard([
              [B("✅ Ha, o‘chirish", `a:idc:${p1}`)],
              [B("⬅️ Yo‘q", `a:i:${p1}`)],
            ])
          );
        }

        case "idc": {
          const item = await db.getItem(p1);
          await db.deleteMenuItem(p1);
          await ack(ctx, "Taom o‘chirildi ✅");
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
          return render(ctx, "Yangi kategoriya nomini kiriting (masalan: 🍕 Pitsalar):", cancelKb());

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
    if (text.startsWith("/") || MAIN_BUTTONS.includes(text)) {
      states.delete(uid);
      return next();
    }

    try {
      switch (st.step) {
        // --- Aksiya qo'shish ---
        case "PROMO_TITLE": {
          if (text.length < 2 || text.length > 140) {
            throw new Error("Aksiya nomi 2–140 belgi oralig'ida bo'lsin.");
          }
          st.data.title = text;
          st.step = "PROMO_DESC";
          return render(
            ctx,
            "🎁 <b>Yangi aksiya (2/5)</b>\n\nAksiya tavsifini yozing:",
            Markup.inlineKeyboard([
              [B("⏭ O‘tkazib yuborish", "a:pskip_desc")],
              [B("❌ Bekor qilish", "a:x")],
            ])
          );
        }

        case "PROMO_DESC": {
          st.data.description = text.slice(0, 500);
          st.step = "PROMO_NOTE";
          return render(
            ctx,
            "🎁 <b>Yangi aksiya (3/5)</b>\n\nQaysi kun yoki filialga taalluqligini yozing:\n<i>Masalan: Chorshanba va payshanba • Sogdiana filialida</i>",
            Markup.inlineKeyboard([
              [B("⏭ O‘tkazib yuborish", "a:pskip_note")],
              [B("❌ Bekor qilish", "a:x")],
            ])
          );
        }

        case "PROMO_NOTE": {
          st.data.scheduleNote = text.slice(0, 200);
          st.step = "PROMO_PRICE";
          return render(
            ctx,
            "🎁 <b>Yangi aksiya (4/5)</b>\n\nAksiya narxini so‘mda kiriting (masalan: <code>45000</code>):\n<i>Agar narx ko‘rsatilmasa, <code>0</code> yozing.</i>",
            cancelKb()
          );
        }

        case "PROMO_PRICE": {
          st.data.price = parseNumber(text, { allowZero: true });
          st.step = "PROMO_PHOTO";
          return render(
            ctx,
            "🎁 <b>Yangi aksiya (5/5)</b>\n\nAksiya rasmini yuboring 🖼 yoki rasmsiz e'lon qiling:",
            Markup.inlineKeyboard([
              [B("⏭ Rasmsiz yuborish", "a:pskip_photo")],
              [B("❌ Bekor qilish", "a:x")],
            ])
          );
        }

        case "PROMO_PHOTO":
          return ctx.reply("Iltimos, rasm yuboring 🖼 yoki pastdagi tugmani bosing.", cancelKb());

        // --- Taom qo'shish ---
        case "ADD_NAME": {
          if (text.length < 2 || text.length > 100) {
            throw new Error("Taom nomi 2–100 belgi oralig'ida bo'lsin.");
          }
          st.data.name = text;
          st.step = "ADD_VARIANTS";
          return render(
            ctx,
            "➕ Yangi taom (2/3)\n\nVariantlar va narxlarni kiriting:\n<i>Masalan: Standart=35000, Katta pishloqli=49000\n(yoki bitta narx yozing: 23000)</i>",
            cancelKb()
          );
        }

        case "ADD_VARIANTS": {
          st.data.variants = parseVariantsText(text);
          st.step = "ITEM_PHOTO";
          return render(
            ctx,
            "➕ Yangi taom (3/3)\n\nTaom rasmini yuboring 🖼 yoki rasmsiz saqlang:",
            Markup.inlineKeyboard([
              [B("⏭ Rasmsiz saqlash", "a:skip_photo")],
              [B("❌ Bekor qilish", "a:x")],
            ])
          );
        }

        case "ITEM_PHOTO":
        case "EDIT_PHOTO":
          return ctx.reply("Iltimos, rasm yuboring 🖼 (matn emas).", cancelKb());

        case "EDIT_NAME": {
          await db.updateMenuItem(st.id, { name: text });
          const itemId = st.id;
          states.delete(uid);
          await ctx.reply("✅ Nomi yangilandi!");
          return showItem(ctx, itemId);
        }

        case "EDIT_DESC": {
          await db.updateMenuItem(st.id, { description: text === "-" ? "" : text });
          const itemId = st.id;
          states.delete(uid);
          await ctx.reply("✅ Tavsif yangilandi!");
          return showItem(ctx, itemId);
        }

        case "EDIT_VARIANTS": {
          const variants = parseVariantsText(text);
          await db.updateMenuItem(st.id, { variants });
          const itemId = st.id;
          states.delete(uid);
          await ctx.reply("✅ Variantlar va narxlar yangilandi!");
          return showItem(ctx, itemId);
        }

        case "CAT_NEW":
          await db.addCategory(text);
          states.delete(uid);
          await ctx.reply("✅ Kategoriya qo‘shildi!");
          return showCats(ctx);

        case "CAT_RENAME":
          await db.renameCategory(st.cid, text);
          const cid = st.cid;
          states.delete(uid);
          await ctx.reply("✅ Kategoriya nomi o‘zgartirildi!");
          return showCat(ctx, cid);

        case "SETTING": {
          const f = SETTING_FIELDS[st.field];
          const value =
            f.type === "num" ? parseNumber(text, { allowZero: true }) : text.slice(0, 1000);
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
    if (!st || !["PROMO_PHOTO", "ITEM_PHOTO", "EDIT_PHOTO"].includes(st.step)) {
      return next();
    }

    const photos = ctx.message.photo;
    const fileId = photos[photos.length - 1].file_id;

    try {
      if (st.step === "PROMO_PHOTO") {
        const promo = await db.savePromotion({ ...st.data, photo: fileId });
        states.delete(uid);
        await ctx.reply("⏳ Yangi aksiya foydalanuvchilarga yuborilmoqda...");
        const res = await broadcastNewPromo(ctx, promo);
        return ctx.reply(
          `✅ Yangi aksiya rasmi bilan e'lon qilindi!\n📨 Yuborildi: ${res.sent}/${res.total} ta foydalanuvchiga` +
            (res.failed ? ` (${res.failed} ta yetmadi)` : ""),
          getMainMenu(uid)
        );
      }

      if (st.step === "ITEM_PHOTO") {
        return await saveNewMenuItem(ctx, st, fileId);
      }

      await db.updateMenuItem(st.id, { photo: fileId });
      const itemId = st.id;
      states.delete(uid);
      await ctx.reply("✅ Rasm yangilandi!");
      return showItem(ctx, itemId);
    } catch (err) {
      return ctx.reply(`❌ ${err.message}`, cancelKb());
    }
  });
}

async function saveNewMenuItem(ctx, st, photo) {
  const cat = await db.getCategory(st.cid);
  if (!cat) throw new Error("Kategoriya topilmadi!");

  const item = await db.saveMenuItem({
    category: cat.name,
    ...st.data,
    photo,
  });

  states.delete(ctx.from.id);
  await ctx.reply(`✅ "${item.name}" menyuga qo‘shildi!`, getMainMenu(ctx.from.id));
  return showItem(ctx, item.id);
}

module.exports = { setupAdminHandlers, notifyAdmins };
