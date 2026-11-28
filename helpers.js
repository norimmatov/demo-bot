const cfg = require("./config");

const fmt = (n) => Number(n || 0).toLocaleString("ru-RU") + " so‘m";

const isAdmin = (id) => cfg.ADMIN_IDS.includes(Number(id));

const STATUS = {
  accepted: { icon: "🟡", label: "Qabul qilindi" },
  preparing: { icon: "📦", label: "Tayyorlanmoqda" },
  on_the_way: { icon: "🚚", label: "Yo‘lda" },
  delivered: { icon: "✅", label: "Yetkazildi" },
  cancelled: { icon: "❌", label: "Bekor qilindi" },
};

const FLOW = ["accepted", "preparing", "on_the_way", "delivered"];
const ACTIVE = ["accepted", "preparing", "on_the_way"];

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

// Toshkent vaqti bo'yicha kun boshi (UTC+5, yozgi vaqt yo'q)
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

// "Erkaklar", "Women", "Унисекс" ... -> "erkak" | "ayol" | "unisex" | null
function genderKeyword(t) {
  const n = String(t || "").toLowerCase();
  if (/unisex|унисекс/.test(n)) return "unisex";
  if (/ayol|women|woman|female|жен/.test(n)) return "ayol";
  if (/erkak|\bmen\b|\bmale\b|муж/.test(n)) return "erkak";
  return null;
}

// ---- Sotuv variantlari: surtiladigan (2/3/7 gr), sepiladigan (5/10/30 gr), original flakon ----
const VARIANTS = [
  { k: "r2", g: 2, icon: "🔸", short: "Surt. 2gr", label: "Surtiladigan 2 gr" },
  { k: "r3", g: 3, icon: "🔸", short: "Surt. 3gr", label: "Surtiladigan 3 gr" },
  { k: "r7", g: 7, icon: "🔸", short: "Surt. 7gr", label: "Surtiladigan 7 gr" },
  { k: "s5", g: 5, icon: "💨", short: "Sepil. 5gr", label: "Sepiladigan 5 gr" },
  { k: "s10", g: 10, icon: "💨", short: "Sepil. 10gr", label: "Sepiladigan 10 gr" },
  { k: "s30", g: 30, icon: "💨", short: "Sepil. 30gr", label: "Sepiladigan 30 gr" },
  { k: "o", g: 0, icon: "🧴", short: "Original", label: "Original flakon" },
];
const VARIANT_BY_GRAM = { 2: "r2", 3: "r3", 7: "r7", 5: "s5", 10: "s10", 30: "s30" };

// Aniq narx bo'lsa shu; bo'lmasa "1 gramm narxi × gramm"; original uchun item.price
function variantPrice(item, k) {
  if (k === "o") return item.price > 0 ? item.price : 0;
  const v = VARIANTS.find((x) => x.k === k);
  if (!v) return 0;
  const explicit = item.vp && item.vp[k];
  if (explicit > 0) return explicit;
  return item.gramPrice > 0 ? item.gramPrice * v.g : 0;
}

const itemVariants = (item) =>
  VARIANTS.map((v) => ({ ...v, price: variantPrice(item, v.k) })).filter((v) => v.price > 0);

const variantLabel = (item, k) => {
  const v = VARIANTS.find((x) => x.k === k) || VARIANTS[VARIANTS.length - 1];
  return k === "o" && item.volume ? `${v.label} (${item.volume} ml)` : v.label;
};

const num = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

// Ro'yxatdagi tugma uchun: "40 000 so‘mdan"
const priceTag = (item) => {
  const vs = itemVariants(item);
  if (!vs.length) return "narx yo‘q";
  return fmt(Math.min(...vs.map((v) => v.price))) + (vs.length > 1 ? "dan" : "");
};

// Atir nomi: "[A34] Dior Sauvage"
const itemTitle = (i) =>
  (i.code ? `[${i.code}] ` : "") +
  [i.brand, i.name].filter(Boolean).join(" ");

// Mijozga ko'rsatiladigan atir kartochkasi (rasm tagidagi ma'lumot)
function perfumeCard(i) {
  const out = [`🧴 ${i.brand ? i.brand + " — " : ""}${i.name}`, ""];
  if (i.code) out.push(`🔖 Kod: ${i.code}`);
  if (i.country) out.push(`🌍 Davlat: ${i.country}`);
  const vs = itemVariants(i);
  if (vs.length) {
    out.push("", "💰 Narxlar:");
    for (const v of vs) out.push(`${v.icon} ${variantLabel(i, v.k)} — ${fmt(v.price)}`);
  } else {
    out.push("", "💰 Narx hozircha belgilanmagan");
  }
  if (i.top || i.heart || i.base) {
    out.push("", "🎼 Notalar:");
    if (i.top) out.push(`🔝 Yuqori: ${i.top}`);
    if (i.heart) out.push(`💚 O‘rta: ${i.heart}`);
    if (i.base) out.push(`🪵 Baza: ${i.base}`);
  }
  if (i.description) out.push("", `📝 ${i.description}`);
  if (!i.available) out.push("", "❌ Hozircha mavjud emas");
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

  const out = [];

  out.push(admin ? `🆕 BUYURTMA #${order.orderId}` : `🧾 BUYURTMA CHEKI #${order.orderId}`);
  if (!admin) out.push(`🏪 ${cfg.SHOP_NAME}`);
  out.push(LINE);
  out.push(`📅 Sana: ${formatDate(order.createdAt || new Date())}`);
  out.push(`👤 Mijoz: ${order.clientName || "—"}`);
  if (admin) out.push(`🆔 Telegram ID: ${order.telegramId}`);
  out.push(`📞 Tel: ${order.phone || "—"}`);
  out.push(`📍 Manzil: ${order.address || "—"}`);
  out.push(`💳 To‘lov: ${order.payment || "—"}`);
  if (order.note) out.push(`📝 Izoh: ${order.note}`);
  out.push(LINE);
  out.push("🛒 BUYURTMA TARKIBI:");
  out.push(itemLines(order));
  out.push("");
  out.push(`🧴 Atirlar: ${fmt(sub)}`);
  out.push(`🚚 Yetkazib berish: ${fee > 0 ? fmt(fee) : "Bepul"}`);
  out.push(LINE);
  out.push(`💰 JAMI: ${fmt(order.total)}`);
  out.push(LINE);
  out.push(`${st.icon} Holati: ${st.label}`);

  if (!admin) {
    if (order.paymentType === "card" && cfg.CARD_INFO) {
      out.push("", `💳 To‘lov uchun karta:\n${cfg.CARD_INFO}`);
    }
    out.push("", "Xaridingiz uchun rahmat! 🙌");
  }

  return out.join("\n");
}

const NOT_MODIFIED = /message is not modified/i;

/**
 * Xabarni "joyida yangilaydi": oddiy matn bo'lsa tahrirlaydi,
 * rasm bilan bog'liq bo'lsa eskisini o'chirib yangisini yuboradi.
 */
async function render(ctx, text, keyboard, photo) {
  const extra = keyboard ? { ...keyboard } : {};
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
  formatDate,
  formatTime,
  startOfDay,
  calcDelivery,
  buildReceipt,
  render,
  itemTitle,
  perfumeCard,
  genderKeyword,
  VARIANTS,
  VARIANT_BY_GRAM,
  variantPrice,
  variantLabel,
  itemVariants,
  priceTag,
  num,
};
