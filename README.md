# 🍕🌯 TEZKOR FOOD — Telegram Buyurtma Boti (Samarqand)

Samarqanddagi **TEZKOR FOOD** fast-food tarmog‘i uchun **Telegraf**, **Node.js** va **MongoDB** asosida qurilgan Telegram bot. Barcha jarayonlar (menyu, variantlar, savat, buyurtma rasmiylashtirish, buyurtma holatini kuzatish va aksiyalar) **faqat Telegram tugmalari** orqali ishlaydi (WebApp / Mini App ishlatilmaydi).

---

## ✨ Asosiy imkoniyatlar

* **Menyu va variantlar:**
  * *🌯 Lavash* (mol go‘shti va tovuq go‘shti variantlari)
  * *🥙 Pita* (mol go‘shti va tovuq go‘shti variantlari)
  * *🍔 Burgerlar* (Gamburger, Dabl Gamburger, Chizburger, Dabl Chizburger)
  * *🌭 Xot-doglar* (Batonda, Nonda, Shams, Karol, Katta Karol, Kanadskiy, Super Xot-dog)
  * *🍟 Fri, Kofe va Choy*
* **3 ta filial (24/7, bepul yetkazib berish):**
  * **1-filial: Sogdiana** — Mo‘ljal: Med kolledj, Sogdiana-A, 21 (`+998 91 559 74 00`)
  * **2-filial: Selxoz** — Nodirabegim ko‘chasi, 6 (`+998 91 557 74 00`)
  * **3-filial: Vogzal** — Abu Rayhon Beruniy ko‘chasi, 7 (`+998 97 921 74 00`)
* **Savat va buyurtma:**
  * Mahsulotlarni variant bo‘yicha qo‘shish/kamaytirish (savat MongoDB’da saqlanadi)
  * Telefon raqam, lokatsiya / qo‘lda manzil / oxirgi manzil, to‘lov turi (naqd yoki karta) va **qo‘shimcha izoh** (yoki *«Izohsiz davom etish»*)
  * Buyurtma holatini admin paneldan o‘zgartirish (**Qabul qilindi**, **Tayyorlanmoqda**, **Yo‘lda**, **Yetkazildi**, **Bekor qilindi**) va mijozga xabar yuborish
* **Admin panel va Aksiyalar (`🎁 Aksiyalar`):**
  * Yangi aksiya qo‘shish (nomi, tavsifi, kun/filial eslatmasi, narxi va rasmi)
  * Yangi aksiya saqlanganda botdagi foydalanuvchilarga **rasmi va tavsifi bilan «🆕 YANGI AKSIYA!»** xabarini yuborish
  * Menyu, kategoriyalar, buyurtmalar, statistika va sozlamalarni boshqarish

---

## 📁 Loyiha tuzilmasi

```text
├── bot.js          # Asosiy bot logikasi, menyu, savat, buyurtma oqimi va HTTP/webhook server
├── admin.js        # Admin panel, buyurtmalar holati, menyu tahriri va aksiyalar tarqatish
├── db.js           # MongoDB (Mongoose) sxemalari, boshlang'ich menyu seed va so'rovlar
├── keyboards.js    # Asosiy reply klaviatura va tugma nomlari
├── helpers.js      # Formatlash, chek, taom/aksiya kartochkalari va filial ma'lumotlari
├── config.js       # Environment o'zgaruvchilari va standart sozlamalar
├── package.json    # Loyiha bog'liqliklari va skriptlari
└── package-lock.json
