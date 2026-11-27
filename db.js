const mongoose = require("mongoose");

const {
  MONGO_URI,
  RESTAURANT_ID: R,
  DELIVERY_FEE,
  FREE_DELIVERY_FROM,
  MIN_ORDER,
  SHOP_INFO,
} = require("./config");

const { Schema } = mongoose;
const PAGE_SIZE = 8;

// =====================================
// MODELS
// =====================================

const categorySchema = new Schema(
  {
    restaurantId: { type: String, required: true },
    cid: { type: String, required: true },
    name: { type: String, required: true },
    sort: { type: Number, default: 0 },
  },
  { timestamps: true }
);
categorySchema.index({ restaurantId: 1, cid: 1 }, { unique: true });
categorySchema.index({ restaurantId: 1, name: 1 }, { unique: true });

const perfumeSchema = new Schema(
  {
    restaurantId: { type: String, required: true },
    id: { type: String, required: true },
    category: { type: String, required: true },
    name: { type: String, required: true },
    code: { type: String, default: "" }, // do'kon katalogidagi kod, masalan A34
    codeKey: { type: String, default: "" }, // qidiruv uchun normallangan kod
    brand: { type: String, default: "" },
    country: { type: String, default: "" },
    volume: { type: Number, default: 0 }, // ml
    price: { type: Number, required: true, min: 1 },
    top: { type: String, default: "" }, // yuqori notalar
    heart: { type: String, default: "" }, // o'rta notalar
    base: { type: String, default: "" }, // baza notalar
    description: { type: String, default: "" },
    photo: { type: String, default: "" }, // Telegram file_id (rasm Mongo'da saqlanmaydi!)
    available: { type: Boolean, default: true },
  },
  { timestamps: true }
);
perfumeSchema.index({ restaurantId: 1, id: 1 }, { unique: true });
perfumeSchema.index({ restaurantId: 1, category: 1, brand: 1, name: 1 });
// Kod bo'sh bo'lmasa, do'kon ichida takrorlanmasin
perfumeSchema.index(
  { restaurantId: 1, codeKey: 1 },
  { unique: true, partialFilterExpression: { codeKey: { $gt: "" } } }
);

const orderSchema = new Schema(
  {
    restaurantId: { type: String, required: true },
    orderId: { type: String, required: true },
    telegramId: { type: Number, required: true },
    clientName: String,
    phone: String,
    address: String,
    locationCoords: { latitude: Number, longitude: Number },
    payment: String,
    paymentType: String,
    note: { type: String, default: "" }, // mijozning do'konga izohi
    items: [{ _id: false, id: String, name: String, price: Number, qty: Number }],
    itemsText: String,
    subtotal: Number,
    deliveryFee: { type: Number, default: 0 },
    total: { type: Number, required: true },
    status: { type: String, default: "accepted" },
  },
  { timestamps: true }
);
orderSchema.index({ restaurantId: 1, orderId: 1 }, { unique: true });
orderSchema.index({ restaurantId: 1, telegramId: 1, createdAt: -1 });
orderSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });

// Savat bazada saqlanadi (Render uxlab/qayta yuklansa ham yo'qolmaydi), 7 kundan keyin o'zi o'chadi
const cartSchema = new Schema(
  {
    restaurantId: { type: String, required: true },
    telegramId: { type: Number, required: true },
    items: { type: Schema.Types.Mixed, default: {} },
    updatedAt: { type: Date, default: Date.now },
  },
  { minimize: false }
);
cartSchema.index({ restaurantId: 1, telegramId: 1 }, { unique: true });
cartSchema.index({ updatedAt: 1 }, { expireAfterSeconds: 7 * 24 * 3600 });

const counterSchema = new Schema({ _id: String, lastOrderId: { type: Number, default: 1000 } });

const settingSchema = new Schema({
  restaurantId: { type: String, required: true, unique: true },
  deliveryFee: Number,
  freeDeliveryFrom: Number,
  minOrder: Number,
  info: String,
  seeded: Boolean,
});

const m = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);
const Category = m("Category", categorySchema);
const Perfume = m("Perfume", perfumeSchema);
const Order = m("Order", orderSchema);
const Cart = m("Cart", cartSchema);
const OrderCounter = m("OrderCounter", counterSchema);
const Setting = m("Setting", settingSchema);

// =====================================
// CONNECTION
// =====================================

let mongoPromise = null;

async function connectDB() {
  if (mongoose.connection.readyState === 1) return mongoose.connection;
  if (mongoPromise) return mongoPromise;

  mongoPromise = mongoose.connect(MONGO_URI, {
    maxPoolSize: 10,
    minPoolSize: 1,
    serverSelectionTimeoutMS: 15000,
    socketTimeoutMS: 45000,
  });

  try {
    await mongoPromise;
    console.log("MongoDB muvaffaqiyatli ulandi ✅");
    return mongoose.connection;
  } catch (err) {
    console.error("MongoDB ulanish xatosi:", err.message);
    throw err;
  } finally {
    mongoPromise = null;
  }
}

// =====================================
// HELPERS
// =====================================

const newId = (prefix) => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

function cleanText(value, label, max) {
  const s = String(value ?? "").trim();
  if (!s) throw new Error(`${label} bo'sh bo'lishi mumkin emas!`);
  if (s.length > max) throw new Error(`${label} ${max} belgidan oshmasligi kerak!`);
  return s;
}

function cleanPrice(value) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error("Narx noto'g'ri!");
  return n;
}

// Ixtiyoriy matn maydonlari: [yorliq, maksimal uzunlik]
const TEXT_FIELDS = {
  brand: ["Brend", 60],
  country: ["Davlat", 40],
  top: ["Yuqori notalar", 150],
  heart: ["O'rta notalar", 150],
  base: ["Baza notalar", 150],
  description: ["Tavsif", 300],
};

function buildFields(p) {
  const set = {};
  if (p.name !== undefined) set.name = cleanText(p.name, "Atir nomi", 100);
  if (p.price !== undefined) set.price = cleanPrice(p.price);
  if (p.code !== undefined) {
    const c = String(p.code).trim().toUpperCase().replace(/\s+/g, "");
    if (c.length > 20) throw new Error("Kod 20 belgidan oshmasligi kerak!");
    if (c && !codeKeyOf(c)) throw new Error("Kod noto'g'ri! Masalan: A34");
    set.code = c;
    set.codeKey = codeKeyOf(c);
  }
  if (p.volume !== undefined) {
    const v = Number(p.volume);
    if (!Number.isSafeInteger(v) || v < 0 || v > 5000) throw new Error("Hajm noto'g'ri!");
    set.volume = v;
  }
  for (const [key, [label, max]] of Object.entries(TEXT_FIELDS)) {
    if (p[key] === undefined) continue;
    const s = String(p[key]).trim();
    if (s.length > max) throw new Error(`${label} ${max} belgidan oshmasligi kerak!`);
    set[key] = s;
  }
  if (p.photo !== undefined) set.photo = String(p.photo);
  if (p.available !== undefined) set.available = Boolean(p.available);
  return set;
}

const normItem = (i) =>
  i && {
    ...i,
    code: i.code || "",
    brand: i.brand || "",
    country: i.country || "",
    volume: i.volume || 0,
    top: i.top || "",
    heart: i.heart || "",
    base: i.base || "",
    description: i.description || "",
    photo: i.photo || "",
    available: i.available !== false,
  };

const ITEM_FIELDS =
  "id category name code codeKey brand country volume price top heart base description photo available -_id";

// =====================================
// INIT
// =====================================

const SEED_CATEGORIES = ["👨 Erkaklar atirlari", "👩 Ayollar atirlari", "✨ Unisex atirlar"];

async function syncCategories() {
  const names = await Perfume.distinct("category", { restaurantId: R });
  const existing = await Category.find({ restaurantId: R }).lean();
  const have = new Set(existing.map((c) => c.name));
  let sort = existing.reduce((mx, c) => Math.max(mx, c.sort || 0), 0);

  for (const name of names.sort()) {
    if (!have.has(name)) await Category.create({ restaurantId: R, cid: newId("c"), name, sort: ++sort });
  }
}

async function seedIfFirstRun() {
  const setting = await Setting.findOne({ restaurantId: R }).lean();
  if (setting && setting.seeded) return;

  if ((await Category.countDocuments({ restaurantId: R })) === 0) {
    let sort = 0;
    for (const name of SEED_CATEGORIES) {
      await Category.create({ restaurantId: R, cid: newId("c"), name, sort: ++sort });
    }
  }
  await Setting.updateOne({ restaurantId: R }, { $set: { seeded: true } }, { upsert: true });
}

async function initDB() {
  await connectDB();
  // Indekslar (jumladan savatning TTL indeksi) ishga tushishda yaratilsin
  await Promise.all([Category, Perfume, Order, Cart].map((M) => M.init().catch(() => {})));
  await syncCategories();
  await seedIfFirstRun();
}

// =====================================
// SETTINGS
// =====================================

async function getSettings() {
  await connectDB();
  const doc = await Setting.findOne({ restaurantId: R }).lean();
  return {
    deliveryFee: doc?.deliveryFee ?? DELIVERY_FEE,
    freeDeliveryFrom: doc?.freeDeliveryFrom ?? FREE_DELIVERY_FROM,
    minOrder: doc?.minOrder ?? MIN_ORDER,
    info: doc?.info || SHOP_INFO,
  };
}

async function updateSettings(patch) {
  await connectDB();
  await Setting.updateOne({ restaurantId: R }, { $set: patch }, { upsert: true });
}

// =====================================
// CATEGORIES
// =====================================

async function getCategories() {
  await connectDB();
  return Category.find({ restaurantId: R }).sort({ sort: 1, name: 1 }).select("cid name -_id").lean();
}

async function getCategory(cid) {
  await connectDB();
  return Category.findOne({ restaurantId: R, cid: String(cid) }).select("cid name -_id").lean();
}

async function getCategoryByName(name) {
  await connectDB();
  return Category.findOne({ restaurantId: R, name }).select("cid name -_id").lean();
}

// Mijozga faqat ichida atiri bor kategoriyalar ko'rinadi
async function getMenuCategories() {
  await connectDB();
  const used = new Set(await Perfume.distinct("category", { restaurantId: R }));
  return (await getCategories()).filter((c) => used.has(c.name));
}

async function addCategory(name) {
  await connectDB();
  const clean = cleanText(name, "Kategoriya nomi", 40);
  const last = await Category.findOne({ restaurantId: R }).sort({ sort: -1 }).lean();

  try {
    return await Category.create({ restaurantId: R, cid: newId("c"), name: clean, sort: (last?.sort || 0) + 1 });
  } catch (err) {
    if (err.code === 11000) throw new Error("Bunday kategoriya allaqachon mavjud!");
    throw err;
  }
}

async function renameCategory(cid, newName) {
  await connectDB();
  const clean = cleanText(newName, "Kategoriya nomi", 40);
  const cat = await Category.findOne({ restaurantId: R, cid: String(cid) });
  if (!cat) throw new Error("Kategoriya topilmadi!");

  const dup = await Category.findOne({ restaurantId: R, name: clean, cid: { $ne: cat.cid } });
  if (dup) throw new Error("Bunday kategoriya allaqachon mavjud!");

  const oldName = cat.name;
  cat.name = clean;
  await cat.save();
  await Perfume.updateMany({ restaurantId: R, category: oldName }, { $set: { category: clean } });
  return cat;
}

async function countItems(categoryName) {
  await connectDB();
  return Perfume.countDocuments({ restaurantId: R, category: categoryName });
}

async function deleteCategory(cid) {
  await connectDB();
  const cat = await Category.findOne({ restaurantId: R, cid: String(cid) });
  if (!cat) throw new Error("Kategoriya topilmadi!");

  const n = await countItems(cat.name);
  if (n > 0) throw new Error(`Kategoriyada ${n} ta atir bor. Avval atirlarni o'chiring.`);
  await cat.deleteOne();
}

// =====================================
// PERFUMES (keshsiz: o'zgarish mijozda shu zahoti ko'rinadi)
// =====================================

// Atirlar ko'p bo'lgani uchun sahifalab olinadi (Telegram bitta xabarga 100 tugma sig'diradi)
async function getItemsPage(categoryName, page = 0, size = PAGE_SIZE) {
  await connectDB();
  const filter = { restaurantId: R, category: categoryName };
  const total = await Perfume.countDocuments(filter);
  const pages = Math.max(1, Math.ceil(total / size));
  const p = Math.min(Math.max(0, Number(page) || 0), pages - 1);

  const items = await Perfume.find(filter)
    .select(ITEM_FIELDS)
    .sort({ brand: 1, name: 1 })
    .skip(p * size)
    .limit(size)
    .lean();

  return { items: items.map(normItem), total, page: p, pages };
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// "A34", "a-34", "A 34" -> "A34". Kirill o'xshash harflar (А, В, Е...) lotinga o'giriladi
const LOOKALIKE = { А: "A", В: "B", Е: "E", К: "K", М: "M", Н: "H", О: "O", Р: "P", С: "C", Т: "T", Х: "X" };
const codeKeyOf = (c) =>
  String(c ?? "")
    .toUpperCase()
    .replace(/[АВЕКМНОРСТХ]/g, (ch) => LOOKALIKE[ch])
    .replace(/[^0-9A-ZА-ЯЁ]/g, "");

// Har bir so'z nom YOKI brend yoki kod boshida bo'lishi kerak; yoki butun so'rov kodning boshi bo'lsa
function buildSearchFilter(query) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
  if (!words.length) return null;

  const byWords = {
    $and: words.map((w) => {
      const or = [{ name: new RegExp(escRe(w.slice(0, 30)), "i") }, { brand: new RegExp(escRe(w.slice(0, 30)), "i") }];
      const key = codeKeyOf(w);
      if (key) or.push({ codeKey: new RegExp("^" + escRe(key)) });
      return { $or: or };
    }),
  };

  const whole = codeKeyOf(query);
  const or = [byWords];
  if (whole.length >= 2) or.push({ codeKey: new RegExp("^" + escRe(whole)) });

  return { restaurantId: R, $or: or };
}

async function searchItems(query, limit = 10) {
  await connectDB();
  const filter = buildSearchFilter(query);
  if (!filter) return { items: [], total: 0 };

  const [items, total] = await Promise.all([
    Perfume.find(filter).select(ITEM_FIELDS).sort({ brand: 1, name: 1 }).limit(limit).lean(),
    Perfume.countDocuments(filter),
  ]);
  return { items: items.map(normItem), total };
}

const dupGuard = async (fn) => {
  try {
    return await fn();
  } catch (e) {
    if (e.code === 11000) throw new Error("Bu kod allaqachon boshqa atirda bor!");
    throw e;
  }
};

async function isCodeTaken(code, exceptId) {
  await connectDB();
  const key = codeKeyOf(code);
  if (!key) return false;
  const q = { restaurantId: R, codeKey: key };
  if (exceptId) q.id = { $ne: String(exceptId) };
  return Boolean(await Perfume.exists(q));
}

async function getItemByCode(code) {
  await connectDB();
  const key = codeKeyOf(code);
  if (!key) return null;
  const item = await Perfume.findOne({ restaurantId: R, codeKey: key }).select(ITEM_FIELDS).lean();
  return normItem(item) || null;
}

async function getItem(id) {
  await connectDB();
  const item = await Perfume.findOne({ restaurantId: R, id: String(id) }).select(ITEM_FIELDS).lean();
  return normItem(item) || null;
}

async function getItemsByIds(ids) {
  await connectDB();
  if (!ids.length) return [];
  const items = await Perfume.find({ restaurantId: R, id: { $in: ids.map(String) } })
    .select(ITEM_FIELDS)
    .lean();
  return items.map(normItem);
}

async function saveMenuItem({ category, ...data }) {
  await connectDB();
  const cat = await getCategoryByName(category);
  if (!cat) throw new Error("Kategoriya topilmadi!");

  const fields = buildFields(data);
  if (!fields.name || !fields.price) throw new Error("Nom va narx majburiy!");

  return dupGuard(() => Perfume.create({ restaurantId: R, id: newId("i"), category: cat.name, ...fields }));
}

async function updateMenuItem(itemId, patch) {
  await connectDB();
  const set = buildFields(patch);
  if (!Object.keys(set).length) throw new Error("Yangilanadigan ma'lumot yo'q!");

  const result = await dupGuard(() => Perfume.updateOne({ restaurantId: R, id: String(itemId) }, { $set: set }));
  if (result.matchedCount === 0) throw new Error("Atir topilmadi!");
  return result;
}

async function deleteMenuItem(itemId) {
  await connectDB();
  const result = await Perfume.deleteOne({ restaurantId: R, id: String(itemId) });
  if (result.deletedCount === 0) throw new Error("O'chiriladigan atir topilmadi!");
  return result;
}

// =====================================
// CART
// =====================================

async function loadCart(telegramId) {
  await connectDB();
  const doc = await Cart.findOne({ restaurantId: R, telegramId: Number(telegramId) }).lean();
  return { ...(doc?.items || {}) };
}

async function saveCart(telegramId, items) {
  await connectDB();
  const filter = { restaurantId: R, telegramId: Number(telegramId) };
  if (!Object.keys(items).length) return Cart.deleteOne(filter);
  return Cart.updateOne(filter, { $set: { items, updatedAt: new Date() } }, { upsert: true });
}

// =====================================
// ORDERS
// =====================================

async function getNextOrderId() {
  await connectDB();
  const counterId = `order_id:${R}`;

  try {
    await OrderCounter.updateOne({ _id: counterId }, { $setOnInsert: { lastOrderId: 1000 } }, { upsert: true });
  } catch (err) {
    if (err.code !== 11000) throw err;
  }

  const counter = await OrderCounter.findOneAndUpdate(
    { _id: counterId },
    { $inc: { lastOrderId: 1 } },
    { new: true }
  ).lean();

  if (!counter) throw new Error("Buyurtma raqamini yaratib bo'lmadi!");
  return `ORD-${counter.lastOrderId}`;
}

async function saveOrder(data) {
  await connectDB();
  const order = await Order.create({ restaurantId: R, ...data });
  console.log(`Buyurtma saqlandi: ${order.orderId}`);
  return order.toObject();
}

async function getOrder(orderId) {
  await connectDB();
  return Order.findOne({ restaurantId: R, orderId: String(orderId) }).lean();
}

async function setOrderStatus(orderId, status) {
  await connectDB();
  return Order.findOneAndUpdate(
    { restaurantId: R, orderId: String(orderId) },
    { $set: { status } },
    { new: true }
  ).lean();
}

async function getOrdersByStatus(statuses, limit = 30) {
  await connectDB();
  return Order.find({ restaurantId: R, status: { $in: statuses } }).sort({ createdAt: -1 }).limit(limit).lean();
}

async function getRecentOrders(limit = 15) {
  await connectDB();
  return Order.find({ restaurantId: R }).sort({ createdAt: -1 }).limit(limit).lean();
}

async function getUserOrders(telegramId, limit = 5) {
  await connectDB();
  return Order.find({ restaurantId: R, telegramId: Number(telegramId) }).sort({ createdAt: -1 }).limit(limit).lean();
}

async function getLastOrder(telegramId) {
  await connectDB();
  return Order.findOne({ restaurantId: R, telegramId: Number(telegramId), address: { $exists: true, $ne: "" } })
    .sort({ createdAt: -1 })
    .lean();
}

async function getStats(since) {
  await connectDB();
  const match = { restaurantId: R };
  if (since) match.createdAt = { $gte: since };

  const rows = await Order.aggregate([
    { $match: match },
    { $group: { _id: "$status", count: { $sum: 1 }, sum: { $sum: "$total" } } },
  ]);

  let count = 0;
  let revenue = 0;
  let cancelled = 0;

  for (const r of rows) {
    if (r._id === "cancelled") cancelled += r.count;
    else {
      count += r.count;
      revenue += r.sum;
    }
  }

  return { count, revenue, cancelled };
}

module.exports = {
  PAGE_SIZE,
  connectDB,
  initDB,
  getSettings,
  updateSettings,
  getCategories,
  getCategory,
  getCategoryByName,
  getMenuCategories,
  addCategory,
  renameCategory,
  deleteCategory,
  countItems,
  getItemsPage,
  searchItems,
  buildSearchFilter,
  codeKeyOf,
  isCodeTaken,
  getItemByCode,
  getItem,
  getItemsByIds,
  saveMenuItem,
  updateMenuItem,
  deleteMenuItem,
  loadCart,
  saveCart,
  getNextOrderId,
  saveOrder,
  getOrder,
  setOrderStatus,
  getOrdersByStatus,
  getRecentOrders,
  getUserOrders,
  getLastOrder,
  getStats,
};
