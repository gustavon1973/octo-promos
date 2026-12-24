'use strict';

const SHOPPEE_MIN_COMMISSION = 15;

const HOUR = 60 * 60 * 1000;
const WINDOWS = {
  enviado: 7 * 24 * HOUR,
  enviando: 7 * 24 * HOUR,
  incerto: 24 * HOUR,
};

function parseNumberBR(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return NaN;
  const cleaned = raw.replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.');
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : parseFloat(raw.replace(',', '.'));
}

function parseCsvRows(text) {
  const src = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === ',') { row.push(field); field = ''; continue; }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
      continue;
    }
    field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function parseShopeeCsv(text) {
  const rows = parseCsvRows(text).filter(r => r.some(c => String(c).trim() !== ''));
  if (!rows.length) return [];
  const header = rows[0].map(h => String(h).replace(/^\uFEFF/, '').trim());
  const col = name => header.indexOf(name);
  const idx = {
    id: col('ID do Item'), title: col('Nome do Item'), price: col('Preço'),
    sales: col('Vendas'), store: col('Nome da Loja'), commission: col('Taxa de Comissão'),
    productUrl: col('Link do produto'), affiliateUrl: col('Link de Oferta'), imagem: col('imagem'),
  };
  const get = (r, i) => (i >= 0 ? String(r[i] == null ? '' : r[i]).trim() : '');
  return rows.slice(1).map(r => ({
    id: get(r, idx.id),
    title: get(r, idx.title),
    priceNum: parseNumberBR(get(r, idx.price)),
    sales: get(r, idx.sales),
    store: get(r, idx.store),
    commissionNum: parseNumberBR(get(r, idx.commission)),
    productUrl: get(r, idx.productUrl),
    affiliateUrl: get(r, idx.affiliateUrl),
    imagem: get(r, idx.imagem),
  })).filter(p => p.id && p.title && Number.isFinite(p.priceNum) && p.productUrl && p.affiliateUrl);
}

function shopeeHistoryKey(product) {
  return String((product && product.id) || '');
}

function isHistoryBlocked(entry, now) {
  const key = String((entry && (entry.id || entry.key)) || '');
  if (!key) return false;
  const status = String(entry.status || '').toLowerCase();
  // Descarto por falta de imagem e falha de download sao temporarios:
  // nao podem impedir que o produto seja tentado na proxima execucao.
  if (status.startsWith('descartado')) return false;
  const at = Date.parse(entry.at);
  if (!Number.isFinite(at)) return false;
  const age = now - at;
  if (age < 0) return true;
  const limit = WINDOWS[status] || 2 * HOUR;
  return age < limit;
}

function pickShopeeProduct(products, history, opts) {
  const o = opts || {};
  const min = Number.isFinite(o.minCommission) ? o.minCommission : SHOPPEE_MIN_COMMISSION;
  const now = Number.isFinite(o.now) ? o.now : Date.now();
  const random = typeof o.random === 'function' ? o.random : Math.random;
  const used = new Set((history || []).filter(e => isHistoryBlocked(e, now)).map(e => String(e.id || e.key)));
  const candidates = (products || []).filter(p => Number.isFinite(p.commissionNum) && p.commissionNum >= min && !used.has(shopeeHistoryKey(p)));
  if (!candidates.length) return null;
  let r = random();
  if (!Number.isFinite(r)) r = 0;
  r = Math.min(Math.max(r, 0), 0.9999999999);
  return candidates[Math.floor(r * candidates.length)] || null;
}

function normalizeShopeeImageUrl(url) {
  let out = String(url || '').trim();
  const q = out.indexOf('?');
  if (q >= 0) out = out.slice(0, q);
  out = out.replace(/@resize[^/?#]*/i, '');
  out = out.replace(/[?#].*$/, '');
  // _tn e a miniatura da Shopee; a URL sem sufixo serve a mesma foto em tamanho maior.
  return out.replace(/_tn$/i, '');
}

function isSafeShopeeImageUrl(url) {
  const u = normalizeShopeeImageUrl(url);
  if (!/^https:\/\//i.test(u)) return false;
  let host, pathname;
  try { const parsed = new URL(u); host = parsed.hostname.toLowerCase(); pathname = parsed.pathname.toLowerCase(); } catch (_) { return false; }
  // Nunca avatar/foto pessoal: verifica palavras proibidas no caminho do arquivo, nao no dominio.
  if (/\b(avatar|profile|pfp|perfil|user|logo|icon|badge|banner|sticker)\b/i.test(pathname)) return false;
  const cdnShopee = /(^|\.)susercontent\.com$/.test(host) || /(^|\.)shopee\.com\.br$/.test(host);
  const arquivoImagem = /\.(jpe?g|png|webp)$/i.test(u);
  return cdnShopee || arquivoImagem;
}

function collectCacheUrls(value, out) {
  if (typeof value === 'string') { out.push(value); return; }
  if (Array.isArray(value)) { value.forEach(v => collectCacheUrls(v, out)); return; }
  if (value && typeof value === 'object') {
    if (typeof value.url === 'string') out.push(value.url);
    if (value.urls !== undefined) collectCacheUrls(value.urls, out);
  }
}

function parseShopeeImageCache(text) {
  let raw;
  try { raw = JSON.parse(String(text || '{}')); } catch (_) { return {}; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const cache = {};
  for (const [key, value] of Object.entries(raw)) {
    const id = String(key).trim();
    if (!id) continue;
    const candidates = [];
    collectCacheUrls(value, candidates);
    const urls = [];
    for (const candidate of candidates) {
      const u = normalizeShopeeImageUrl(candidate);
      if (isSafeShopeeImageUrl(u) && !urls.includes(u)) urls.push(u);
    }
    if (urls.length) cache[id] = urls;
  }
  return cache;
}

function makeShopeeOffer(product) {
  const p = product || {};
  const sales = String(p.sales || '').trim();
  const store = String(p.store || '').trim();
  const prova = [sales ? `🔥 ${sales} vendidos` : '', store ? `Loja: ${store}` : ''].filter(Boolean).join(' • ');
  return {
    id: p.id,
    title: prova ? `${p.title || ''}\n${prova}` : String(p.title || ''),
    priceNowNum: Number.isFinite(p.priceNum) ? p.priceNum : 0,
    priceOldNum: 0,
    pix: false,
    isLightning: false,
    sales: p.sales,
    store: p.store,
    commissionNum: p.commissionNum,
  };
}

module.exports = {
  SHOPPEE_MIN_COMMISSION,
  parseShopeeCsv,
  pickShopeeProduct,
  isHistoryBlocked,
  normalizeShopeeImageUrl,
  isSafeShopeeImageUrl,
  parseShopeeImageCache,
  makeShopeeOffer,
  shopeeHistoryKey,
};
