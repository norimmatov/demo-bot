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
const PAGE_SIZE = 10;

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

const variantSchema = new Schema(
  {
    _id: false,
    label: { type: String, required: true },
    price: { type: Number, required: true, min: 0 },
  }
);

const menuItemSchema = new Schema(
  {
    restaurantId: { type: String, required: true },
    id: { type: String, required: true },
    category: { type: String, required: true },
    name: { type: String, required: true },
    description: { type: String, default: "" },
    variants: { type: [variantSchema], default: [] },
    photo: { type: String, default: "" },
    available: { type: Boolean, default: true },
    sort: { type: Number, default: 0 },
  },
  { timestamps: true }
);
menuItemSchema.index({ restaurantId: 1, id: 1 }, { unique: true });
menuItemSchema.index({ restaurantId: 1, category: 1, sort: 1, name: 1 });

const promoSchema = new Schema(
  {
    restaurantId: { type: String, required: true },
    id: { type: String, required: true },
    title: { type: String, required: true },
    description: { type: String, default: "" },
    scheduleNote: { type: String, default: "" },
    price: { type: Number, default: 0, min: 0 },
    photo: { type: String, default: "" },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);
promoSchema.index({ restaurantId: 1, id: 1 }, { unique: true });
promoSchema.index({ restaurantId: 1, active: 1, createdAt: -1 });

const orderSchema = new Schema(
  {
    restaurantId: { type: String, required: true },
    orderId: { type: String, required: true },
    telegramId: { type: Number, required: true },
    clientName: String,
    branchId: { type: String, default: "sogdiana" },
    phone: String,
    address: String,
    locationCoords: { latitude: Number, longitude: Number },
    payment: String,
    paymentType: String,
    note: { type: String, default: "" },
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

const userSchema = new Schema(
  {
    restaurantId: { type: String, required: true },
    telegramId: { type: Number, required: true },
    branchId: { type: String, default: null },
  },
  { timestamps: true }
);
userSchema.index({ restaurantId: 1, telegramId: 1 }, { unique: true });

const counterSchema = new Schema({ _id: String, lastOrderId: { type: Number, default: 1000 } });

const settingSchema = new Schema({
  restaurantId: { type: String, required: true, unique: true },
  deliveryFee: Number,
  freeDeliveryFrom: Number,
  minOrder: Number,
  info: String,
  tezkorSeeded: Boolean,
});

const m = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);
const Category = m("Category", categorySchema);
const MenuItem = m("MenuItem", menuItemSchema);
const Promo = m("Promo", promoSchema);
const Order = m("Order", orderSchema);
const Cart = m("Cart", cartSchema);
const BotUser = m("BotUser", userSchema);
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
// HELPERS & INITIAL TEZKOR FOOD MENU
// =====================================

let idSeq = 0;
const newId = (prefix) =>
  prefix +
  Date.now().toString(36) +
  (idSeq++ % 46656).toString(36).padStart(3, "0") +
  Math.random().toString(36).slice(2, 4);

function cleanText(value, label, max) {
  const s = String(value ?? "").trim();
  if (!s) throw new Error(`${label} bo'sh bo'lishi mumkin emas!`);
  if (s.length > max) throw new Error(`${label} ${max} belgidan oshmasligi kerak!`);
  return s;
}

function cleanPrice(value, allowZero = false) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0 || (n === 0 && !allowZero)) {
    throw new Error("Narx noto'g'ri!");
  }
  return n;
}

const INITIAL_MENU = [
  {
    category: "🌯 Lavash",
    sort: 1,
    items: [
      {
        name: "Lavash mol go‘shti",
        variants: [
          { label: "Standart", price: 35000 },
          { label: "Standart pishloqli", price: 38000 },
          { label: "Katta pishloqli", price: 49000 },
        ],
      },
      {
        name: "Lavash tovuq go‘shti",
        variants: [
          { label: "Mini tovuq go‘shti", price: 15000 },
          { label: "Standart", price: 30000 },
          { label: "Standart pishloqli", price: 33000 },
        ],
      },
    ],
  },
  {
    category: "🥙 Pita",
    sort: 2,
    items: [
      {
        name: "Pita mol go‘shti",
        variants: [
          { label: "Mini", price: 18000 },
          { label: "Standart", price: 35000 },
          { label: "Standart pishloqli", price: 38000 },
          { label: "Katta pishloqli", price: 49000 },
        ],
      },
      {
        name: "Pita tovuq go‘shti",
        variants: [
          { label: "Mini", price: 15000 },
          { label: "Standart", price: 30000 },
          { label: "Standart pishloqli", price: 33000 },
        ],
      },
    ],
  },
  {
    category: "🍔 Burgerlar",
    sort: 3,
    items: [
      { name: "Gamburger", variants: [{ label: "Standart", price: 23000 }] },
      { name: "Dabl Gamburger", variants: [{ label: "Dabl", price: 33000 }] },
      { name: "Chizburger", variants: [{ label: "Standart", price: 26000 }] },
      { name: "Dabl Chizburger", variants: [{ label: "Dabl", price: 36000 }] },
    ],
  },
  {
    category: "🌭 Xot-doglar",
    sort: 4,
    items: [
      {
        name: "Xot-dog Batonda",
        variants: [
          { label: "1 ta sosiska", price: 15000 },
          { label: "2 ta sosiska", price: 17000 },
        ],
      },
      {
        name: "Xot-dog Nonda",
        variants: [
          { label: "1 ta sosiska", price: 14000 },
          { label: "2 ta sosiska", price: 15000 },
          { label: "3 ta sosiska", price: 20000 },
        ],
      },
      {
        name: "Xot-dog Sosiska Shams",
        variants: [
          { label: "1 ta sosiska", price: 12000 },
          { label: "2 ta sosiska", price: 13000 },
          { label: "4 ta sosiska", price: 15000 },
        ],
      },
      {
        name: "Xot-dog Sosiska Karol",
        variants: [
          { label: "1 ta sosiska", price: 13000 },
          { label: "2 ta sosiska", price: 14000 },
          { label: "3 ta sosiska", price: 15000 },
        ],
      },
      {
        name: "Xot-dog Katta Sosiska Karol",
        variants: [
          { label: "3 ta sosiska", price: 20000 },
          { label: "5 ta sosiska", price: 23000 },
          { label: "6 ta sosiska", price: 25000 },
        ],
      },
      {
        name: "Xot-dog Sosiska Kanadskiy",
        variants: [
          { label: "1 ta sosiska", price: 15000 },
          { label: "2 ta sosiska", price: 17000 },
          { label: "3 ta sosiska", price: 19000 },
        ],
      },
      {
        name: "Super Xot-dog (4 ta sosiska)",
        variants: [
          { label: "Standart", price: 27000 },
          { label: "Katta", price: 29000 },
        ],
      },
    ],
  },
  {
    category: "🍟 Fri, Kofe va Choy",
    sort: 5,
    items: [
      { name: "Fri", variants: [{ label: "Standart", price: 15000 }] },
      {
        name: "Kofe",
        variants: [
          { label: "MacCoffee 3v1", price: 6000 },
          { label: "Qora kofe", price: 6000 },
        ],
      },
      {
        name: "Choy",
        variants: [
          { label: "Choy", price: 3000 },
          { label: "Choy + Limon", price: 7000 },
        ],
      },
    ],
  },
];

const normItem = (i) =>
  i && {
    ...i,
    description: i.description || "",
    variants: Array.isArray(i.variants) ? i.variants : [],
    photo: i.photo || "",
    available: i.available !== false,
    sort: i.sort || 0,
  };

const normPromo = (p) =>
  p && {
    ...p,
    description: p.description || "",
    scheduleNote: p.scheduleNote || "",
    price: Number(p.price) || 0,
    photo: p.photo || "",
    active: p.active !== false,
  };

const ITEM_FIELDS = "id category name description variants photo available sort -_id";
const PROMO_FIELDS = "id title description scheduleNote price photo active createdAt -_id";

// =====================================
// INIT & SEED
// =====================================

async function seedTezkorFoodIfNeeded() {
  const setting = await Setting.findOne({ restaurantId: R }).lean();
  if (setting && setting.tezkorSeeded) return;

  for (const group of INITIAL_MENU) {
    let cat = await Category.findOne({ restaurantId: R, name: group.category }).lean();
    if (!cat) {
      cat = await Category.create({
        restaurantId: R,
        cid: newId("c"),
        name: group.category,
        sort: group.sort,
      });
    }

    for (let idx = 0; idx < group.items.length; idx++) {
      const it = group.items[idx];
      const exists = await MenuItem.exists({
        restaurantId: R,
        category: group.category,
        name: it.name,
      });
      if (!exists) {
        await MenuItem.create({
          restaurantId: R,
          id: newId("f"),
          category: group.category,
          name: it.name,
          variants: it.variants,
          photo: "",
          available: true,
          sort: idx + 1,
        });
      }
    }
  }

  await Setting.updateOne(
    { restaurantId: R },
    { $set: { tezkorSeeded: true, info: SHOP_INFO } },
    { upsert: true }
  );
}

async function initDB() {
  await connectDB();
  await Promise.all(
    [Category, MenuItem, Promo, Order, Cart, BotUser, Setting].map((M) =>
      M.init().catch(() => {})
    )
  );
  await seedTezkorFoodIfNeeded();
}

// =====================================
// USERS & BRANCH
// =====================================

async function touchUser(telegramId) {
  await connectDB();
  await BotUser.updateOne(
    { restaurantId: R, telegramId: Number(telegramId) },
    { $setOnInsert: { branchId: null } },
    { upsert: true }
  );
}

async function getUserBranch(telegramId) {
  await connectDB();
  const doc = await BotUser.findOne({ restaurantId: R, telegramId: Number(telegramId) }).lean();
  return doc?.branchId || null;
}

async function setUserBranch(telegramId, branchId) {
  await connectDB();
  await BotUser.updateOne(
    { restaurantId: R, telegramId: Number(telegramId) },
    { $set: { branchId } },
    { upsert: true }
  );
}

async function getAllUserIds() {
  await connectDB();
  const docs = await BotUser.find({ restaurantId: R }).select("telegramId -_id").lean();
  return docs.map((d) => d.telegramId);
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
// CATEGORIES & MENU ITEMS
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

async function getCatalogCategories() {
  await connectDB();
  const used = new Set(await MenuItem.distinct("category", { restaurantId: R }));
  return (await getCategories()).filter((c) => used.has(c.name));
}

async function addCategory(name) {
  await connectDB();
  const clean = cleanText(name, "Kategoriya nomi", 50);
  const last = await Category.findOne({ restaurantId: R }).sort({ sort: -1 }).lean();
  try {
    return await Category.create({
      restaurantId: R,
      cid: newId("c"),
      name: clean,
      sort: (last?.sort || 0) + 1,
    });
  } catch (err) {
    if (err.code === 11000) throw new Error("Bunday kategoriya allaqachon mavjud!");
    throw err;
  }
}

async function renameCategory(cid, newName) {
  await connectDB();
  const clean = cleanText(newName, "Kategoriya nomi", 50);
  const cat = await Category.findOne({ restaurantId: R, cid: String(cid) });
  if (!cat) throw new Error("Kategoriya topilmadi!");

  const dup = await Category.findOne({ restaurantId: R, name: clean, cid: { $ne: cat.cid } });
  if (dup) throw new Error("Bunday kategoriya allaqachon mavjud!");

  const oldName = cat.name;
  cat.name = clean;
  await cat.save();
  await MenuItem.updateMany({ restaurantId: R, category: oldName }, { $set: { category: clean } });
  return cat;
}

async function countItems(categoryName) {
  await connectDB();
  return MenuItem.countDocuments({ restaurantId: R, category: categoryName });
}

async function deleteCategory(cid) {
  await connectDB();
  const cat = await Category.findOne({ restaurantId: R, cid: String(cid) });
  if (!cat) throw new Error("Kategoriya topilmadi!");

  const n = await countItems(cat.name);
  if (n > 0) throw new Error(`Kategoriyada ${n} ta taom bor. Avval taomlarni o'chiring.`);
  await cat.deleteOne();
}

async function getItemsPage(categoryName, page = 0, size = PAGE_SIZE) {
  await connectDB();
  const filter = { restaurantId: R, category: categoryName };
  const total = await MenuItem.countDocuments(filter);
  const pages = Math.max(1, Math.ceil(total / size));
  const p = Math.min(Math.max(0, Number(page) || 0), pages - 1);

  const items = await MenuItem.find(filter)
    .select(ITEM_FIELDS)
    .sort({ sort: 1, name: 1 })
    .skip(p * size)
    .limit(size)
    .lean();

  return { items: items.map(normItem), total, page: p, pages };
}

async function getItem(id) {
  await connectDB();
  const item = await MenuItem.findOne({ restaurantId: R, id: String(id) }).select(ITEM_FIELDS).lean();
  return normItem(item) || null;
}

async function getItemsByIds(ids) {
  await connectDB();
  if (!ids.length) return [];
  const items = await MenuItem.find({ restaurantId: R, id: { $in: ids.map(String) } })
    .select(ITEM_FIELDS)
    .lean();
  return items.map(normItem);
}

function normalizeVariants(raw) {
  if (!Array.isArray(raw) || !raw.length) {
    throw new Error("Kamida bitta variant va narx kerak!");
  }
  return raw.map((v) => ({
    label: cleanText(v.label, "Variant nomi", 50),
    price: cleanPrice(v.price, false),
  }));
}

async function saveMenuItem({ category, name, description = "", variants, photo = "" }) {
  await connectDB();
  const cat = await getCategoryByName(category);
  if (!cat) throw new Error("Kategoriya topilmadi!");

  const cleanName = cleanText(name, "Taom nomi", 100);
  const cleanDesc = String(description || "").trim().slice(0, 300);
  const cleanVars = normalizeVariants(variants);

  return MenuItem.create({
    restaurantId: R,
    id: newId("f"),
    category: cat.name,
    name: cleanName,
    description: cleanDesc,
    variants: cleanVars,
    photo: String(photo || ""),
    available: true,
    sort: 99,
  });
}

async function updateMenuItem(itemId, patch) {
  await connectDB();
  const set = {};
  if (patch.name !== undefined) set.name = cleanText(patch.name, "Taom nomi", 100);
  if (patch.description !== undefined) set.description = String(patch.description || "").trim().slice(0, 300);
  if (patch.variants !== undefined) set.variants = normalizeVariants(patch.variants);
  if (patch.photo !== undefined) set.photo = String(patch.photo || "");
  if (patch.available !== undefined) set.available = Boolean(patch.available);

  if (!Object.keys(set).length) throw new Error("Yangilanadigan ma'lumot yo'q!");

  const res = await MenuItem.updateOne({ restaurantId: R, id: String(itemId) }, { $set: set });
  if (res.matchedCount === 0) throw new Error("Taom topilmadi!");
  return res;
}

async function deleteMenuItem(itemId) {
  await connectDB();
  const res = await MenuItem.deleteOne({ restaurantId: R, id: String(itemId) });
  if (res.deletedCount === 0) throw new Error("O'chiriladigan taom topilmadi!");
  return res;
}

// =====================================
// PROMOTIONS (AKSIYALAR)
// =====================================

async function getPromotions() {
  await connectDB();
  const docs = await Promo.find({ restaurantId: R, active: true })
    .select(PROMO_FIELDS)
    .sort({ createdAt: -1 })
    .lean();
  return docs.map(normPromo);
}

async function getPromotion(promoId) {
  await connectDB();
  const doc = await Promo.findOne({ restaurantId: R, id: String(promoId) })
    .select(PROMO_FIELDS)
    .lean();
  return normPromo(doc) || null;
}

async function savePromotion({ title, description = "", scheduleNote = "", price = 0, photo = "" }) {
  await connectDB();
  const doc = await Promo.create({
    restaurantId: R,
    id: newId("p"),
    title: cleanText(title, "Aksiya nomi", 140),
    description: String(description || "").trim().slice(0, 500),
    scheduleNote: String(scheduleNote || "").trim().slice(0, 200),
    price: cleanPrice(price, true),
    photo: String(photo || ""),
    active: true,
  });
  return normPromo(doc.toObject());
}

async function deletePromotion(promoId) {
  await connectDB();
  const res = await Promo.deleteOne({ restaurantId: R, id: String(promoId) });
  if (res.deletedCount === 0) throw new Error("Aksiya topilmadi!");
  return res;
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
  touchUser,
  getUserBranch,
  setUserBranch,
  getAllUserIds,
  getSettings,
  updateSettings,
  getCategories,
  getCategory,
  getCategoryByName,
  getCatalogCategories,
  addCategory,
  renameCategory,
  deleteCategory,
  countItems,
  getItemsPage,
  getItem,
  getItemsByIds,
  saveMenuItem,
  updateMenuItem,
  deleteMenuItem,
  getPromotions,
  getPromotion,
  savePromotion,
  deletePromotion,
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
