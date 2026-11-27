# Parfumeriya buyurtma boti (Telegram)

Node.js + Telegraf + MongoDB. Render.com'da webhook rejimida ishlaydi.

## Imkoniyatlar
- **Katalog**: kategoriyalar (👨 Erkaklar / 👩 Ayollar / ✨ Unisex — admin istalgancha qo'sha oladi) → atirlar ro'yxati (sahifalab, 8 tadan) → atir kartochkasi.
- **Qidiruv**: "🔎 Qidirish" tugmasi yoki oddiy matn yozish (`sauvage`, `dior`, `dior sauvage`) — nom va brend bo'yicha, eng mos 10 tasi chiqadi.
- **Atir kartochkasi**: rasm + brend, davlat, hajm, narx, notalar (yuqori / o'rta / baza), tavsif.
- **Buyurtma**: telefon → manzil → to'lov → **do'konga izoh (ixtiyoriy)** → tekshirish → tasdiqlash. Izoh chekda va adminga boradigan xabarda ko'rinadi.
- **Savat bazada saqlanadi** (Render uxlab/qayta yuklansa ham yo'qolmaydi, 7 kundan keyin o'zi tozalanadi).
- **Admin panel**: buyurtmalar (holat), atirlar (qo'shish/tahrirlash: nom, brend, davlat, hajm, narx, notalar, tavsif, rasm, "tugadi"), kategoriyalar, statistika, sozlamalar.

## Render sozlamalari
- Turi: **Web Service**, Build: `npm install`, Start: `node bot.js`
- Environment Variables: `.env.example` dagilar. Majburiy: `BOT_TOKEN`, `MONGO_URI`, `RESTAURANT_ID`, `ADMIN_ID`.
- **Muhim:** `RESTAURANT_ID` ga yangi qiymat bering (masalan `parfum1`), eski kafe ma'lumotlari aralashmasin.
- Bepul tarifda servis 15 daqiqa jim turgach uxlaydi: [UptimeRobot](https://uptimerobot.com) bilan bot manzilini har 5 daqiqada ping qiling.

## Atir qo'shish
Botga admin akkauntdan /start → "⚙️ Admin Panel" → 🧴 Atirlar → kategoriya → ➕ Atir qo'shish.
Bot ketma-ket so'raydi (nom, brend, davlat, hajm, narx, notalar, tavsif, rasm). Ixtiyoriy savollarni "⏭ O'tkazib yuborish" bilan o'tkazish mumkin.
Tahrirlashda maydonni tozalash uchun `-` yuboring.

## Rasmlar haqida
Rasm fayli bazaga yozilmaydi: faqat Telegram `file_id` (~90 bayt) saqlanadi, shuning uchun MongoDB hajmi deyarli sarflanmaydi.
`file_id` bot tokeniga bog'liq: yangi bot yaratsangiz, rasmlarni qayta yuklash kerak bo'ladi.

## Mahalliy ishga tushirish
`.env` yarating, `USE_POLLING=1` qo'shing, so'ng `npm install && npm start`.
