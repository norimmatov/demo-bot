const cfg = require("./config");

const fmt = (n) => Number(n || 0).toLocaleString("ru-RU") + " so‘m";

const isAdmin = (id) => cfg.ADMIN_IDS.includes(Number(id));

const STATUS = {
  accepted: { icon: "🟡", label: "Qabul qilindi" },
  preparing: { icon: "👨‍🍳", label: "Tayyorlanmoqda" },
  on_the_way: { icon: "🛵", label: "Yo‘lda" },
  delivered: { icon: "✅", label: "Yetkazildi" },
  cancelled: { icon: "❌", label: "Bekor qilindi" },
};

const FLOW = ["accepted", "preparing", "on_the_way", "delivered"];
const ACTIVE = ["accepted", "preparing", "on_the_way"];

const BRANCHES = {
  sogdiana: {
    id: "sogdiana",
    title: "1-filial: Sogdiana",
    short: "Sogdiana",
    address: "Mo‘ljal: Med kolledj, Sogdiana-A, 21",
    phone: "+998 91 559 74 00",
  },
  selxoz: {
    id: "selxoz",
    title: "2-filial: Selxoz",
    short: "Selxoz",
    address: "Nodirabegim ko‘chasi, 6",
    phone: "+998 91 557 74 00",
  },
  vogzal: {
    id: "vogzal",
    title: "3-filial: Vogzal",
    short: "Vogzal",
    address: "Abu Rayhon Beruniy ko‘chasi, 7",
    phone: "+998 97 921 74 00",
  },
};

const getBranch = (branchId) => BRANCHES[branchId] || BRANCHES.sogdiana;

const formatDate = (d) =>
  new Date(d).toLocaleString("ru-RU", {
    timeZone: cfg.TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const formatTime = (d) =>
  new Date(d).toLocaleTimeString("ru-RU", {
    timeZone: cfg.TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
  });

// Toshkent vaqti bo'yicha kun boshi (UTC+5)
function startOfDay(daysAgo = 0) {
  const OFFSET = 5 * 3600 * 1000;
  const local = new Date(Date.now() + OFFSET);
  const startUtc = Date.UTC(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate() - daysAgo
  );
  return new Date(startUtc - OFFSET);
}

function calcDelivery(subtotal, settings) {
  if (settings.freeDeliveryFrom > 0 && subtotal >= settings.freeDeliveryFrom) {
    return 0;
  }
  return settings.deliveryFee || 0;
}

function itemLines(order) {
  if (Array.isArray(order.items) && order.items.length) {
    return order.items
      .map((i) => `• ${i.name} × ${i.qty} = ${fmt(i.price * i.qty)}`)
      .join("\n");
  }
  return order.itemsText || "";
}

const num = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

// Taom variantlari: [{ label, price }]
function itemVariants(item) {
  return Array.isArray(item.variants)
    ? item.variants.filter((v) => v && v.label && Number(v.price) > 0)
    : [];
}

const priceTag = (item) => {
  const vs = itemVariants(item);
  if (!vs.length) return "narx yo‘q";
  return fmt(Math.min(...vs.map((v) => Number(v.price)))) + (vs.length > 1 ? " dan" : "");
};

const itemTitle = (i) => i.name;

function foodCard(item) {
  const out = [`🍽 <b>${item.name}</b>`];
  if (item.description) out.push(`<i>${item.description}</i>`);

  const vs = itemVariants(item);
  if (vs.length) {
    out.push("", "💰 <b>Narxlar:</b>");
    for (const v of vs) {
      out.push(`• ${v.label} — <b>${fmt(v.price)}</b>`);
    }
  } else {
    out.push("", "💰 Narx hozircha belgilanmagan");
  }

  if (!item.available) {
    out.push("", "❌ Hozircha mavjud emas");
  }

  return out.join("\n");
}

function promoCard(promo, { isBroadcast = false } = {}) {
  const head = isBroadcast
    ? "🆕 <b>YANGI AKSIYA — TEZKOR FOOD!</b> 🔥"
    : "🎁 <b>AKSIYA — TEZKOR FOOD</b> 🔥";
  const out = [head, "", `📌 <b>${promo.title}</b>`];
  if (promo.description) out.push(`📝 ${promo.description}`);
  if (promo.scheduleNote) out.push(`📍 ${promo.scheduleNote}`);
  if (Number(promo.price) > 0) out.push(`💰 Narxi: <b>${fmt(promo.price)}</b>`);
  out.push("", "🚚 Yetkazib berish: <b>Bepul | 24/7</b>");
  return out.join("\n");
}

const LINE = "━━━━━━━━━━━━━━━━━━";

function buildReceipt(order, { admin = false } = {}) {
  const st = STATUS[order.status] || STATUS.accepted;
  const fee = order.deliveryFee || 0;
  const sub =
    order.subtotal !== undefined && order.subtotal !== null
      ? order.subtotal
      : order.total - fee;
  const branch = getBranch(order.branchId);

  const out = [];
  out.push(admin ? `🆕 BUYURTMA #${order.orderId}` : `🧾 BUYURTMA CHEKI #${order.orderId}`);
  if (!admin) out.push(`🍕 ${cfg.SHOP_NAME}`);
  out.push(LINE);
  out.push(`📅 Sana: ${formatDate(order.createdAt || new Date())}`);
  out.push(`🏢 Filial: ${branch.title}`);
  out.push(`👤 Mijoz: ${order.clientName || "—"}`);
  if (admin) out.push(`🆔 Telegram ID: ${order.telegramId}`);
  out.push(`📞 Tel: ${order.phone || "—"}`);
  out.push(`📍 Manzil: ${order.address || "—"}`);
  out.push(`💳 To‘lov: ${order.payment || "—"}`);
  if (order.note) out.push(`📝 Izoh: ${order.note}`);
  out.push(LINE);
  out.push("🍽 BUYURTMA TARKIBI:");
  out.push(itemLines(order));
  out.push("");
  out.push(`🍽 Taomlar: ${fmt(sub)}`);
  out.push(`🚚 Yetkazib berish: ${fee > 0 ? fmt(fee) : "Bepul"}`);
  out.push(LINE);
  out.push(`💰 JAMI: ${fmt(order.total)}`);
  out.push(LINE);
  out.push(`${st.icon} Holati: ${st.label}`);

  if (!admin) {
    if (order.paymentType === "card" && cfg.CARD_INFO) {
      out.push("", `💳 To‘lov uchun karta:\n${cfg.CARD_INFO}`);
    }
    out.push("", "TEZKOR FOOD tanlaganingiz uchun rahmat! ❤️");
  }

  return out.join("\n");
}

const NOT_MODIFIED = /message is not modified/i;

async function render(ctx, text, keyboard, photo) {
  const extra = keyboard ? { parse_mode: "HTML", ...keyboard } : { parse_mode: "HTML" };
  const msg = ctx.callbackQuery && ctx.callbackQuery.message;

  if (msg && !photo && !msg.photo) {
    try {
      await ctx.editMessageText(text, extra);
      return;
    } catch (e) {
      if (NOT_MODIFIED.test(e.description || e.message || "")) return;
    }
  } else if (msg) {
    await ctx.deleteMessage().catch(() => {});
  }

  if (photo) {
    try {
      const caption = text.length > 1024 ? text.slice(0, 1021) + "…" : text;
      return await ctx.replyWithPhoto(photo, { caption, ...extra });
    } catch (e) {
      console.error("Rasm yuborilmadi:", e.message);
    }
  }

  return ctx.reply(text, extra);
}

module.exports = {
  fmt,
  isAdmin,
  STATUS,
  FLOW,
  ACTIVE,
  BRANCHES,
  getBranch,
  formatDate,
  formatTime,
  startOfDay,
  calcDelivery,
  buildReceipt,
  render,
  itemTitle,
  foodCard,
  promoCard,
  itemVariants,
  priceTag,
  num,
};
