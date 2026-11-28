// Excel (.xlsx) katalogni o'qiydi. Ustun nomlari moslashuvchan: Kod/Code, Nomi/Название, Narx/Цена, ...
const ExcelJS = require("exceljs");
const { genderKeyword, VARIANT_BY_GRAM } = require("./helpers");

const MAX_ROWS = 5000;

const norm = (s) =>
  String(s ?? "").toLowerCase().replace(/[’‘ʻʼ'`´]/g, "").replace(/\s+/g, " ").trim();

const ALIASES = {
  code: ["kod", "kodi", "code", "artikul", "код", "артикул"],
  name: ["nomi", "nom", "atir", "atir nomi", "name", "название", "наименование"],
  price: ["narx", "narxi", "price", "цена", "summa", "original", "flakon", "asl", "zavod"],
  brand: ["brend", "brand", "бренд"],
  country: ["davlat", "country", "страна"],
  volume: ["hajm", "hajmi", "volume", "ml", "объем", "объём"],
  category: ["kategoriya", "category", "bolim", "jins", "категория"],
  description: ["tavsif", "description", "описание"],
  top: ["yuqori", "yuqori nota", "yuqori notalar", "top", "top notes"],
  heart: ["orta", "orta nota", "orta notalar", "heart", "middle", "middle notes"],
  base: ["baza", "baza nota", "baza notalar", "base", "base notes"],
};

function cellText(v) {
  if (v == null || v instanceof Date) return "";
  if (typeof v === "object") {
    if (v.richText) return v.richText.map((r) => r.text).join("").trim();
    if (v.result !== undefined) return cellText(v.result);
    if (v.text !== undefined) return cellText(v.text);
    return "";
  }
  return String(v).trim();
}

const rowCells = (row) => (row.values || []).slice(1).map(cellText);

function detectColumns(cells) {
  const cols = { vp: {} };
  cells.forEach((raw, idx) => {
    const h = norm(raw);
    if (!h) return;

    // "2gr", "3 gr", "Sepiladigan 5 gr", "1 gramm narxi" -> gramm variantlari / 1 gramm narxi
    const g = h.match(/(\d+)\s*(?:gr|g|gram|gramm|гр|г)(?![a-zа-я])/);
    if (g) {
      const n = Number(g[1]);
      if (n === 1) cols.gramPrice ??= idx;
      else if (VARIANT_BY_GRAM[n]) cols.vp[VARIANT_BY_GRAM[n]] ??= idx;
      return;
    }
    if (/gramm?\s*narx|gr\s*narx|narx\s*\/\s*gr|за грамм/.test(h)) {
      cols.gramPrice ??= idx;
      return;
    }

    for (const [field, aliases] of Object.entries(ALIASES)) {
      if (cols[field] === undefined && aliases.some((a) => h === a || h.startsWith(a + " ") || h.startsWith(a + "("))) {
        cols[field] = idx;
        break;
      }
    }
  });
  return cols;
}

const hasPriceCol = (c) => c.price !== undefined || c.gramPrice !== undefined || Object.keys(c.vp).length > 0;

// "1 200 000", "1,200,000", "1200000.00" -> 1200000
function parsePrice(raw) {
  let s = String(raw).replace(/[\s\u00a0]/g, "").replace(/[^\d.,]/g, "");
  s = s.replace(/[.,]\d{1,2}$/, "");
  const n = Number(s.replace(/[.,]/g, ""));
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

async function parseWorkbook(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);

  const rows = [];
  const errors = [];
  const notes = [];

  wb.eachSheet((ws) => {
    let cols = null;
    let headerRow = 0;

    ws.eachRow((row, n) => {
      if (cols || n > 10) return;
      const c = detectColumns(rowCells(row));
      if (c.name !== undefined && hasPriceCol(c)) {
        cols = c;
        headerRow = n;
      }
    });

    if (!cols) {
      notes.push(`“${ws.name}” varag‘ida sarlavha topilmadi (Nomi va narx ustunlari kerak)`);
      return;
    }

    const sheetCat = genderKeyword(ws.name) ? ws.name : "";

    ws.eachRow((row, n) => {
      if (n <= headerRow) return;
      if (rows.length >= MAX_ROWS) return;

      const cells = rowCells(row);
      const get = (f) => (cols[f] === undefined ? "" : cells[cols[f]] || "");
      const name = get("name");
      const priceRaw = get("price");
      const code = get("code");

      if (!name && !priceRaw && !code) return; // bo'sh qator

      const tag = `“${ws.name}”, ${n}-qator`;
      if (!name) return errors.push(`${tag}: nom yo‘q`);

      const price = parsePrice(priceRaw) || 0;
      const gramPrice = cols.gramPrice === undefined ? 0 : parsePrice(cells[cols.gramPrice] || "") || 0;
      const vp = {};
      for (const [k, idx] of Object.entries(cols.vp)) {
        const p = parsePrice(cells[idx] || "");
        if (p) vp[k] = p;
      }
      if (!price && !gramPrice && !Object.keys(vp).length) {
        return errors.push(`${tag} (${name.slice(0, 20)}): narx topilmadi`);
      }

      const vol = parseInt(get("volume").replace(/\D/g, ""), 10) || 0;

      rows.push({
        code: code.slice(0, 20),
        name: name.slice(0, 100),
        price,
        gramPrice,
        vp,
        brand: get("brand").slice(0, 60),
        country: get("country").slice(0, 40),
        volume: vol <= 5000 ? vol : 0,
        description: get("description").slice(0, 300),
        top: get("top").slice(0, 150),
        heart: get("heart").slice(0, 150),
        base: get("base").slice(0, 150),
        catText: get("category") || sheetCat,
      });
    });
  });

  if (rows.length >= MAX_ROWS) notes.push(`Faqat dastlabki ${MAX_ROWS} ta qator o‘qildi. Qolganini alohida faylda yuboring.`);
  return { rows, errors, notes };
}

module.exports = { parseWorkbook, parsePrice };
