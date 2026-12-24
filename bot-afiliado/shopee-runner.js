'use strict';

const fs = require('node:fs');
const {
  SHOPPEE_MIN_COMMISSION,
  parseShopeeCsv,
  pickShopeeProduct,
  normalizeShopeeImageUrl,
  isSafeShopeeImageUrl,
  parseShopeeImageCache,
  makeShopeeOffer,
  shopeeHistoryKey,
} = require('./shopee.js');

const DAY = 24 * 60 * 60 * 1000;

function createShopeeRunner(deps) {
  const d = deps || {};
  const nowMs = () => (typeof d.now === 'function' ? d.now() : Date.now());
  const log = m => { try { if (typeof d.log === 'function') d.log('[SHOPEE] ' + m); else console.log('[SHOPEE] ' + m); } catch (_) {} };

  function loadHistory() {
    try {
      if (fs.existsSync(d.historyPath)) {
        const v = JSON.parse(fs.readFileSync(d.historyPath, 'utf8') || '[]');
        return Array.isArray(v) ? v : [];
      }
    } catch (e) { log('historico invalido, recriando: ' + e.message); }
    return [];
  }

  function saveHistory(entries) {
    const data = JSON.stringify(entries, null, 2);
    try {
      const tmp = d.historyPath + '.tmp';
      fs.writeFileSync(tmp, data);
      fs.renameSync(tmp, d.historyPath);
    } catch (e) {
      try { fs.writeFileSync(d.historyPath, data); }
      catch (e2) { log('ERRO ao gravar historico: ' + e2.message); }
    }
  }

  function loadImageCache() {
    if (!d.imageCachePath) return {};
    try {
      if (fs.existsSync(d.imageCachePath)) {
        return parseShopeeImageCache(fs.readFileSync(d.imageCachePath, 'utf8'));
      }
    } catch (e) { log('cache de imagens invalido, recriando: ' + e.message); }
    return {};
  }

  function saveImageCache(cache) {
    if (!d.imageCachePath) return;
    try {
      const data = JSON.stringify(cache, null, 2);
      const tmp = d.imageCachePath + '.tmp';
      fs.writeFileSync(tmp, data);
      fs.renameSync(tmp, d.imageCachePath);
    } catch (e) {
      try { fs.writeFileSync(d.imageCachePath, JSON.stringify(cache, null, 2)); }
      catch (e2) { log('ERRO ao gravar cache de imagens: ' + e2.message); }
    }
  }

  function mark(product, status, extra) {
    const key = shopeeHistoryKey(product);
    const entries = loadHistory();
    let entry = entries.find(e => String(e.id || e.key) === key);
    const at = new Date(nowMs()).toISOString();
    if (entry) {
      entry.status = status;
      entry.at = at;
      if (product.title) entry.title = product.title;
    } else {
      entry = {
        id: key,
        title: product.title || '',
        at,
        status,
        platform: 'shopee',
        commissionNum: product.commissionNum,
      };
      entries.push(entry);
    }
    if (extra && typeof extra === 'object') Object.assign(entry, extra);
    saveHistory(entries);
    log('historico [' + status + '] ' + key);
    return entry;
  }

  async function captureImageUrls(product) {
    // 0) Imagem vinda direta do CSV (coluna 'imagem') - nao precisa abrir a Shopee
    const csvImagem = product && product.imagem ? normalizeShopeeImageUrl(product.imagem) : '';
    if (csvImagem && isSafeShopeeImageUrl(csvImagem)) {
      log('Imagem da coluna CSV usada para ' + product.id + ' (nao abre a Shopee)');
      return [csvImagem];
    }
    // 1) Tenta o cache local primeiro
    const cache = loadImageCache();
    const cachedUrls = cache[product.id] || [];
    if (cachedUrls.length) {
      log('Cache de imagem encontrado para ' + product.id + ' (' + cachedUrls.length + ' URL)');
      return cachedUrls;
    }
    // 2) Tenta abrir a Shopee para capturar a imagem
    for (let attempt = 1; attempt <= 2; attempt++) {
      let p = null;
      try {
        p = await d.getPage();
        await p.goto(product.productUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
        try { await p.waitForTimeout(6000); } catch (_) {}
        const raw = await p.evaluate(() => {
          const bad = /(avatar|profile|pfp|user|logo|icon|badge|banner|sticker)/i;
          const imgs = [...document.querySelectorAll('img')].map(img => {
            const src = img.currentSrc || img.src || img.getAttribute('data-src') || '';
            const r = img.getBoundingClientRect();
            const w = img.naturalWidth || img.width || Math.round(r.width) || 0;
            const h = img.naturalHeight || img.height || Math.round(r.height) || 0;
            const alt = String(img.alt || img.getAttribute('alt') || '').toLowerCase();
            return { src, w, h, top: r.top, alt };
          }).filter(x => /susercontent\.com\/file/.test(x.src));
          // Somente imagens grandes de produto. Nunca avatar/foto pessoal (geralmente pequena/topo).
          const product = imgs
            .filter(x => !bad.test(x.src) && !bad.test(x.alt))
            .filter(x => x.w >= 250 && x.h >= 250)
            .filter(x => x.top > 80) // evita avatar no header
            .sort((a, b) => (b.w * b.h) - (a.w * a.h));
          return product.map(x => x.src).slice(0, 8);
        });
        const clean = (raw || []).map(normalizeShopeeImageUrl)
          .filter(isSafeShopeeImageUrl);
        // remove duplicatas preservando ordem
        const uniq = [...new Set(clean)];
        if (uniq.length) {
          log('Imagem OK (' + attempt + '/' + 2 + '): ' + uniq[0].slice(0, 100));
          // Salva no cache para a próxima execução
          const cache = loadImageCache();
          cache[product.id] = uniq;
          saveImageCache(cache);
          log('Imagem salva no cache para ' + product.id);
          return uniq;
        }
        log('nenhuma imagem de PRODUTO (grande) encontrada na tentativa ' + attempt + '/2');
        log('sem imagem na tentativa ' + attempt + '/2' + (attempt === 1 ? ' (pode ser anti-bot) - abrindo nova aba' : ''));
      } catch (e) {
        log('captura falhou (' + attempt + '/2): ' + String(e.message || e).slice(0, 140));
      } finally {
        try { if (p) await p.close(); } catch (_) {}
      }
    }
    return [];
  }

  async function downloadImage(urls) {
    for (const raw of urls.slice(0, 4)) {
      const candidates = [];
      if (/_tn$/i.test(raw)) candidates.push(raw.replace(/_tn$/i, '')); // tenta a versao full primeiro
      candidates.push(raw);
      for (const url of candidates) {
        try {
          const img = await d.baixarImagem(url);
          if (img && img.base64 && img.mimetype) return { img, url };
        } catch (e) { log('download falhou: ' + String(e.message || e).slice(0, 120)); }
      }
    }
    return null;
  }

  function isDuplicate(product) {
    const key = shopeeHistoryKey(product);
    const t = nowMs();
    return loadHistory().some(h => {
      if (String(h.id || h.key) !== key) return false;
      const age = t - Date.parse(h.at);
      if (!Number.isFinite(age) || age < 0) return true;
      const st = String(h.status || '');
      if (/^enviado|^enviando/.test(st)) return age < 7 * DAY;
      if (/^incerto/.test(st)) return age < DAY;
      return false;
    });
  }

  return {
    async run() {
      log('Plataforma: SHOPEE');
      let csvText;
      try { csvText = fs.readFileSync(d.csvPath, 'utf8'); }
      catch (e) { return { ok: false, platform: 'shopee', msg: 'CSV Shopee nao encontrado: ' + e.message }; }

      const products = parseShopeeCsv(csvText);
      if (!products.length) return { ok: false, platform: 'shopee', msg: 'CSV Shopee vazio/invalido' };

      // Prioriza produtos que ja tem imagem (coluna 'imagem' do CSV ou cache local).
      // Assim o robo nao abre a Shopee (anti-bot) a toa com produtos sem foto.
      const cache = loadImageCache();
      const comImagem = products.filter(p =>
        (p.imagem && isSafeShopeeImageUrl(normalizeShopeeImageUrl(p.imagem))) ||
        (cache[p.id] && cache[p.id].length)
      );
      const pool = comImagem.length ? comImagem : products;
      if (comImagem.length) log('Produtos com imagem disponivel: ' + comImagem.length + '/' + products.length);

      const tentados = new Set();
      for (let attempt = 0; attempt < 3; attempt++) {
        const restantes = pool.filter(p => !tentados.has(shopeeHistoryKey(p)));
        const product = pickShopeeProduct(restantes, loadHistory(), {
          minCommission: SHOPPEE_MIN_COMMISSION,
          now: nowMs(),
          random: d.random,
        });
        if (!product) {
          if (tentados.size) {
            log('Nenhum outro produto elegante para tentar nesta execucao');
            return { ok: false, platform: 'shopee', msg: 'Nenhum produto Shopee com imagem válida nesta execução' };
          }
          log('Sem produtos elegantes (comissao >= 15% e nao enviados nos ultimos 7 dias)');
          return { ok: false, platform: 'shopee', msg: 'Sem produtos Shopee elegíveis no CSV' };
        }
        tentados.add(shopeeHistoryKey(product));
        log('Candidato ' + (attempt + 1) + '/3: ' + product.id + ' - ' + product.title.slice(0, 60));
        mark(product, 'processando', { price: product.priceNum });

        const urls = await captureImageUrls(product);
        if (!urls.length) {
          mark(product, 'descartado: sem imagem');
          log('Produto sem imagem utilizavel - nao enviado, tentando outro');
          continue;
        }
        const got = await downloadImage(urls);
        if (!got) {
          mark(product, 'descartado: imagem nao baixou');
          log('Imagem nao baixou - nao enviado, tentando outro');
          continue;
        }

        const cardText = d.buildCardLocal(makeShopeeOffer(product), product.affiliateUrl);
        if (isDuplicate(product)) {
          log('DUPLICATA BLOQUEADA: ' + product.id + ' ja foi enviado/enviando recentemente');
          return { ok: false, platform: 'shopee', msg: 'Produto Shopee ja enviado recentemente (anti-duplicata)' };
        }
        mark(product, 'enviando', { price: product.priceNum, imagem: got.url });

        let result;
        try {
          result = await d.send({
            chatId: d.groupId,
            text: cardText,
            imageBase64: got.img.base64,
            imageMime: got.img.mimetype,
          });
        } catch (e) {
          mark(product, 'incerto: ' + String(e.message || e).slice(0, 80) + ' (nao reenviado)');
          log('Envio sem resposta - NAO reenviei para nao duplicar');
          return { ok: false, platform: 'shopee', msg: 'Envio sem resposta do gateway' };
        }
        const body = typeof result?.body === 'string' ? result.body : JSON.stringify(result?.body || {});
        log('Envio gateway: ' + (result?.status ?? '?') + ' ' + body.slice(0, 200));
        const sentOk = !!(result && (result.ok === true || result.status === 200 || /"ok"\s*:\s*true/.test(body)));
        if (!sentOk) {
          mark(product, 'falha no envio (nao reenviado): ' + body.slice(0, 70));
          log('Gateway falhou: ' + body.slice(0, 160));
          return { ok: false, platform: 'shopee', msg: 'Gateway falhou: ' + body.slice(0, 160) };
        }
        const foto = /"hasMedia"\s*:\s*true/.test(body) ? 'sim' : 'NAO CONFIRMADA';
        mark(product, 'enviado', { price: product.priceNum, commissionNum: product.commissionNum, imagem: got.url });
        const title = product.title;
        log('ENVIADO SHOPEE: ' + title + ' | R$ ' + product.priceNum.toFixed(2) + ' | foto: ' + foto);
        return { ok: true, platform: 'shopee', title, msg: 'Enviado SHOPEE pelo dashboard! Veja o grupo.' };
      }
      log('Nenhum produto com imagem apos 3 tentativas - nada enviado');
      return { ok: false, platform: 'shopee', msg: 'Nenhum produto Shopee com imagem válida nesta execução' };
    },
  };
}

module.exports = { createShopeeRunner };
