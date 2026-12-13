const { Markup } = require("telegraf");
const { isAdmin } = require("./helpers");

const BTN = {
  MENU: "🍽 Menyu",
  PROMOS: "🎁 Aksiyalar",
  CART: "🛒 Savat",
  BRANCHES: "📍 Filiallar",
  ORDERS: "📦 Buyurtmalarim",
  INFO: "📞 Aloqa",
  ADMIN: "⚙️ Admin Panel",
  CANCEL: "❌ Bekor qilish",
  MANUAL: "✍️ Qo‘lda yozib kiritaman",
};

const MAIN_BUTTONS = [
  BTN.MENU,
  BTN.PROMOS,
  BTN.CART,
  BTN.BRANCHES,
  BTN.ORDERS,
  BTN.INFO,
  BTN.ADMIN,
];

function getMainMenu(userId) {
  const rows = [
    [BTN.MENU, BTN.PROMOS],
    [BTN.CART, BTN.BRANCHES],
    [BTN.ORDERS, BTN.INFO],
  ];

  if (isAdmin(userId)) {
    rows.push([BTN.ADMIN]);
  }

  return Markup.keyboard(rows).resize();
}

module.exports = { BTN, MAIN_BUTTONS, getMainMenu };
