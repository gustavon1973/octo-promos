'use strict';

// A cada 4 execuções com Shopee ligado: 3 do Mercado Livre, 1 da Shopee.
const ML_BEFORE_SHOPEE = 3;

function platformAfterMl(mlSinceShopee, every) {
  const n = Number.isFinite(every) && every > 0 ? every : ML_BEFORE_SHOPEE;
  const count = (Number.isFinite(mlSinceShopee) ? mlSinceShopee : 0) + 1;
  return { count, platform: count >= n ? 'shopee' : 'ml' };
}

function platformAfterShopee() {
  return { count: 0, platform: 'ml' };
}

module.exports = { ML_BEFORE_SHOPEE, platformAfterMl, platformAfterShopee };
