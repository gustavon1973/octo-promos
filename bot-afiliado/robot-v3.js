// robot-v9.js - Dashboard + Ofertas ML (primeira oferta) + Card Local
// Config editavel via web: http://127.0.0.1:3001/dashboard
// Fluxo: Abre ML Ofertas -> pega 1a oferta -> Compartilhar -> meli.la -> card local -> gateway envia
try{ require('dotenv').config(); }catch(e){ console.log('dotenv nao instalado - ok, usando variaveis padrao (nao precisa instalar)'); }
const express = require('express');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const shopeeLib = require('./shopee.js');
const { createShopeeRunner } = require('./shopee-runner.js');
const { platformAfterMl, platformAfterShopee, ML_BEFORE_SHOPEE } = require('./interleave.js');
const app = express();
app.use((req,res,next)=>{ res.header('Access-Control-Allow-Origin','*'); res.header('Access-Control-Allow-Headers','Content-Type, X-Api-Key, Authorization'); res.header('Access-Control-Allow-Methods','GET,POST,PUT,DELETE,OPTIONS'); if(req.method==='OPTIONS') return res.sendStatus(200); next(); });
app.use(express.json());
app.use(express.urlencoded({extended:true}));

const CONFIG_FILE = path.join(__dirname, 'config.json');
let config = { mode:'ofertas', limit:1, minDiscount:0, groupId:'120363431982570926@g.us', autoSend:false };
// --- Historico persistente: nao repetir promocao ao reiniciar ---
const HISTORY_FILE = path.join(__dirname, 'sent-history.json');
let SENT_HISTORY = [];
try{ if(fs.existsSync(HISTORY_FILE)){ SENT_HISTORY = JSON.parse(fs.readFileSync(HISTORY_FILE,'utf8')||'[]'); } }catch(e){ SENT_HISTORY=[]; }
function productKey(link){ const m=String(link||'').match(/MLB-?(\d+)/i); return m?'MLB'+m[1]:String(link||''); }
function titleKey(t){ return String(t||'').toLowerCase().replace(/[^a-z0-9à-ú]+/g,' ').trim().slice(0,60); }
function isAlreadySent(link, title){ const k=productKey(link), t=titleKey(title); return SENT_HISTORY.some(h=>(Date.now()-new Date(h.at).getTime()) < 7*24*60*60*1000 && (productKey(h.id)===k || (t.length>=20 && titleKey(h.title)===t))); }
function saveHistory(){
  const data = JSON.stringify(SENT_HISTORY,null,2);
  try{ const tmp=HISTORY_FILE+'.tmp'; fs.writeFileSync(tmp, data); fs.renameSync(tmp, HISTORY_FILE); return true; }
  catch(e){ try{ fs.writeFileSync(HISTORY_FILE, data); return true; }catch(e2){ console.log('ERRO ao gravar o historico: '+e2.message); try{ log('ERRO ao gravar o historico: '+e2.message); }catch(_){} return false; } }
}
function markAsSent(id, title, status, extra){
  SENT_HISTORY = SENT_HISTORY.filter(h=>(Date.now()-new Date(h.at).getTime()) < 30*24*60*60*1000);
  const entry = {id, title: title||'', at: new Date().toISOString(), status: status||'enviado', ...(extra||{})};
  SENT_HISTORY.push(entry); saveHistory();
  console.log('Historico: ['+entry.status+'] '+id+' total='+SENT_HISTORY.length);
  return entry;
}
async function baixarImagem(url){
  if(!url) return null;
  const candidates = [...new Set([String(url).replace(/\.webp(?=$|\?)/i,'.jpg'), String(url)])];
  for(const u of candidates){
    try{
      const r = await fetch(u, { headers:{'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36','Referer':'https://www.mercadolivre.com.br/','Accept':'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'}, signal: AbortSignal.timeout(20000) });
      if(!r.ok) continue;
      const mt = (r.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
      if(!/^image\/(jpeg|jpg|png|webp)$/.test(mt)) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if(buf.length < 4000 || buf.length > 8*1024*1024) continue;
      const mime = (mt==='image/jpg') ? 'image/jpeg' : mt;
      return { mimetype: mime, base64: buf.toString('base64'), size: buf.length };
    }catch(e){ console.log('Imagem falhou '+u+': '+e.message); }
  }
  return null;
}
console.log('Historico carregado: '+SENT_HISTORY.length+' promocao(oes) no historico (7 dias)');

try{ if(fs.existsSync(CONFIG_FILE)) config = {...config, ...JSON.parse(fs.readFileSync(CONFIG_FILE,'utf8'))}; }catch(e){}
function saveConfig(){ fs.writeFileSync(CONFIG_FILE, JSON.stringify(config,null,2)); }

const GW_KEY = process.env.API_KEY || 'octo123456';
const CHROME_EXE = process.env.CHROME_PATH || ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'].find(f=>fs.existsSync(f)) || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const USER_DATA = (process.env.LOCALAPPDATA ? process.env.LOCALAPPDATA + '\\Google\\Chrome\\User Data' : 'C:\\Users\\gn717y\\AppData\\Local\\Google\\Chrome\\User Data');
const DEDICATED_USER_DATA = (process.env.LOCALAPPDATA || 'C:\\Users\\Public') + '\\OctoPromocoes\\chrome-data';
function pickUserData(){
  if(process.env.USER_DATA_DIR) return process.env.USER_DATA_DIR;
  return DEDICATED_USER_DATA;
}
let browser=null, page=null;
const readline = require('readline');
let CHROME_PROFILE_SELECTED = null;
let CHROME_PROFILE_LIST = [];
function listChromeProfiles(){
  try{
    const userData = process.env.LOCALAPPDATA ? require('path').join(process.env.LOCALAPPDATA,'Google','Chrome','User Data') : 'C:\\Users\\gn717y\\AppData\\Local\\Google\\Chrome\\User Data';
    const fs2 = require('fs');
    if(!fs2.existsSync(userData)) return [];
    const out = [];
    const entries = fs2.readdirSync(userData, {withFileTypes:true});
    for(const e of entries){
      if(!e.isDirectory()) continue;
      if(e.name==='Default' || /^Profile \d+$/.test(e.name)){
        let name = e.name;
        try{
          const pref = JSON.parse(fs2.readFileSync(require('path').join(userData, e.name, 'Preferences'), 'utf8'));
          if(pref?.profile?.name) name = pref.profile.name + ' (' + e.name + ')';
        }catch(_){}
        out.push({ dir: e.name, label: name });
      }
    }
    return out;
  }catch(e){ console.log('listChromeProfiles erro: ' + e.message); return []; }
}
function askProfileSelection(profiles){
  return new Promise((resolve)=>{
    console.log('\n=== SELECIONE O PERFIL DO CHROME ===');
    profiles.forEach((p,i)=> console.log('  ' + (i+1) + ' - ' + p.label));
    console.log('Digite o numero (1-' + profiles.length + ') e Enter:');
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question('Perfil do Chrome: ', (ans)=>{
      rl.close();
      const n = parseInt((ans||'').trim(),10);
      if(n>=1 && n<=profiles.length){ resolve(profiles[n-1].dir); }
      else { console.log('Opcao invalida, usando o primeiro perfil: ' + profiles[0].label); resolve(profiles[0].dir); }
    });
  });
}
async function ensureChromeProfile(){
  if(CHROME_PROFILE_SELECTED) return CHROME_PROFILE_SELECTED;
  if(process.env.CHROME_PROFILE){ CHROME_PROFILE_SELECTED = process.env.CHROME_PROFILE; return CHROME_PROFILE_SELECTED; }
  const profiles = listChromeProfiles();
  CHROME_PROFILE_LIST = profiles;
  console.log('Perfis do Chrome: ' + profiles.length + ' -> ' + profiles.map(p=>p.label).join(' | '));
  if(profiles.length===0){ CHROME_PROFILE_SELECTED='Default'; return CHROME_PROFILE_SELECTED; }
  if(profiles.length===1){ CHROME_PROFILE_SELECTED=profiles[0].dir; console.log('So 1 perfil, abrindo: ' + profiles[0].label); return CHROME_PROFILE_SELECTED; }
  console.log('Varios perfis - selecione no DASHBOARD em http://127.0.0.1:3001/painel (botoes 1,2,3...) - aguardando 120s');
  for(let i=0;i<24;i++){ await new Promise(res=>setTimeout(res,5000)); if(CHROME_PROFILE_SELECTED){ console.log('Perfil selecionado no painel: ' + CHROME_PROFILE_SELECTED); return CHROME_PROFILE_SELECTED; } }
  CHROME_PROFILE_SELECTED = await askProfileSelection(profiles);
  return CHROME_PROFILE_SELECTED;
}

let STATE={ ofertasMode:'todas', lastRun:null, nextRun:null, lastOffer:null, logs:[], intervalMin:30, startHour:6, endHour:20, searchTerm:'', minDiscount:25, rotate:true, rotIdx:0, minRating:4.7, minSales:1000, freeShipping:true, fullOnly:true, minCommission:12, maxPrice:500, onlyLightning:false, tomorrow:false, query:'', groupId:'120363431982570926@g.us', shopeeEnabled:false, shopeeMinCommission:15, platform:'ml', mlSinceShopee:0 };
let LIGHTNING = { day:'', slots:[], sent:[] };
function getLightningSlots(){
  const _d=new Date(); const today=_d.getFullYear()+'-'+String(_d.getMonth()+1).padStart(2,'0')+'-'+String(_d.getDate()).padStart(2,'0');
  if(LIGHTNING.day !== today){
    const hours = new Set();
    const pool=[]; if(STATE.startHour===STATE.endHour){ for(let h=8;h<=21;h++) pool.push(h); } else { for(let h=STATE.startHour; h!==STATE.endHour; h=(h+1)%24) pool.push(h); }
    while(hours.size < Math.min(3,pool.length)){ hours.add(pool[Math.floor(Math.random()*pool.length)]); }
    LIGHTNING.day = today;
    LIGHTNING.slots = [...hours].sort((a,b)=>a-b).map(h=>{ const min = Math.floor(Math.random()*60); return { hour:h, min, label: String(h).padStart(2,'0')+':'+String(min).padStart(2,'0') }; });
    LIGHTNING.sent = [];
    console.log('Relampago hoje ('+today+'): 3 horarios sorteados: ' + LIGHTNING.slots.map(s=>s.label).join(', '));
  }
  return LIGHTNING.slots;
}
function shouldDoLightning(){
  const slots = getLightningSlots();
  const now = new Date();
  const curMin = now.getHours()*60 + now.getMinutes();
  for(const s of slots){
    const slotMin = s.hour*60 + s.min;
    if(curMin >= slotMin && curMin < slotMin + Math.max(30, STATE.intervalMin||30) && !LIGHTNING.sent.includes(s.label)){
      STATE.lightningLabel = s.label;
      console.log('RELAMPAGO! Horario sorteado atingido: ' + s.label + ' - enviados hoje: ' + LIGHTNING.sent.length + '/3');
      return true;
    }
  }
  return false;
}

const LOG_FILE = path.join(__dirname, 'robot.log');
function log(msg){ const line='['+new Date().toLocaleString('pt-BR')+'] '+msg; console.log(line); STATE.logs.push(line); if(STATE.logs.length>200) STATE.logs.shift();
  try{ if(fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 1000000) fs.renameSync(LOG_FILE, LOG_FILE+'.old'); fs.appendFileSync(LOG_FILE, line+'\n'); }catch(e){} }
function inWindow(d){ const s=STATE.startHour, e=STATE.endHour, h=d.getHours(); if(s===e) return true; return s<e ? (h>=s && h<e) : (h>=s || h<e); }
function nextWindowStart(from){ const d=new Date(from); d.setHours(STATE.startHour,0,0,0); if(d<=from) d.setDate(d.getDate()+1); return d; }
function parseCommission(text){
  const t = String(text||'');
  for(const re of [/GANHOS\s*(\d{1,2}(?:[.,]\d+)?)\s*%/i, /(\d{1,2}(?:[.,]\d+)?)\s*%\s*(?:de\s+)?comiss/i, /comiss[ãa]o[^%\d]{0,40}(\d{1,2}(?:[.,]\d+)?)\s*%/i]){ const m=t.match(re); if(m) return parseFloat(m[1].replace(',','.')); }
  return null;
}
function lowCommission(c){ return STATE.minCommission>0 && c!==null && c < STATE.minCommission; }
function shopeePendingCount(){
  try{
    const csvPath = path.join(__dirname,'shopee-products.csv');
    const historyPath = path.join(__dirname,'shopee-sent-history.json');
    if(!fs.existsSync(csvPath)) return 0;
    const products = shopeeLib.parseShopeeCsv(fs.readFileSync(csvPath,'utf8'));
    let history=[]; try{ if(fs.existsSync(historyPath)) history=JSON.parse(fs.readFileSync(historyPath,'utf8')||'[]'); }catch(_){ }
    const now = Date.now();
    const minComm = Number.isFinite(STATE.shopeeMinCommission) ? STATE.shopeeMinCommission : (shopeeLib.SHOPEE_MIN_COMMISSION||15);
    return products.filter(p => Number.isFinite(p.commissionNum) && p.commissionNum >= minComm && !history.some(h=>String(h.id||h.key)===String(p.id)&&shopeeLib.isHistoryBlocked(h, now))).length;
  }catch(_){ return 0; }
}
function applyHours(b){
  if(!b) return;
  if(b.onlyLightning!==undefined) STATE.onlyLightning=!!b.onlyLightning;
  if(b.tomorrow!==undefined) STATE.tomorrow=!!b.tomorrow;
  if(b.maxPrice!==undefined){ const m=parseFloat(b.maxPrice); if(!isNaN(m)) STATE.maxPrice=Math.max(0,m); }
  if(b.freeShipping!==undefined) STATE.freeShipping=!!b.freeShipping;
  if(b.fullOnly!==undefined) STATE.fullOnly=!!b.fullOnly;
  if(b.minCommission!==undefined){ const c=parseFloat(b.minCommission); if(!isNaN(c)) STATE.minCommission=Math.max(0,c); }
  if(b.shopeeMinCommission!==undefined){ const sc=parseFloat(b.shopeeMinCommission); if(!isNaN(sc)) STATE.shopeeMinCommission=Math.min(100,Math.max(0,sc)); }
  if(b.minRating!==undefined){ const r=parseFloat(b.minRating); if(!isNaN(r)) STATE.minRating=Math.min(5,Math.max(0,r)); }
  if(b.minSales!==undefined){ const v=parseInt(b.minSales,10); if(!isNaN(v)) STATE.minSales=Math.max(0,v); }
  if(b.rotate!==undefined) STATE.rotate=!!b.rotate;
  if(b.searchTerm!==undefined) STATE.searchTerm=String(b.searchTerm||'').trim();
  if(b.minDiscount!==undefined){ const d=parseInt(b.minDiscount,10); if(!isNaN(d)) STATE.minDiscount=Math.min(95,Math.max(0,d)); }
  if(b.shopeeEnabled!==undefined){ const was=!!STATE.shopeeEnabled; STATE.shopeeEnabled=!!b.shopeeEnabled; if(STATE.shopeeEnabled){ STATE.onlyLightning=false; if(!was){ STATE.platform='ml'; STATE.mlSinceShopee=0; } } else { STATE.platform='ml'; } }
  const c=v=>Math.min(23,Math.max(0,parseInt(v,10)));
  if(b.startHour!==undefined && !isNaN(c(b.startHour))) STATE.startHour=c(b.startHour);
  if(b.endHour!==undefined && !isNaN(c(b.endHour))) STATE.endHour=c(b.endHour);
}
function scheduleNext(){
  let t = new Date(Date.now()+STATE.intervalMin*60000);
  if(!inWindow(t)) t = nextWindowStart(new Date());
  STATE.nextRun = t.toISOString();
}
async function closeBrowser(){
  try{ if(browser) await Promise.race([ browser.close(), new Promise((_,rej)=>setTimeout(()=>rej(new Error('close travou')),10000)) ]); }
  catch(e){ if(process.platform==='win32'){ try{ require('child_process').execSync('taskkill /F /IM chrome.exe',{stdio:'ignore'}); }catch(_){} } }
  browser=null; page=null;
}
async function safeEvaluate(p, fn, label){
  for(let i=0;i<3;i++){
    try{ try{ await p.waitForLoadState('domcontentloaded', {timeout:8000}); }catch(_){} return await p.evaluate(fn); }
    catch(e){ console.log('safeEvaluate retry ' + (i+1) + '/3 ' + (label||'') + ': ' + e.message.slice(0,120)); if(i===2) throw e; await p.waitForTimeout(2500); }
  }
}
async function prepareProfileCopy(profileDir){
  if(process.platform!=='win32') return;
  const src=USER_DATA, dst=DEDICATED_USER_DATA, dstProfile=dst+'\\'+profileDir, marker=dstProfile+'\\.octo-copiado';
  if(fs.existsSync(marker)) return;
  if(!fs.existsSync(src+'\\'+profileDir)){ log('Perfil '+profileDir+' nao existe em '+src+' - abrindo perfil novo (faca login no ML)'); return; }
  const cp=require('child_process');
  const run=(c)=>{ try{ cp.execSync(c,{stdio:'ignore'}); return 0; }catch(e){ return e.status===undefined?99:e.status; } };
  const copiar=()=>{ fs.mkdirSync(dst,{recursive:true}); try{ fs.copyFileSync(src+'\\Local State', dst+'\\Local State'); }catch(e){ log('Local State nao copiado: '+e.message.slice(0,80)); }
    return run('robocopy "'+src+'\\'+profileDir+'" "'+dstProfile+'" /E /R:1 /W:1 /XD "Cache" "Code Cache" "GPUCache" "Service Worker" "GrShaderCache" "DawnCache" /NFL /NDL /NJH /NJS /NP'); };
  log('Copiando o perfil '+profileDir+' (com seu login do ML) para a pasta do robo - so na 1a vez, pode levar um pouco...');
  let code=copiar();
  if(code>=8){ log('Copia falhou (Chrome aberto trava os arquivos). Fechando o Chrome e tentando de novo...'); run('taskkill /F /IM chrome.exe'); await new Promise(r=>setTimeout(r,3000)); code=copiar(); }
  if(code>=8){ log('ERRO ao copiar o perfil (codigo '+code+'). Feche o Chrome e clique em Executar de novo.'); return; }
  try{ fs.writeFileSync(marker,new Date().toISOString()); }catch(_){}
  log('Perfil copiado. Se o ML pedir login, entre uma vez nessa janela.');
}
app.post('/api/resync-profile', async (req,res)=>{ try{ await closeBrowser(); if(CHROME_PROFILE_SELECTED){ fs.rmSync(DEDICATED_USER_DATA+'\\'+CHROME_PROFILE_SELECTED,{recursive:true,force:true}); } log('Perfil da pasta do robo apagado - sera copiado de novo no proximo Executar'); res.json({ok:true}); }catch(e){ res.json({ok:false,msg:e.message}); } });
async function getPage(){
  if(browser){
    try{ const pages = browser.pages(); if(pages.length>0){ page = pages[pages.length-1]; if(!page.isClosed()) return page; } }catch(e){}
  }
  if(page && !page.isClosed()) return page;
  const profileDir = await ensureChromeProfile();
  let userDataDir = pickUserData();
  try{ fs.mkdirSync(userDataDir,{recursive:true}); }catch(_){}
  if(userDataDir===DEDICATED_USER_DATA) await prepareProfileCopy(profileDir);
  console.log('Abrindo Chrome com perfil REAL: ' + userDataDir + ' | ' + profileDir);
  try{
    browser = await chromium.launchPersistentContext(userDataDir, { headless:false, executablePath: CHROME_EXE, args:['--no-first-run','--no-default-browser-check','--disable-blink-features=AutomationControlled', '--profile-directory=' + profileDir], viewport:{width:1280,height:900} });
  }catch(e){
    if(/already in use|existing browser session/i.test(e.message||'')){
      console.log('Perfil ja em uso - fechando Chrome para liberar.');
      try{ require('child_process').execSync('taskkill /F /IM chrome.exe', {stdio:'ignore'}); }catch(_){}
      await new Promise(res=>setTimeout(res,3000));
      browser = await chromium.launchPersistentContext(userDataDir, { headless:false, executablePath: CHROME_EXE, args:['--no-first-run','--no-default-browser-check','--disable-blink-features=AutomationControlled', '--profile-directory=' + profileDir], viewport:{width:1280,height:900} });
    } else throw e;
  }
  const pages = browser.pages();
  page = pages[0] || await browser.newPage();
  try{ await page.bringToFront(); }catch(_){}
  try{ if(page.url()==='about:blank' || page.url()===''){ await page.goto('https://www.mercadolivre.com.br/ofertas', {waitUntil:'domcontentloaded', timeout:30000}); } }catch(e){ console.log('goto inicial falhou: ' + e.message.slice(0,120)); }
  return page;
}

function toNum(s){ if(!s) return 0; return parseFloat(String(s).replace(/\./g,'').replace(',','.').replace('R$','').trim())||0; }
function fmt(n){ return n.toLocaleString('pt-BR',{minimumFractionDigits:2, maximumFractionDigits:2}); }

async function gotoWithRetry(p, url, label){
  for(let i=0;i<3;i++){
    try{
      console.log('Navegando [' + (label||'') + '] tentativa ' + (i+1) + '/3 -> ' + url);
      await p.goto(url, {waitUntil:'domcontentloaded', timeout:60000});
      await p.waitForTimeout(2000);
      if(p.url() && p.url()!=='about:blank') return true;
    }catch(e){ console.log('goto falhou tentativa ' + (i+1) + ': ' + e.message.slice(0,150)); await p.waitForTimeout(2000); }
  }
  return false;
}
async function getFirstOfferFromOfertas(queryOverride){ if(queryOverride!==undefined) STATE.query=queryOverride; STATE.lastRun=new Date().toISOString(); scheduleNext(); log('Scan iniciado - query: '+(STATE.query||'(vazio = 1a oferta)')); await closeBrowser();
  const p = await getPage();
  const termo = (STATE.searchTerm||'').trim();
  const nicho = termo ? '' : (STATE.query||'').trim();
  const searchBase = 'https://lista.mercadolivre.com.br/' + encodeURIComponent(termo.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,''));
  const filtros = (STATE.fullOnly?'_Frete_Full':'') + (STATE.freeShipping?'_CustoFrete_Gratis':'') + (STATE.tomorrow?'_TempoFrete_DiaSeguinte':'')
    + (STATE.minDiscount>=10?'_Discount_'+STATE.minDiscount+'-100':'') + (STATE.maxPrice>0?'_PriceRange_0BRL-'+Math.round(STATE.maxPrice)+'BRL':'');
  const fim = '_NoIndex_True' + (STATE.onlyLightning?'_promotion*type_lightning':'');
  const searchUrl = termo ? searchBase+filtros+fim : 'https://www.mercadolivre.com.br/ofertas' + (nicho ? '?category=MLB1276' : '');
  const ROT_SEQ = ['normal','kit','relampago'];
  const tipo = (STATE.rotate && !termo) ? ROT_SEQ[STATE.rotIdx % ROT_SEQ.length] : '';
  STATE.isLightning = !termo && (tipo ? tipo==='relampago' : shouldDoLightning());
  if(tipo) STATE.lightningLabel = '';
  if(STATE.onlyLightning){ STATE.isLightning = true; STATE.lightningLabel = ''; }
  let somenteKit = tipo==='kit' && !STATE.onlyLightning;
  if(tipo) log('Intercalando: proximo tipo = '+tipo.toUpperCase());
  log((termo ? 'Busca: "'+termo+'"' : 'Nicho: ' + (nicho||'Todas as ofertas')) + ' | Desconto minimo: ' + STATE.minDiscount + '%');
  await gotoWithRetry(p, searchUrl, 'Ofertas ML');
  await p.waitForTimeout(3000);
  if(nicho){
    const marcar = (alvo) => {
      const norm = t => String(t||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\(\s*[\d.]+\s*\)/g,'').replace(/\s+/g,' ').trim().toLowerCase();
      const achados = [...document.body.querySelectorAll('*')].filter(e => !['SCRIPT','STYLE','OPTION'].includes(e.tagName) && norm(e.textContent) === norm(alvo));
      if(!achados.length) return false;
      const el = achados[achados.length-1];
      (el.closest('a, button, label, [role="button"], [role="link"]') || el).setAttribute('data-octo-cat','1');
      return true;
    };
    let achou = false;
    for(let t=0; t<12 && !achou; t++){
      achou = await p.evaluate(marcar, nicho).catch(()=>false);
      if(!achou){ await p.mouse.wheel(0,600).catch(()=>{}); await p.waitForTimeout(2000); }
    }
    if(!achou) throw new Error('Categoria "'+nicho+'" nao encontrada.');
    const antes = p.url();
    const alvo = p.locator('[data-octo-cat]').first();
    try{ await alvo.click({timeout:5000}); }catch(e){ await alvo.evaluate(el=>el.click()); }
    await p.waitForTimeout(6000);
    if(p.url() === antes) throw new Error('Cliquei em "'+nicho+'" mas a pagina nao mudou');
  }
  if(STATE.isLightning && !termo){
    const u = new URL(p.url()); u.hash=''; u.searchParams.set('promotion_type','lightning');
    await gotoWithRetry(p, u.toString(), 'Oferta relampago');
    await p.waitForTimeout(4000);
    if(await p.locator('a[href*="MLB"]').count() === 0){
      if(STATE.onlyLightning) throw new Error('Nenhuma oferta relampago disponivel agora');
      STATE.isLightning = false; u.searchParams.delete('promotion_type'); await gotoWithRetry(p, u.toString(), 'Ofertas');
    }
  }
  if(!termo && (STATE.freeShipping || STATE.fullOnly || STATE.maxPrice>0)){
    const fu = new URL(p.url()); fu.hash='';
    if(STATE.freeShipping) fu.searchParams.set('free_shipping','1');
    if(STATE.fullOnly) fu.searchParams.set('fulfillment','1');
    if(STATE.maxPrice>0) fu.searchParams.set('price','0.0-'+STATE.maxPrice.toFixed(1));
    if(fu.toString()!==p.url()){ await gotoWithRetry(p, fu.toString(), 'Ofertas com filtros'); await p.waitForTimeout(3000); }
  }
  if(!termo && STATE.tomorrow){
    try{ await p.getByText(/^Chegar[áa] (amanhã|em menos de 24h)/).first().click({timeout:8000}); await p.waitForTimeout(5000); }
    catch(e){ throw new Error('Filtro "Chegara amanha" nao encontrado na pagina'); }
  }
  const baseUrl = p.url();
  const coletar = () => p.evaluate(()=>{
    const out=[]; const seen=new Set();
    for(const a of document.querySelectorAll('a[href*="MLB"]')){
      const href=(a.href||'').split('#')[0].split('?')[0];
      const m = href.match(/MLB-?(\d{6,})/i); if(!m) continue;
      if(href.includes('/l/') || /\/(noindex|categorias)\//.test(href)) continue;
      if(!a.closest('.ui-search-result, .poly-card, li, .andes-card')) continue;
      const title=(a.getAttribute('title')||a.innerText||'').replace(/\s+/g,' ').trim().slice(0,120);
      if(title.length<8) continue;
      if(seen.has(m[1])) continue; seen.add(m[1]);
      const card = a.closest('.ui-search-result, .poly-card, li, .andes-card');
      const txt = (card.innerText||'').replace(/\s+/g,' ');
      const dm = txt.match(/(\d{1,2})\s*%\s*OFF/i);
      let rating = 0, sales = 0;
      const qm = txt.match(/([1-5][.,]\d)\s*\|?\s*\+?\s*(\d[\d.,]*)\s*(mil)?\s*vendidos/i);
      if(qm){ rating = parseFloat(qm[1].replace(',','.')); let n = qm[2]; n = /^\d{1,3}(\.\d{3})+$/.test(n) ? n.replace(/\./g,'') : n.replace(',','.'); sales = Math.round(parseFloat(n) * (qm[3] ? 1000 : 1)) || 0; }
      const free = /gr[aá]tis/i.test(txt), full = /\bFULL\b/.test(txt) || /fulfillment|shipped-by-full|poly-component__shipped-by-full|ui-pdp-icon--full|icon-full/i.test(card.innerHTML||'');
      out.push({ title, link: href, free, full, rating, sales, disc: dm ? parseInt(dm[1],10) : 0, badge: /OFERTA\s+(DO DIA|REL[ÂA]MPAGO|IMPERD)/i.test(txt) });
      if(out.length>=60) break;
    }
    return out;
  });
  let items=[], unsent=[];
  const tiers = STATE.minSales>0 ? [STATE.minSales, ...[500,100].filter(v=>v<STATE.minSales)] : [0];
  const buscar = async (soKit, recarregar) => {
    items=[]; unsent=[]; STATE.lastTier = null;
    const pool=[], seen=new Set(); let chosen=null;
    if(recarregar) await gotoWithRetry(p, baseUrl, 'Ofertas');
    for(let pg=1; pg<=6; pg++){
      if(pg>1){
        if(termo) await gotoWithRetry(p, searchBase+filtros+'_Desde_'+(48*(pg-1)+1)+fim, 'Busca pagina '+pg);
        else { const u=new URL(baseUrl); u.searchParams.set('page', String(pg)); await gotoWithRetry(p, u.toString(), 'Ofertas pagina '+pg); }
      }
      try{ await p.waitForSelector('a[href*="MLB"]', {timeout:10000}); }catch(e){}
      for(let k=0;k<8;k++){ await p.mouse.wheel(0,1200).catch(()=>{}); await p.waitForTimeout(1200); }
      const todos = await coletar();
      for(const it of todos){ const k=productKey(it.link); if(!seen.has(k)){ seen.add(k); pool.push(it); } }
      items = pool.filter(it => it.disc >= STATE.minDiscount && (!soKit || /\bkit\b/i.test(it.title)) && (STATE.minRating<=0 || it.rating >= STATE.minRating));
      chosen = null;
      for(const t of tiers){ const c = items.filter(it => it.sales >= t && !isAlreadySent(it.link, it.title)); if(c.length){ chosen = { t, list: c }; break; } }
      if(chosen && (chosen.t===tiers[0] || pg>=3)) break;
      if(!todos.length) break;
    }
    if(chosen){ STATE.lastTier = chosen.t; unsent = chosen.list.sort((a,b)=>(termo && STATE.fullOnly ? (b.full?1:0)-(a.full?1:0) : 0) || (b.badge?1:0)-(a.badge?1:0) || b.sales-a.sales); }
  };
  await buscar(somenteKit, false);
  if(somenteKit && !unsent.length){ somenteKit=false; await buscar(false, true); }
  if(!items.length) throw new Error('Nenhuma oferta encontrada com os filtros atuais');
  if(!unsent.length) throw new Error('Nenhuma oferta nova nos ultimos 7 dias');
  const shuffled = [...unsent].sort(()=>Math.random()-0.5);
  for(const first of shuffled.slice(0,8)){
    STATE.lastLink = first.link;
    await p.goto(first.link, { waitUntil:'domcontentloaded', timeout:60000 });
    await p.waitForTimeout(5000);
    const detail = await p.evaluate(()=>{
      const title = document.querySelector('h1')?.innerText||'';
      const toN = t => parseFloat(String(t||'').replace(/[^0-9,]/g,'').replace(',','.'))||0;
      const moneyTxt = m => { const f=m.querySelector('.andes-money-amount__fraction'); if(!f) return ''; const c=m.querySelector('.andes-money-amount__cents'); return f.innerText.trim()+(c?','+c.innerText.trim():''); };
      const h1 = document.querySelector('h1');
      const pdp = document.querySelector('.ui-pdp-price') || (h1 && (h1.closest('.ui-pdp-container__row')||h1.closest('div'))?.parentElement) || document;
      const isPrev = m => m.classList.contains('andes-money-amount--previous') || !!m.closest('s,del,[class*="previous"]') || /^\s*antes/i.test(m.getAttribute('aria-label')||'');
      const isOther = m => !!m.closest('[class*="installment"],[class*="subtitle"],[class*="coupon"],[class*="pill"],[class*="cashback"],[class*="payment"]') || m.classList.contains('andes-money-amount--compact') && !!m.closest('[class*="second-line"] [class*="subtitle"]');
      let all = [...pdp.querySelectorAll('.andes-money-amount')].filter(m=>m.querySelector('.andes-money-amount__fraction'));
      if(!all.length) all = [...document.querySelectorAll('.andes-money-amount')].filter(m=>m.querySelector('.andes-money-amount__fraction'));
      const prevEl = all.find(isPrev);
      let cands = all.filter(m=>!isPrev(m) && !isOther(m));
      if(!cands.length) cands = all.filter(m=>!isPrev(m));
      let priceTxt = cands.length ? moneyTxt(cands[0]) : '';
      if(!toN(priceTxt)){
        const mp = document.querySelector('meta[itemprop="price"]'); const v = mp ? parseFloat(mp.getAttribute('content')) : 0;
        if(v > 0) priceTxt = String(v).replace('.', ',');
      }
      let oldTxt = prevEl ? moneyTxt(prevEl).replace(/[^0-9,]/g,'') : '';
      if(oldTxt && priceTxt && toN(priceTxt) >= toN(oldTxt)){
        const menor = cands.map(moneyTxt).filter(t=>toN(t)>0 && toN(t) < toN(oldTxt)).sort((x,y)=>toN(y)-toN(x))[0];
        if(menor) priceTxt = menor; else oldTxt = '';
      }
      let offTxt = '';
      const offEls = [...pdp.querySelectorAll('*')].filter(e => /\d+\s*%\s*OFF/i.test(e.innerText||'') && (e.innerText||'').length < 20).sort((a,b)=>(a.innerText||'').length-(b.innerText||'').length);
      if(offEls.length){ const mm=(offEls[0].innerText||'').match(/(\d+)\s*%\s*OFF/i); if(mm) offTxt = mm[1]+'% OFF'; }
      const pix = /no\s+pix/i.test((pdp.innerText||'').slice(0,600));
      return { title, priceTxt, oldTxt, offTxt, pix, body: (document.body.innerText||'').slice(0,60000) };
    });
    let c1 = parseCommission(detail.body);
    if(c1===null && STATE.minCommission>0){ await p.waitForTimeout(3000); try{ c1 = parseCommission(await p.evaluate(()=>document.body.innerText||'')); }catch(e){} }
    const precoPag = toNum(detail.priceTxt);
    if(STATE.maxPrice>0 && precoPag>STATE.maxPrice){ try{ markAsSent(first.link, first.title||'', 'descartado: preco R$ '+fmt(precoPag)+' acima do maximo'); }catch(e){} continue; }
    if(lowCommission(c1)){ try{ markAsSent(first.link, first.title||'', 'descartado: comissao '+c1+'%'); }catch(e){} continue; }
    let meli = '';
    try{ meli = await getAffiliateLinkFromML(first.link); }
    catch(e){
      if(e.lowCommission){ try{ markAsSent(first.link, first.title||'', 'descartado: comissao '+e.value+'%'); }catch(_){} continue; }
      if(String(e.message).includes('detached')){ page=null; meli = await getAffiliateLinkFromML(first.link); } else throw e;
    }
    const offNum = parseInt((detail.offTxt||'').match(/(\d+)%/)?.[1]||'0',10)||0;
    return { title: detail.title||first.title, link: first.link, priceNowNum: toNum(detail.priceTxt), priceOldNum: toNum(detail.oldTxt), discountPercent: offNum, pix: !!detail.pix, isLightning: !!STATE.isLightning, affiliateLink: meli, imageUrl: STATE.lastImage, commission: c1 };
  }
  throw new Error('Nenhuma das 8 ofertas verificadas tem comissao >= '+STATE.minCommission+'%');
}

function withTimeout(promise, ms, msg){ let t; return Promise.race([promise, new Promise((_,rej)=>{ t=setTimeout(()=>rej(new Error(msg)),ms); })]).finally(()=>clearTimeout(t)); }
async function getAffiliateLinkFromML(productLink, attempt=0){
  STATE.lastImage = '';
  try{ return await withTimeout(getAffiliateLinkFromMLInner(productLink, attempt), 120000, 'Gerar link do ML demorou mais de 2 min'); }
  catch(e){ if(!e.lowCommission){ try{ if(page) await page.screenshot({path:path.join(__dirname,'debug-compartilhar.png')}); }catch(_){} } throw e; }
}
async function getAffiliateLinkFromMLInner(productLink){
  if(typeof productLink==='object' && productLink){ productLink = productLink.link || productLink.url || productLink.offer?.link || productLink; }
  if(typeof productLink!=='string' || !productLink) throw new Error('Link do produto vazio');
  let p = await getPage();
  try{ await p.goto(productLink, { waitUntil:'domcontentloaded', timeout:60000 }); }catch(e){ p = await getPage(); await p.goto(productLink, { waitUntil:'domcontentloaded', timeout:60000 }); }
  await p.waitForTimeout(5000);
  try{ STATE.lastImage = await p.locator('meta[property="og:image"]').first().getAttribute('content',{timeout:5000}) || ''; }catch(e){}
  const shareBtn = p.locator('button:has-text("Compartilhar"), [aria-label*="Compartilhar"]');
  if(await shareBtn.count()>0){ await shareBtn.first().click(); await p.waitForTimeout(2500); }
  else throw new Error('Botao Compartilhar nao achado.');
  await p.waitForTimeout(2000);
  try{ const cm = parseCommission(await p.evaluate(()=>document.body.innerText||'')); STATE.lastCommission = cm; if(lowCommission(cm)) throw Object.assign(new Error('COMISSAO_BAIXA: '+cm+'%'), {lowCommission:true, value:cm}); }
  catch(e){ if(e.lowCommission) throw e; }
  const extractMeli = (fr)=> fr.evaluate(()=>{
    const re=/https:\/\/meli\.la\/[A-Za-z0-9_-]+/;
    for(const i of document.querySelectorAll('input,textarea')){ const m=(i.value||'').match(re); if(m) return m[0]; }
    const btn=document.querySelector('[data-testid="copy-button__label_link"]');
    let n=btn; for(let k=0;k<6&&n;k++){ n=n.parentElement; if(!n) break; const t=(n.innerText||'')+' '+[...n.querySelectorAll('input')].map(i=>i.value).join(' '); const m=t.match(re); if(m) return m[0]; }
    const m=document.body.innerText.match(re); return m?m[0]:'';
  });
  let meli='';
  const reMeli=/https:\/\/meli\.la\/[A-Za-z0-9_-]+/;
  try{ const inp=p.locator('input[value*="meli.la"]').first(); if(await inp.count()>0){ const v=await inp.inputValue({timeout:4000}); const m=(v||'').match(reMeli); if(m) meli=m[0]; } }catch(e){}
  if(!meli){ try{ const t=p.getByText(reMeli).first(); if(await t.count()>0){ const txt=await t.innerText({timeout:4000}); const m=(txt||'').match(reMeli); if(m) meli=m[0]; } }catch(e){} }
  const frames = p.frames ? p.frames() : [p];
  if(!meli){ for(const fr of frames){ try{ meli = await withTimeout(extractMeli(fr),4000,'timeout frame'); }catch(_){} if(meli) break; } }
  if(!meli) throw new Error('Popup abriu mas nao achei o link meli.la');
  return meli;
}
const CARD_TEXTS = {
  abertura:   ['🔥 Achado do dia', '👀 Olha esse preço', '💥 Preço caiu', '🛒 Oportunidade boa', '✅ Vale a pena conferir', '⭐ Promoção boa'],
  linkLabel:  ['🔗 link promocional:', '🛒 Compre aqui:', '👉 Garanta o seu:', '🔗 Link da oferta:'],
  aviso:      ['_*Promoção sujeita a alteração a qualquer momento*_', '_Preço e estoque podem mudar a qualquer momento_', '_*Oferta válida enquanto durar o estoque*_', '_Confira o valor final antes de comprar_'],
  relCabeca:  ['🚨🚨🚨 OFERTA RELÂMPAGO 🚨🚨🚨', '⚡⚡ RELÂMPAGO NO AR ⚡⚡', '🚨 OFERTA RELÂMPAGO 🚨', '⏰ OFERTA POR TEMPO LIMITADO ⏰'],
  relAviso:   ['⚡ TEMPO LIMITADO - ACABA A QUALQUER MOMENTO ⚡', '⚡ Corre: pode acabar a qualquer momento ⚡', '⏳ Só enquanto durar a oferta ⏳'],
  relRodape:  ['🚨 CORRE QUE É RELÂMPAGO - SÓ ENQUANTO DURAR O ESTOQUE 🚨', '🏃 Aproveita agora, relâmpago some rápido 🏃', '🚨 Relâmpago: estoque limitado 🚨']
};
const LAST_PICK = {};
function pickText(key, list){ let i; do{ i = Math.floor(Math.random()*list.length); }while(list.length>1 && i===LAST_PICK[key]); LAST_PICK[key]=i; return list[i]; }
function kitInfo(title, price){ const m = String(title||'').match(/\bkit\s*(?:com|de|c\/)?\s*(\d{1,3})\b/i); const n = m ? parseInt(m[1],10) : 0; return (n>=2 && n<=100 && price>0) ? { n, unit: price/n } : null; }
function buildCardLocal(offer, meliLink){
  const T = CARD_TEXTS, now = offer.priceNowNum, old = offer.priceOldNum, px = offer.pix ? ' no Pix' : '';
  const pct = (old && old>now) ? Math.round((1-now/old)*100) : 0;
  const abertura = pickText('abertura', T.abertura) + (pct>=10 ? ' - '+pct+'% OFF' : '');
  let preco;
  switch(Math.floor(Math.random()*3)){
    case 0:  preco = (old?`~de R$ ${fmt(old)}~\n`:'') + `➡por R$ ${fmt(now)}${px} 🚨`; break;
    case 1:  preco = (old?`De ~R$ ${fmt(old)}~ `:'') + `por *R$ ${fmt(now)}*${px} 🚨`; break;
    default: preco = `💰 *R$ ${fmt(now)}*${px}` + (old?` (era ~R$ ${fmt(old)}~)`:''); break;
  }
  const vantagens = [];
  if(old && old>now) vantagens.push(`💸 Você economiza R$ ${fmt(old-now)}`);
  const kit = kitInfo(offer.title, now);
  if(kit) vantagens.push(`📦 Kit com ${kit.n} - sai a R$ ${fmt(kit.unit)} cada`);
  const corpo = `${abertura}\n\n${offer.title}\n\n${preco}\n` + (vantagens.length ? `${vantagens.join('\n')}\n` : '') + `\n${pickText('linkLabel', T.linkLabel)}\n${meliLink}\n\n${pickText('aviso', T.aviso)}`;
  if(offer.isLightning){
    return `${pickText('relCabeca', T.relCabeca)}\n\n${pickText('relAviso', T.relAviso)}\n\n${corpo}\n\n${pickText('relRodape', T.relRodape)}`;
  }
  return corpo;
}

app.get('/dashboard', (req,res)=>res.redirect('/painel'));
app.post('/config', (req,res)=>{ config={...config, mode:req.body.mode, query:req.body.query, limit:parseInt(req.body.limit)||1, minDiscount:parseInt(req.body.minDiscount)||0, groupId:req.body.groupId}; saveConfig(); res.redirect('/dashboard'); });
app.get('/config', (req,res)=>res.json(config));
app.get('/health',(req,res)=>res.json({ok:true,version:'v26-shopee-comm', config}));
app.get('/test-offer', async(req,res)=>{
  try{
    const offer = await getFirstOfferFromOfertas((req.body && req.body.query!==undefined) ? req.body.query : (req.query && req.query.query!==undefined ? req.query.query : undefined));
    const meli = await getAffiliateLinkFromML(offer.link);
    const cardText = buildCardLocal(offer, meli);
    res.json({ ok:true, offer, meli, cardText });
  }catch(e){ res.status(500).json({ ok:false, error:e.message }); }
});
app.post('/scan-offers', async(req,res)=>{
  try{
    const offer = await getFirstOfferFromOfertas((req.body && req.body.query!==undefined) ? req.body.query : (req.query && req.query.query!==undefined ? req.query.query : undefined));
    res.json([offer]);
  }catch(e){ console.error(e); res.status(500).json({error:e.message}); }
});
app.post('/convert-card', async(req,res)=>{ if(Array.isArray(req.body)) req.body=req.body[0]||{}; if(req.body && req.body.offer) req.body={...req.body.offer, ...req.body}; if(req.body && !req.body.link && req.body.url) req.body.link=req.body.url;
  try{
    const {link, title, priceNowNum, priceOldNum, discountPercent, pix, affiliateLink}=req.body||{};
    if(!(Number(priceNowNum) > 0)){ try{ markAsSent(link||'unknown', title||'', 'descartado: sem preco'); }catch(e){} return res.status(422).json({ error:'Preco nao encontrado' }); }
    let meli = affiliateLink || ''; try{ if(!meli) meli = await getAffiliateLinkFromML(link); }catch(e){ if(String(e.message).includes('detached')){ page=null; meli = await getAffiliateLinkFromML(link); } else throw e; }
    const cardText = buildCardLocal({title, priceNowNum, priceOldNum, discountPercent, pix, isLightning: req.body.isLightning || STATE.isLightning}, meli);
    res.json({ cardText, affiliateLink: meli, title, imageUrl: STATE.lastImage });
  }catch(e){ console.error(e); res.status(500).json({error:e.message}); }
});

const DASHBOARD_HTML_FILE = path.join(__dirname, 'painel.html');
app.get('/painel', (req,res)=>{ res.setHeader('Content-Type','text/html; charset=utf-8'); res.send(fs.readFileSync(DASHBOARD_HTML_FILE,'utf8')); });
app.get('/api/profiles', (req,res)=>{ res.json({ ok:true, profiles: CHROME_PROFILE_LIST.length?CHROME_PROFILE_LIST:listChromeProfiles(), selected: CHROME_PROFILE_SELECTED }); });
app.post('/api/select-profile', express.json(), (req,res)=>{ const sel = (req.body && (req.body.profile || req.body.dir)) || ''; if(!sel) return res.json({ok:false}); CHROME_PROFILE_SELECTED = sel; res.json({ok:true, profile: sel}); });
app.get('/api/test-chrome', async (req,res)=>{ try{ const p = await getPage(); await gotoWithRetry(p, 'https://www.mercadolivre.com.br/ofertas', 'Teste Chrome ML'); res.json({ok:true, url: p.url(), title: await p.title()}); }catch(e){ res.json({ok:false, msg:e.message}); } });
app.get('/api/status', (req,res)=>{ const now=Date.now(); const next=STATE.nextRun?new Date(STATE.nextRun).getTime():0; const remainMs=Math.max(0,next-now); const remainMin=Math.floor(remainMs/60000); const remainSec=Math.floor((remainMs%60000)/1000); res.json({ ok:true, minDiscount:STATE.minDiscount, searchTerm:STATE.searchTerm, running:RUNNING, auto:AUTO, startHour:STATE.startHour, endHour:STATE.endHour, outside:!inWindow(new Date()), robot:'online', lastRun:STATE.lastRun, nextRun:STATE.nextRun, remainMin, remainSec, remainText: remainMs>0 ? remainMin+'min '+remainSec+'s' : 'agora', lastOffer:STATE.lastOffer, intervalMin:STATE.intervalMin, query:STATE.query, groupId:STATE.groupId, shopeeEnabled:!!STATE.shopeeEnabled, shopeeMinCommission:STATE.shopeeMinCommission, platform:STATE.platform||'ml', mlSinceShopee:STATE.mlSinceShopee||0, mlBeforeShopee:ML_BEFORE_SHOPEE, shopeePending:shopeePendingCount() }); });
app.get('/api/gateway-status', async (req,res)=>{ try{ const r=await fetch('http://127.0.0.1:3000/api/status',{headers:{'X-Api-Key':GW_KEY}}); res.json({ online: r.ok, status: r.status }); }catch(e){ try{ const r2=await fetch('http://127.0.0.1:3000/'); res.json({ online: r2.ok }); }catch(e2){ res.json({ online:false }); } } });
app.get('/api/logs', (req,res)=>{ res.json({ logs: STATE.logs.slice(-100) }); });
app.get('/api/config', (req,res)=>{ res.json({ intervalMin:STATE.intervalMin, query:STATE.query, groupId:STATE.groupId, shopeeEnabled:!!STATE.shopeeEnabled, shopeeMinCommission:STATE.shopeeMinCommission }); });
app.post('/api/config', (req,res)=>{ applyHours(req.body); if(req.body.intervalMin) STATE.intervalMin=Number(req.body.intervalMin); if(req.body.query!==undefined) STATE.query=req.body.query; if(req.body.groupId) STATE.groupId=req.body.groupId; scheduleNext(); log('Config atualizada | Shopee min comissao: '+STATE.shopeeMinCommission+'%'); res.json({ ok:true, config:{ intervalMin:STATE.intervalMin, query:STATE.query, groupId:STATE.groupId, shopeeEnabled:!!STATE.shopeeEnabled, shopeeMinCommission:STATE.shopeeMinCommission }, nextRun:STATE.nextRun }); });

async function runFlowHandler(req,res){
  const myGen = RUN_GEN;
  if(req.body){ applyHours(req.body); if(req.body.query!==undefined) STATE.query=req.body.query; if(req.body.intervalMin){ const n=Number(req.body.intervalMin); if(n>0) STATE.intervalMin=n; } if(req.body.groupId) STATE.groupId=req.body.groupId; }
  STATE.lastRun=new Date().toISOString(); scheduleNext();

  if(STATE.shopeeEnabled && !STATE.onlyLightning && ((req.body && req.body.targetPlatform==='shopee') || (STATE.platform||'ml')==='shopee')){
    log('Dashboard: executando SHOPEE (comissao min. '+STATE.shopeeMinCommission+'%)');
    try{
      const runner = createShopeeRunner({
        csvPath: path.join(__dirname,'shopee-products.csv'),
        historyPath: path.join(__dirname,'shopee-sent-history.json'),
        imageCachePath: path.join(__dirname,'shopee-image-cache.json'),
        minCommission: STATE.shopeeMinCommission,
        getPage: async ()=>getPage(),
        baixarImagem,
        buildCardLocal,
        log,
        groupId: STATE.groupId,
        send: async (payload)=>{
          const enviar = () => fetch('http://127.0.0.1:3000/api/sendText',{method:'POST',headers:{'Content-Type':'application/json','X-Api-Key':GW_KEY},signal:AbortSignal.timeout(120000),body:JSON.stringify(payload)});
          let r = await enviar(); let txt = await r.text();
          if(!r.ok && /detached|closed|Session|needRestart/i.test(txt)){ await new Promise(r2=>setTimeout(r2,20000)); r = await enviar(); txt = await r.text(); }
          let body; try{ body=JSON.parse(txt); }catch(_){ body=txt; }
          return { ok: r.ok, status:r.status, body, raw:txt };
        }
      });
      const r = await runner.run();
      const nx = platformAfterShopee();
      STATE.platform = nx.platform; STATE.mlSinceShopee = nx.count;
      if(r.ok){ STATE.lastOffer=r.title||''; return res.json(r); }
      return res.json(r);
    }catch(e){
      const nx = platformAfterShopee();
      STATE.platform = nx.platform; STATE.mlSinceShopee = nx.count;
      return res.json({ok:false, platform:'shopee', msg:'Erro Shopee: '+e.message});
    }
  }

  log('Dashboard: executando fluxo completo direto (ML)');
  try{
    let scan, scanRes={ok:true,status:200};
    try{ scan = [await getFirstOfferFromOfertas(STATE.query)]; }catch(e){ scan={error:e.message}; scanRes={ok:false,status:500}; }
    if(myGen !== RUN_GEN) return;
    if(!scanRes.ok) return res.json({ok:false, msg:'Scan falhou: '+(scan.error||scanRes.status)});
    const convPayload = scan.offer || (Array.isArray(scan)?scan[0]:scan) || scan;
    const convRes = await fetch('http://127.0.0.1:3001/convert-card',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({link: convPayload.link||convPayload.url, title: convPayload.title, priceNowNum: convPayload.priceNowNum, priceOldNum: convPayload.priceOldNum, pix: convPayload.pix, affiliateLink: convPayload.affiliateLink})});
    const conv = await convRes.json();
    if(!convRes.ok) return res.json({ok:false, msg:'Card falhou: '+(conv.error||convRes.status)});
    if(!conv.imageUrl){ try{ markAsSent(STATE.lastLink || 'unknown', conv.title||'', 'descartado: sem imagem'); }catch(e){} return res.json({ok:false, msg:'Oferta sem imagem'}); }
    const img = await baixarImagem(conv.imageUrl);
    if(!img){ try{ markAsSent(STATE.lastLink || 'unknown', conv.title||'', 'descartado: imagem nao baixou'); }catch(e){} return res.json({ok:false, msg:'Nao consegui baixar a foto'}); }
    await new Promise(r=>setTimeout(r,5000));
    if(myGen !== RUN_GEN) return;
    const tipoEnvio = STATE.isLightning ? 'relampago' : (/\bkit\b/i.test(conv.title||'') ? 'kit' : 'oferta');
    const entry = markAsSent(STATE.lastLink || 'unknown', conv.title||'', 'enviando', { price: convPayload.priceNowNum, tipo: tipoEnvio, afiliado: conv.affiliateLink||'' });
    const enviar = () => fetch('http://127.0.0.1:3000/api/sendText',{method:'POST',headers:{'Content-Type':'application/json','X-Api-Key':GW_KEY},signal:AbortSignal.timeout(120000),body:JSON.stringify({chatId:STATE.groupId, text:conv.cardText, imageBase64:img.base64, imageMime:img.mimetype})});
    let sendRes, sendTxt='';
    try{
      sendRes = await enviar(); sendTxt = await sendRes.text();
      if(!sendRes.ok && /detached|closed|Session|needRestart/i.test(sendTxt)){ await new Promise(r=>setTimeout(r,20000)); sendRes = await enviar(); sendTxt = await sendRes.text(); }
    }catch(e){
      entry.status = 'incerto: '+e.message; saveHistory();
      return res.json({ok:false, msg:'Envio sem resposta do gateway.'});
    }
    if(!sendRes.ok){ entry.status = 'falha no envio: '+sendTxt.slice(0,70); saveHistory(); return res.json({ok:false, msg:'Gateway falhou'}); }
    entry.status = 'enviado'; saveHistory();
    STATE.rotIdx++; STATE.lastSendAt = Date.now();
    if(STATE.shopeeEnabled && !STATE.onlyLightning){ const nx = platformAfterMl(STATE.mlSinceShopee, ML_BEFORE_SHOPEE); STATE.platform = nx.platform; STATE.mlSinceShopee = nx.count; }
    if(STATE.isLightning && STATE.lightningLabel && !LIGHTNING.sent.includes(STATE.lightningLabel)) LIGHTNING.sent.push(STATE.lightningLabel);
    STATE.lastOffer = conv.title||scan.title||'';
    return res.json({ok:true, msg:'Enviado direto pelo dashboard! Veja o grupo.', title:STATE.lastOffer, platform:'ml'});
  }catch(e){ log('Erro fluxo direto: '+e.message); return res.json({ok:false, msg:'Erro: '+e.message}); }
}
let RUNNING=false, RUN_GEN=0;
const RUN_TIMEOUT_MS = 15*60*1000;
app.post('/api/run-n8n', async (req,res)=>{
  if(RUNNING) return res.json({ok:false, msg:'Ja tem uma execucao em andamento - aguarde terminar'});
  RUNNING=true; const gen=++RUN_GEN; let timer;
  try{
    await Promise.race([
      runFlowHandler(req,res),
      new Promise((_,rej)=>{ timer=setTimeout(()=>rej(new Error('TRAVOU: execucao passou de 15 min')), RUN_TIMEOUT_MS); })
    ]);
  }catch(e){
    RUN_GEN++; await closeBrowser();
    if(!res.headersSent) res.json({ok:false, msg:'A execucao travou e foi cancelada. Tente de novo.'});
  } finally{ clearTimeout(timer); RUNNING=false; scheduleNext(); }
});

let AUTO = process.env.AUTO_RUN !== '0';
app.post('/api/auto', (req,res)=>{ AUTO = (req.body && req.body.on!==undefined) ? !!req.body.on : !AUTO; if(AUTO) scheduleNext(); res.json({ok:true, auto:AUTO, nextRun:STATE.nextRun}); });
setInterval(()=>{
  if(!AUTO || RUNNING || !STATE.nextRun) return;
  if(Date.now() >= new Date(STATE.nextRun).getTime()){
    if(!inWindow(new Date())){ scheduleNext(); return; }
    fetch('http://127.0.0.1:3001/api/run-n8n',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).catch(e=>log('Agendador falhou: '+e.message));
  }
}, 15000);
app.post('/api/run-now', async (req,res)=>{ try{ const fwd = await fetch('http://127.0.0.1:3001/api/run-n8n',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(req.body||{})}); return res.json(await fwd.json()); }catch(e){ return res.json({ok:false, msg:e.message}); } });
app.listen(3001, '127.0.0.1', ()=>{ console.log('ROBO v26 - painel em http://localhost:3001/painel | Shopee min comissao: '+STATE.shopeeMinCommission+'%'); if(AUTO){ scheduleNext(); } });