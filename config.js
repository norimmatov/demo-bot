require("dotenv").config();

const restaurantId = process.env.SHOP_ID || process.env.RESTAURANT_ID;

if (!restaurantId || !restaurantId.trim()) {
  throw new Error(
    "SHOP_ID Environment Variables ichida ko'rsatilishi shart (masalan: tezkor_food)"
  );
}

// ADMIN_ID bitta yoki vergul bilan bir nechta bo'lishi mumkin: 123456,789012
const ADMIN_IDS = (process.env.ADMIN_ID || "")
  .split(",")
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isSafeInteger(n) && n > 0);

const num = (v, def = 0) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : def;
};

const DEFAULT_INFO = [
  "🍕🌯 TEZKOR FOOD — Samarqand",
  "Tez, mazali va kayfiyat bilan! ❤️ (24/7, Bepul yetkazib berish)",
  "",
  "1️⃣ Sogdiana — Mo‘ljal: Med kolledj, Sogdiana-A, 21 | Tel: +998 91 559 74 00",
  "2️⃣ Selxoz — Nodirabegim ko‘chasi, 6 | Tel: +998 91 557 74 00",
  "3️⃣ Vogzal — Abu Rayhon Beruniy ko‘chasi, 7 | Tel: +998 97 921 74 00",
  "",
  "📲 Instagram: @tezkor_food_samarqand",
].join("\n");

module.exports = {
  PORT: Number(process.env.PORT) || 3000,

  BOT_TOKEN: process.env.BOT_TOKEN,

  ADMIN_IDS,

  MONGO_URI: process.env.MONGO_URI,

  RESTAURANT_ID: restaurantId.trim(),

  SHOP_NAME: process.env.SHOP_NAME || "TEZKOR FOOD",

  SHOP_INFO: (process.env.SHOP_INFO || DEFAULT_INFO).replace(/\\n/g, "\n"),

  // TEZKOR FOOD standart sozlamalari (Admin panelda o'zgartirilishi mumkin)
  DELIVERY_FEE: num(process.env.DELIVERY_FEE, 0),
  FREE_DELIVERY_FROM: num(process.env.FREE_DELIVERY_FROM, 0),
  MIN_ORDER: num(process.env.MIN_ORDER, 0),

  CARD_INFO: (process.env.CARD_INFO || "").replace(/\\n/g, "\n"),

  WEBHOOK_URL: process.env.WEBHOOK_URL || process.env.RENDER_EXTERNAL_URL || "",
  USE_POLLING: process.env.USE_POLLING === "1",

  TIMEZONE: "Asia/Tashkent",
};
