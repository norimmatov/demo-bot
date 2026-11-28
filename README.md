# Parfumeriya buyurtma boti (Telegram)

Node.js + Telegraf + MongoDB. Render.com'da webhook rejimida ishlaydi.

## Imkoniyatlar
- **Katalog**: kategoriyalar (👨 Erkaklar / 👩 Ayollar / ✨ Unisex — admin istalgancha qo'sha oladi) → atirlar ro'yxati (sahifalab, 8 tadan) → atir kartochkasi.
- **Qidiruv**: "🔎 Qidirish" tugmasi yoki oddiy matn yozish (`sauvage`, `dior`, `dior sauvage`) — nom va brend bo'yicha, eng mos 10 tasi chiqadi.
- **Atir kartochkasi**: rasm + brend, davlat, hajm, narx, notalar (yuqori / o'rta / baza), tavsif.
- **Buyurtma**: telefon → manzil → to'lov → **do'konga izoh (ixtiyoriy)** → tekshirish → tasdiqlash. Izoh chekda va adminga boradigan xabarda ko'rinadi.
- **Savat bazada saqlanadi** (Render uxlab/qayta yuklansa ham yo'qolmaydi, 7 kundan keyin o'zi tozalanadi).
- **Variantlar**: atir gramm bilan ham, original flakonda ham sotiladi: surtiladigan 2/3/7 gr, sepiladigan 5/10/30 gr, original flakon. Har bir variantning narxi alohida (yoki “1 gramm narxi × gramm”). Mijoz kartochkada kerakli variantni ➕ bilan savatga qo'shadi; buyurtmada qaysi variant ekani yoziladi.
- **Kod**: har bir atirga do'kon katalogidagi kod (masalan A34) beriladi; mijoz kod bilan ham qidiradi (`A34`, `a-34`, `A 34` — bir xil).
- **Excel import**: Admin panel → 📥 Excel import → kategoriya tanlang → .xlsx faylni botga yuboring. Ustunlar: Kod, Nomi, Narx (majburiy: Nomi, Narx) + ixtiyoriy Brend, Davlat, Hajm, Kategoriya, Tavsif, Yuqori, O'rta, Baza. Kod bo'yicha mavjud atir narxi yangilanadi, yangisi qo'shiladi, rasmlar o'zgarmaydi.
- **Rasmni kod bo'yicha qo'shish**: admin rasm yuborib, izohiga kodni yozadi (masalan `A34`).
- **Admin panel**: buyurtmalar (holat), atirlar (qo'shish/tahrirlash: nom, brend, davlat, hajm, narx, notalar, tavsif, rasm, "tugadi"), kategoriyalar, statistika, sozlamalar.

## Render sozlamalari
- Turi: **Web Service**, Build: `npm install`, Start: `node bot.js`
- Environment Variables: `.env.example` dagilar. Majburiy: `BOT_TOKEN`, `MONGO_URI`, `RESTAURANT_ID`, `ADMIN_ID`.
- **Muhim:** `SHOP_ID` (eski nomi `RESTAURANT_ID`) ga yangi qiymat bering, masalan `parfum1`. Eski o'zgaruvchilar `CAFE_NAME`, `CAFE_INFO` endi ishlatilmaydi: `SHOP_NAME` va `SHOP_INFO` ni kiriting.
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

## Muammo bo'lsa
- Botga `/version` yozing: "parfum boti v3.1.0" chiqsa, yangi kod ishlayapti. Chiqmasa, Render'ga eski fayllar yuklangan: hamma fayllarni almashtirib, qayta deploy qiling.
- Menyu tugmalari eskicha ko'rinsa, `/start` bosing (Telegram eski tugmalarni eslab qoladi).
- Admin Panel tugmasi ko'rinmasa, `ADMIN_ID` ga o'z Telegram ID raqamingizni yozing (ID ni botdagi `/id` buyrug'i ko'rsatadi).
- Excel import: Admin Panel → 📥 Excel import yoki `/import`.
