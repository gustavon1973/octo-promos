
// robot-v9.js - Dashboard + Ofertas ML (primeira oferta) + Card Local
// Config editavel via web: http://127.0.0.1:3001/dashboard
// Fluxo: Abre ML Ofertas -> pega 1a oferta -> Compartilhar -> meli.la -> card local -> gateway envia
try{ require('dotenv').config(); }catch(e){ console.log('dotenv nao instalado - ok, usando variaveis padrao (nao precisa instalar)'); }
const express = require('express');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const app = express();
app.use((req,res,next)=>{ res.header('Access-Control-Allow-Origin','*'); res.header('Access-Control-Allow-Headers','Content-Type, X-Api-Key, Authorization'); res.header('Access-Control-Allow-Methods','GET,POST,PUT,DELETE,OPTIONS'); if(req.method==='OPTIONS') return res.sendStatus(200); next(); });
app.use(express.json());
app.use(express.urlencoded({extended:true}));

const CONFIG_FILE = path.join(__dirname, 'config.json');
let config = { mode:'ofertas', limit:1, minDiscount:0, groupId:'120363431982570926@g.us', autoSend:false };
// --- Historico persistente: nao repetir promocao ao reiniciar ---
// fs e path ja declarados no topo, nao declarar de novo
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
// Baixa a foto aqui no robo: so envia se a imagem realmente chegou (jpg/png). O ML serve .jpg no mesmo caminho do .webp.
async function baixarImagem(url){
  if(!url) return null;
  for(const u of [...new Set([String(url).replace(/\.webp(?=$|\?)/i,'.jpg'), String(url)])]){
    try{
      const r = await fetch(u, { headers:{'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36','Referer':'https://www.mercadolivre.com.br/'}, signal: AbortSignal.timeout(20000) });
      if(!r.ok) continue;
      const mt = (r.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
      if(!/^image\/(jpeg|jpg|png)$/.test(mt)) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if(buf.length < 4000 || buf.length > 8*1024*1024) continue;
      return { mimetype: mt==='image/jpg' ? 'image/jpeg' : mt, base64: buf.toString('base64'), size: buf.length };
    }catch(e){ console.log('Imagem falhou '+u+': '+e.message); }
  }
  return null;
}
console.log('Historico carregado: '+SENT_HISTORY.length+' promocao(oes) no historico (7 dias)');

try{ if(fs.existsSync(CONFIG_FILE)) config = {...config, ...JSON.parse(fs.readFileSync(CONFIG_FILE,'utf8'))}; }catch(e){}
function saveConfig(){ fs.writeFileSync(CONFIG_FILE, JSON.stringify(config,null,2)); }

const GW_KEY = process.env.API_KEY || 'octo123456';
const CHROME_EXE = process.env.CHROME_PATH || ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'].find(f=>fs.existsSync(f)) || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const CHROME_FULL_COPY = 'C:\\Users\\gn717y\\dev\\bot-afiliado\\chrome-full-copy';
const USER_DATA = (process.env.LOCALAPPDATA ? process.env.LOCALAPPDATA + '\\Google\\Chrome\\User Data' : 'C:\\Users\\gn717y\\AppData\\Local\\Google\\Chrome\\User Data');
const _OLD_USER_DATA = 'C:\\Users\\gn717y\\dev\\bot-afiliado\\chrome-full-copy';
const PROFILE_DIR = 'Profile 6';
// Chrome 136+ IGNORA o controle remoto (Playwright) na pasta padrao 'User Data': o Chrome abre mas nunca navega.
// Por isso usamos uma pasta propria (login do ML/afiliado e feito uma vez e fica salvo nela).
const DEDICATED_USER_DATA = (process.env.LOCALAPPDATA || 'C:\\Users\\Public') + '\\OctoPromocoes\\chrome-data';
function pickUserData(){
  if(process.env.USER_DATA_DIR) return process.env.USER_DATA_DIR;
  return DEDICATED_USER_DATA;
}
let browser=null, page=null;
// v18: SELECAO DE PERFIL DO CHROME antes de abrir
// Se 1 perfil -> abre ele. Se varios -> pergunta 1,2,3,4...
const readline = require('readline');
let CHROME_PROFILE_SELECTED = null; // ex: 'Profile 6' ou 'Default'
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

let STATE={ ofertasMode:'todas', lastRun:null, nextRun:null, lastOffer:null, logs:[], intervalMin:30, startHour:6, endHour:20, searchTerm:'', minDiscount:25, rotate:true, rotIdx:0, minRating:4.7, minSales:1000, freeShipping:true, fullOnly:true, minCommission:12, maxPrice:500, onlyLightning:false, shopeeOn:false, sheinOn:false, shopeeMinComm:0, platIdx:0, tomorrow:false, query:'', groupId:'120363431982570926@g.us' };
// --- Relampago 3x/dia, aleatorio ---
// Gera 3 horarios aleatorios por dia (ex: 09:17, 14:42, 20:05). So nesses horarios ele faz relampago, resto e oferta normal.
let LIGHTNING = { day:'', slots:[], sent:[] };
function getLightningSlots(){
  const _d=new Date(); const today=_d.getFullYear()+'-'+String(_d.getMonth()+1).padStart(2,'0')+'-'+String(_d.getDate()).padStart(2,'0');
  if(LIGHTNING.day !== today){
    const hours = new Set();
    const pool=[]; if(STATE.startHour===STATE.endHour){ for(let h=8;h<=21;h++) pool.push(h); } else { for(let h=STATE.startHour; h!==STATE.endHour; h=(h+1)%24) pool.push(h); }
    while(hours.size < Math.min(3,pool.length)){ hours.add(pool[Math.floor(Math.random()*pool.length)]); } // so dentro do horario de funcionamento
    LIGHTNING.day = today;
    LIGHTNING.slots = [...hours].sort((a,b)=>a-b).map(h=>({ hour:h, min: Math.floor(Math.random()*60), label: String(h).padStart(2,'0')+':'+String(Math.floor(Math.random()*60)).padStart(2,'0') }));
    // corrige label para usar o min gerado
    LIGHTNING.slots = LIGHTNING.slots.map(s=>({ hour:s.hour, min:s.min, label: String(s.hour).padStart(2,'0')+':'+String(s.min).padStart(2,'0') }));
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
    // Janela de 30 min a partir do horario sorteado (porque o robo roda a cada 30 min)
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
// Horario de funcionamento (automatico): das startHour ate endHour. Igual = 24h.
function inWindow(d){ const s=STATE.startHour, e=STATE.endHour, h=d.getHours(); if(s===e) return true; return s<e ? (h>=s && h<e) : (h>=s || h<e); }
function nextWindowStart(from){ const d=new Date(from); d.setHours(STATE.startHour,0,0,0); if(d<=from) d.setDate(d.getDate()+1); return d; }
function parseCommission(text){   // "12% de comissao", "comissao ... 12%"
  const t = String(text||'');
  for(const re of [/GANHOS\s*(\d{1,2}(?:[.,]\d+)?)\s*%/i, /(\d{1,2}(?:[.,]\d+)?)\s*%\s*(?:de\s+)?comiss/i, /comiss[ãa]o[^%\d]{0,40}(\d{1,2}(?:[.,]\d+)?)\s*%/i]){ const m=t.match(re); if(m) return parseFloat(m[1].replace(',','.')); }
  return null;
}
function lowCommission(c){ return STATE.minCommission>0 && c!==null && c < STATE.minCommission; }
function applyHours(b){ if(!b) return; if(b.lomadeeOn!==undefined) STATE.lomadeeOn=!!b.lomadeeOn; if(b.shopeeBusca!==undefined) STATE.shopeeBusca=!!b.shopeeBusca; if(b.shopeeMinComm!==undefined) STATE.shopeeMinComm=parseFloat(b.shopeeMinComm)||0; if(b.shopeeOn!==undefined) STATE.shopeeOn=!!b.shopeeOn; if(b.sheinOn!==undefined) STATE.sheinOn=!!b.sheinOn; if(b.onlyLightning!==undefined) STATE.onlyLightning=!!b.onlyLightning; if(b.tomorrow!==undefined) STATE.tomorrow=!!b.tomorrow; if(b.maxPrice!==undefined){ const m=parseFloat(b.maxPrice); if(!isNaN(m)) STATE.maxPrice=Math.max(0,m); } if(b.freeShipping!==undefined) STATE.freeShipping=!!b.freeShipping; if(b.fullOnly!==undefined) STATE.fullOnly=!!b.fullOnly; if(b.minCommission!==undefined){ const c=parseFloat(b.minCommission); if(!isNaN(c)) STATE.minCommission=Math.max(0,c); } if(b.minRating!==undefined){ const r=parseFloat(b.minRating); if(!isNaN(r)) STATE.minRating=Math.min(5,Math.max(0,r)); } if(b.minSales!==undefined){ const v=parseInt(b.minSales,10); if(!isNaN(v)) STATE.minSales=Math.max(0,v); } if(b.rotate!==undefined) STATE.rotate=!!b.rotate; if(b.searchTerm!==undefined) STATE.searchTerm=String(b.searchTerm||'').trim(); if(b.minDiscount!==undefined){ const d=parseInt(b.minDiscount,10); if(!isNaN(d)) STATE.minDiscount=Math.min(95,Math.max(0,d)); } const c=v=>Math.min(23,Math.max(0,parseInt(v,10))); if(b.startHour!==undefined && !isNaN(c(b.startHour))) STATE.startHour=c(b.startHour); if(b.endHour!==undefined && !isNaN(c(b.endHour))) STATE.endHour=c(b.endHour); }
function scheduleNext(){
  let t = new Date(Date.now()+STATE.intervalMin*60000);
  if(!inWindow(t)) t = nextWindowStart(new Date());   // passou do horario: retoma na proxima abertura
  STATE.nextRun = t.toISOString();
}
async function closeBrowser(){
  try{ if(browser) await Promise.race([ browser.close(), new Promise((_,rej)=>setTimeout(()=>rej(new Error('close travou')),10000)) ]); }
  catch(e){ if(process.platform==='win32'){ try{ require('child_process').execSync('taskkill /F /IM chrome.exe',{stdio:'ignore'}); }catch(_){} } }
  browser=null; page=null; }
async function safeEvaluate(p, fn, label){
  for(let i=0;i<3;i++){
    try{ try{ await p.waitForLoadState('domcontentloaded', {timeout:8000}); }catch(_){} return await p.evaluate(fn); }
    catch(e){ console.log('safeEvaluate retry ' + (i+1) + '/3 ' + (label||'') + ': ' + e.message.slice(0,120)); if(i===2) throw e; await p.waitForTimeout(2500); }
  }
}
// Copia o perfil escolhido (ex: Profile 6, ja logado no ML) para a pasta propria do robo, 1 vez.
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
      console.log('Perfil ja em uso - Chrome aberto com esse perfil. Fechando o Chrome para liberar o perfil REAL com login Octo. Nao usa copia velha sem conta.');
      try{ require('child_process').execSync('taskkill /F /IM chrome.exe', {stdio:'ignore'}); }catch(_){}
      await new Promise(res=>setTimeout(res,3000));
      browser = await chromium.launchPersistentContext(userDataDir, { headless:false, executablePath: CHROME_EXE, args:['--no-first-run','--no-default-browser-check','--disable-blink-features=AutomationControlled', '--profile-directory=' + profileDir], viewport:{width:1280,height:900} });
    } else throw e;
  }
  const pages = browser.pages();
  page = pages[0] || await browser.newPage();
  try{ await page.bringToFront(); }catch(_){}
  try{ if(page.url()==='about:blank' || page.url()===''){ console.log('Pagina veio about:blank, navegando para Ofertas... URL atual: ' + page.url()); await page.goto('https://www.mercadolivre.com.br/ofertas', {waitUntil:'domcontentloaded', timeout:30000}); } }catch(e){ console.log('goto inicial falhou: ' + e.message.slice(0,120)); }
  try{ const u = await page.evaluate(()=>document.cookie.slice(0,80)); console.log('Cookies:', u); }catch(e){}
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
      console.log('Pagina atual apos goto: ' + p.url() + ' | titulo: ' + await p.title().catch(()=> ''));
      if(p.url() && p.url()!=='about:blank') return true;
      console.log('Ainda about:blank, tentando de novo...');
    }catch(e){ console.log('goto falhou tentativa ' + (i+1) + ': ' + e.message.slice(0,150)); await p.waitForTimeout(2000); }
  }
  console.log('ERRO: nao consegui sair do about:blank para ' + url + ' - Chrome abriu mas nao navegou');
  return false;
}
async function getFirstOfferFromOfertas(queryOverride){ if(queryOverride!==undefined) STATE.query=queryOverride; STATE.lastRun=new Date().toISOString(); scheduleNext(); log('Scan iniciado - query: '+(STATE.query||'(vazio = 1a oferta)')); await closeBrowser();
  const p = await getPage();
  const termos = String(STATE.searchTerm||'').split(',').map(t=>t.trim()).filter(Boolean);
  const termo = termos.length ? termos[(STATE.termIdx=(STATE.termIdx||0)+1) % termos.length] : '';            // busca personalizada (tem prioridade sobre o nicho)
  const nicho = termo ? '' : (STATE.query||'').trim();
  // MLB1276 = Esportes e Fitness
  let searchBase = 'https://lista.mercadolivre.com.br/' + encodeURIComponent(termo.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,''));
  const filtros = (STATE.fullOnly?'_Frete_Full':'') + (STATE.freeShipping?'_CustoFrete_Gratis':'') + (STATE.tomorrow?'_TempoFrete_DiaSeguinte':'')
    + (STATE.minDiscount>=10?'_Discount_'+STATE.minDiscount+'-100':'') + (STATE.maxPrice>0?'_PriceRange_0BRL-'+Math.round(STATE.maxPrice)+'BRL':'');
  const fim = '_NoIndex_True' + (STATE.onlyLightning?'_promotion*type_lightning':'');
  const searchUrl = termo ? searchBase+filtros+fim : 'https://www.mercadolivre.com.br/ofertas' + (nicho ? '?category=MLB1276' : '');
  // Intercalar: oferta normal -> kit -> relampago -> ... (so dentro de Ofertas; a busca personalizada nao intercala)
  const ROT_SEQ = ['normal','kit','relampago'];
  const tipo = (STATE.rotate && !termo) ? ROT_SEQ[STATE.rotIdx % ROT_SEQ.length] : '';
  STATE.isLightning = !termo && (tipo ? tipo==='relampago' : shouldDoLightning());
  if(tipo) STATE.lightningLabel = '';
  if(STATE.onlyLightning){ STATE.isLightning = true; STATE.lightningLabel = ''; }
  let somenteKit = tipo==='kit' && !STATE.onlyLightning;
  if(tipo) log('Intercalando: proximo tipo = '+tipo.toUpperCase());
  log((termo ? 'Busca: "'+termo+'"' : 'Nicho: ' + (nicho||'Todas as ofertas')) + ' | Desconto minimo: ' + STATE.minDiscount + '%' + ' | Relampagos hoje: ' + getLightningSlots().map(s=>s.label).join(', ') + ' | Ja enviados: ' + LIGHTNING.sent.length + '/3');
  if(termo){
    let digitou=false;
    try{
      await gotoWithRetry(p, 'https://www.mercadolivre.com.br/', 'Mercado Livre');
      const box=p.locator('input.nav-search-input, input[name="as_word"]').first();
      await box.fill(termo, {timeout:10000}); await box.press('Enter');
      await p.waitForURL(/lista\.mercadolivre/, {timeout:30000}); await p.waitForTimeout(3000);
      searchBase = p.url().split('#')[0].split('?')[0].replace(/_NoIndex_True.*$/,''); digitou=true; log('Busquei no ML: '+termo);
    }catch(e){ log('Campo de busca do ML nao respondeu, usando o endereco direto'); }
    await gotoWithRetry(p, searchBase+filtros+fim, 'Busca ML');
    if(!digitou) log('Busca por endereco: '+termo);
  } else await gotoWithRetry(p, searchUrl, 'Ofertas ML');
  await p.waitForTimeout(3000);
  if(nicho){
    // procura o texto em QUALQUER elemento (a lista do ML nem sempre usa link/botao), esperando ate 25s carregar
    const marcar = (alvo) => {
      const norm = t => String(t||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\(\s*[\d.]+\s*\)/g,'').replace(/\s+/g,' ').trim().toLowerCase();
      const achados = [...document.body.querySelectorAll('*')].filter(e => !['SCRIPT','STYLE','OPTION'].includes(e.tagName) && norm(e.textContent) === norm(alvo));
      if(!achados.length) return false;
      const el = achados[achados.length-1]; // o mais interno
      (el.closest('a, button, label, [role="button"], [role="link"]') || el).setAttribute('data-octo-cat','1');
      return true;
    };
    let achou = false;
    for(let t=0; t<12 && !achou; t++){
      achou = await p.evaluate(marcar, nicho).catch(()=>false);
      if(!achou){ await p.mouse.wheel(0,600).catch(()=>{}); await p.waitForTimeout(2000); }
    }
    if(!achou){
      try{ await p.screenshot({path:path.join(__dirname,'debug-categoria.png'), fullPage:true}); }catch(e){}
      throw new Error('Categoria "'+nicho+'" nao encontrada. Pagina aberta: '+p.url()+' (print em bot-afiliado/debug-categoria.png)');
    }
    const antes = p.url();
    const alvo = p.locator('[data-octo-cat]').first();
    try{ await alvo.click({timeout:5000}); }catch(e){ await alvo.evaluate(el=>el.click()); }
    await p.waitForTimeout(6000);
    if(p.url() === antes){
      try{ await p.screenshot({path:path.join(__dirname,'debug-categoria.png'), fullPage:true}); }catch(e){}
      throw new Error('Cliquei em "'+nicho+'" mas a pagina nao mudou (print em bot-afiliado/debug-categoria.png)');
    }
    log('Categoria aberta: ' + nicho + ' -> ' + p.url());
  }
  if(STATE.isLightning && !termo){
    // filtro de relampago direto na URL, mantendo a categoria
    const u = new URL(p.url()); u.hash=''; u.searchParams.set('promotion_type','lightning');
    await gotoWithRetry(p, u.toString(), 'Oferta relampago');
    await p.waitForTimeout(4000);
    if(await p.locator('a[href*="MLB"]').count() > 0) log('Filtro Oferta relampago aplicado');
    else if(STATE.onlyLightning) throw new Error('Nenhuma oferta relampago disponivel agora');
    else { STATE.isLightning = false; u.searchParams.delete('promotion_type'); await gotoWithRetry(p, u.toString(), 'Ofertas'); log('Sem oferta relampago agora - enviando oferta normal'); }
  }
  if(!termo && (STATE.freeShipping || STATE.fullOnly || STATE.maxPrice>0)){
    const fu = new URL(p.url()); fu.hash='';
    if(STATE.freeShipping) fu.searchParams.set('free_shipping','1');
    if(STATE.fullOnly) fu.searchParams.set('fulfillment','1');
    if(STATE.maxPrice>0) fu.searchParams.set('price','0.0-'+STATE.maxPrice.toFixed(1));
    if(fu.toString()!==p.url()){ await gotoWithRetry(p, fu.toString(), 'Ofertas com filtros'); await p.waitForTimeout(3000); }
    log('Filtros: '+(STATE.fullOnly?'FULL ':'')+(STATE.freeShipping?'Frete gratis ':'')+(STATE.maxPrice>0?'ate R$ '+STATE.maxPrice+' ':'')+'-> '+p.url());
  }
  if(!termo && STATE.tomorrow){
    try{ await p.getByText(/^Chegar[áa] (amanhã|em menos de 24h)/).first().click({timeout:8000}); await p.waitForTimeout(5000); log('Filtro Chegara amanha aplicado'); }
    catch(e){ throw new Error('Filtro "Chegara amanha" nao encontrado na pagina'); }
  }
  const baseUrl = p.url();
  // coleta os cards carregados na pagina (aceita MLB-123 e /p/MLB123)
  const coletar = () => p.evaluate(()=>{
    const out=[]; const seen=new Set();
    for(const a of document.querySelectorAll('a[href*="MLB"]')){
      const href=(a.href||'').split('#')[0].split('?')[0];
      const m = href.match(/MLB-?(\d{6,})/i); if(!m) continue;
      if(href.includes('/l/') || /\/(noindex|categorias)\//.test(href)) continue;
      if(!a.closest('.ui-search-result, .poly-card, li, .andes-card')) continue;
      const title=(a.getAttribute('title')||a.innerText||'').replace(/\s+/g,' ').trim().slice(0,120);
      if(title.length<8) continue;               // link so da foto: espera o link do titulo
      if(seen.has(m[1])) continue; seen.add(m[1]);
      const card = a.closest('.ui-search-result, .poly-card, li, .andes-card');
      const txt = (card.innerText||'').replace(/\s+/g,' ');
      const dm = txt.match(/(\d{1,2})\s*%\s*OFF/i);       // primeiro "xx% OFF" do card = desconto do produto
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
  // niveis de vendas: o escolhido (ex. 1000) e, se nao achar, 500 e depois 100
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
      for(let k=0;k<8;k++){ await p.mouse.wheel(0,1200).catch(()=>{}); await p.waitForTimeout(1200); }   // carrega os cards (rolagem infinita)
      console.log('Pagina:', await p.title());
      const todos = await coletar();
      for(const it of todos){ const k=productKey(it.link); if(!seen.has(k)){ seen.add(k); pool.push(it); } }
      // qualificados: desconto, nota e (se kit) titulo; depois o nivel de vendas mais alto que tenha produto novo
      items = pool.filter(it => it.disc >= STATE.minDiscount && (!soKit || /\bkit\b/i.test(it.title)) && (STATE.minRating<=0 || it.rating >= STATE.minRating));
      chosen = null;
      for(const t of tiers){ const c = items.filter(it => it.sales >= t && !isAlreadySent(it.link, it.title)); if(c.length){ chosen = { t, list: c }; break; } }
      log('Pagina '+pg+': '+todos.length+' produtos, '+items.length+(soKit?' kits':'')+' com '+STATE.minDiscount+'%+ e nota '+STATE.minRating+'+, '+(chosen ? chosen.list.length+' novos (vendas +'+chosen.t+')' : '0 novos'));
      if(chosen && (chosen.t===tiers[0] || pg>=3)) break;   // melhor nivel achado, ou nivel menor depois de 3 paginas
      if(!todos.length) break;
    }
    if(chosen){ STATE.lastTier = chosen.t; unsent = chosen.list
      .sort((a,b)=>(termo && STATE.fullOnly ? (b.full?1:0)-(a.full?1:0) : 0) || (b.badge?1:0)-(a.badge?1:0) || b.sales-a.sales); if(chosen.t!==tiers[0]) log('Nenhum produto com +'+tiers[0]+' vendidos - usei +'+chosen.t); }
  };
  await buscar(somenteKit, false);
  if(somenteKit && !unsent.length){ log('Nenhum kit novo agora - enviando oferta normal'); somenteKit=false; await buscar(false, true); }
  if(!items.length) throw new Error('Nenhuma oferta com '+STATE.minDiscount+'% de desconto, nota '+STATE.minRating+'+ e '+(tiers[tiers.length-1])+'+ vendidos'+(termo?' para "'+termo+'"':'')+' (verifiquei ate 6 paginas)');
  if(!unsent.length) throw new Error('Nenhuma oferta nova: todas ja foram enviadas nos ultimos 7 dias (verifiquei 6 paginas)');
  const pool = unsent;
  // Embaralha o pool e pega um aleatorio entre os 10 primeiros nao enviados
  const shuffled = [...pool].sort(()=>Math.random()-0.5);
  for(const first of shuffled.slice(0,8)){
  STATE.lastLink = first.link; console.log('Sorteio: ' + items.length + ' ofertas, ' + unsent.length + ' nao enviadas, sorteado: ' + (first.title||first.link));
  // Abre oferta sorteada pra pegar preco real
  await p.goto(first.link, { waitUntil:'domcontentloaded', timeout:60000 });
  await p.waitForTimeout(5000);
  const detail = await p.evaluate(()=>{
    const title = document.querySelector('h1')?.innerText||'';
    // Preco do PRODUTO PRINCIPAL, nao do primeiro da pagina (relacionados)
    // Ordem: 1) .ui-pdp-price (bloco principal) 2) .andes-money-amount--large 3) perto do h1
    // Preco ATUAL x ANTIGO: o 1o valor do bloco e o preco antigo riscado, entao separamos por tipo
    const toN = t => parseFloat(String(t||'').replace(/[^0-9,]/g,'').replace(',','.'))||0;
    const moneyTxt = m => { const f=m.querySelector('.andes-money-amount__fraction'); if(!f) return ''; const c=m.querySelector('.andes-money-amount__cents'); return f.innerText.trim()+(c?','+c.innerText.trim():''); };
    const h1 = document.querySelector('h1');
    const pdp = document.querySelector('.ui-pdp-price') || (h1 && (h1.closest('.ui-pdp-container__row')||h1.closest('div'))?.parentElement) || document;
    const isPrev = m => m.classList.contains('andes-money-amount--previous') || !!m.closest('s,del,[class*="previous"]') || /^\s*antes/i.test(m.getAttribute('aria-label')||'');
    const isOther = m => !!m.closest('[class*="installment"],[class*="subtitle"],[class*="coupon"],[class*="pill"],[class*="cashback"],[class*="payment"]') || m.classList.contains('andes-money-amount--compact') && !!m.closest('[class*="second-line"] [class*="subtitle"]');
    let all = [...pdp.querySelectorAll('.andes-money-amount')].filter(m=>m.querySelector('.andes-money-amount__fraction'));
    if(!all.length) all = [...document.querySelectorAll('.andes-money-amount')].filter(m=>m.querySelector('.andes-money-amount__fraction'));
    const prevEl = all.find(isPrev);
    const notInstall = m => !m.closest('[class*="installment"],[class*="coupon"],[class*="cashback"]');
    let cands = all.filter(m=>!isPrev(m) && !isOther(m));
    if(!cands.length) cands = all.filter(m=>!isPrev(m) && notInstall(m));      // ex.: preco principal "no Pix"
    if(!cands.length) cands = all.filter(m=>!isPrev(m));
    let priceTxt = cands.length ? moneyTxt(cands[0]) : '';
    if(!toN(priceTxt)){                                                         // ultimo recurso: meta tag do anuncio
      const mp = document.querySelector('meta[itemprop="price"]'); const v = mp ? parseFloat(mp.getAttribute('content')) : 0;
      if(v > 0) priceTxt = String(v).replace('.', ',');
    }
    let oldTxt = prevEl ? moneyTxt(prevEl).replace(/[^0-9,]/g,'') : '';
    // sanidade: preco atual nunca pode ser >= antigo; tenta outro candidato menor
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
  if(c1===null && STATE.minCommission>0){ await p.waitForTimeout(3000); try{ c1 = parseCommission(await p.evaluate(()=>document.body.innerText||'')); }catch(e){} }   // a barra de afiliado pode demorar a carregar
  const precoPag = toNum(detail.priceTxt);
  log('Candidato: '+(first.title||first.link).slice(0,70)+' | R$ '+(precoPag?fmt(precoPag):'?')+' | comissao '+(c1===null?'NAO LIDA':c1+'%'));
  if(STATE.maxPrice>0 && precoPag>STATE.maxPrice){ log('Preco R$ '+fmt(precoPag)+' > maximo R$ '+STATE.maxPrice+' - pulando'); try{ markAsSent(first.link, first.title||'', 'descartado: preco R$ '+fmt(precoPag)+' acima do maximo'); }catch(e){} continue; }
  if(lowCommission(c1)){ log('Comissao '+c1+'% < '+STATE.minCommission+'% - pulando: '+(first.title||first.link)); try{ markAsSent(first.link, first.title||'', 'descartado: comissao '+c1+'%'); }catch(e){} continue; }
  let meli = '';
  log('Gerando o link de afiliado...');
  try{ meli = await getAffiliateLinkFromML(first.link); log('Link de afiliado OK: '+meli); }
  catch(e){
    if(e.lowCommission){ log('Comissao '+e.value+'% < '+STATE.minCommission+'% - pulando: '+(first.title||first.link)); try{ markAsSent(first.link, first.title||'', 'descartado: comissao '+e.value+'%'); }catch(_){} continue; }
    if(String(e.message).includes('detached')){ page=null; meli = await getAffiliateLinkFromML(first.link); } else throw e;
  }
  console.log('Preco produto principal: ' + detail.title + ' | agora=' + detail.priceTxt + ' | antes=' + detail.oldTxt + ' | ' + detail.offTxt);
  const offNum = parseInt((detail.offTxt||'').match(/(\d+)%/)?.[1]||'0',10)||0;
  return { title: detail.title||first.title, link: first.link, priceNowNum: toNum(detail.priceTxt), priceOldNum: toNum(detail.oldTxt), discountPercent: offNum, pix: !!detail.pix, isLightning: !!STATE.isLightning, affiliateLink: meli, imageUrl: STATE.lastImage, commission: c1 };
  }
  throw new Error('Nenhuma das 8 ofertas verificadas tem comissao >= '+STATE.minCommission+'%');
}

function withTimeout(promise, ms, msg){ let t; return Promise.race([promise, new Promise((_,rej)=>{ t=setTimeout(()=>rej(new Error(msg)),ms); })]).finally(()=>clearTimeout(t)); }
async function getAffiliateLinkFromML(productLink, attempt=0){
  STATE.lastImage = '';
  try{ return await withTimeout(getAffiliateLinkFromMLInner(productLink, attempt), 120000, 'Gerar link do ML demorou mais de 2 min (travou) - veja bot-afiliado/debug-compartilhar.png'); }
  catch(e){ if(!e.lowCommission){ try{ if(page) await page.screenshot({path:path.join(__dirname,'debug-compartilhar.png')}); }catch(_){} } throw e; }
}
async function getAffiliateLinkFromMLInner(productLink, attempt=0){ if(typeof productLink==='object' && productLink){ productLink = productLink.link || productLink.url || productLink.offer?.link || productLink; } if(typeof productLink!=='string' || !productLink){ throw new Error('Link do produto vazio - scan retornou sem link'); }
  let p = await getPage();
  try{ await p.goto(productLink, { waitUntil:'domcontentloaded', timeout:60000 }); }catch(e){ console.log('goto retry, pegando aba nova...'); p = await getPage(); await p.goto(productLink, { waitUntil:'domcontentloaded', timeout:60000 }); }
  try{ await p.waitForLoadState('domcontentloaded', {timeout:10000}); }catch(e){}
  p = await getPage();
  await p.waitForTimeout(5000);
  try{ STATE.lastImage = await p.locator('meta[property="og:image"]').first().getAttribute('content',{timeout:5000}) || ''; }catch(e){ console.log('Imagem do produto nao encontrada'); }
  const shareBtn = p.locator('button:has-text("Compartilhar"), [aria-label*="Compartilhar"]');
  if(await shareBtn.count()>0){ await shareBtn.first().click(); await p.waitForTimeout(2500); }
  else {
    // Se nao achou Compartilhar, pode estar deslogado - tira print do estado
    const isLogged = await p.evaluate(()=>document.body.innerText.includes('Octo')||document.body.innerText.includes('Olá'));
    throw new Error('Botao Compartilhar nao achado. Logado como Octo? '+isLogged+' - Verifica Chrome: tem que aparecer Octo no canto superior');
  }
  await p.waitForTimeout(2000);
  try{ const cm = parseCommission(await p.evaluate(()=>document.body.innerText||'')); STATE.lastCommission = cm; if(lowCommission(cm)) throw Object.assign(new Error('COMISSAO_BAIXA: '+cm+'%'), {lowCommission:true, value:cm}); }
  catch(e){ if(e.lowCommission) throw e; }
  // Pega o link do popup Compartilhar: (1) texto/campo perto do botao, (2) captura o que o botao "Link do produto" copia, (3) clipboard
  const extractMeli = (fr)=> fr.evaluate(()=>{
    const re=/https:\/\/meli\.la\/[A-Za-z0-9_-]+/;
    for(const i of document.querySelectorAll('input,textarea')){ const m=(i.value||'').match(re); if(m) return m[0]; }
    const btn=document.querySelector('[data-testid="copy-button__label_link"]');
    let n=btn; for(let k=0;k<6&&n;k++){ n=n.parentElement; if(!n) break; const t=(n.innerText||'')+' '+[...n.querySelectorAll('input')].map(i=>i.value).join(' '); const m=t.match(re); if(m) return m[0]; }
    const m=document.body.innerText.match(re); return m?m[0]:'';
  });
  let meli='';
  try{ if(p.context) await p.context().grantPermissions(['clipboard-read','clipboard-write']); }catch(e){ console.log('grantPermissions:', String(e.message).slice(0,80)); }
  const L=(m)=>console.log('[link] '+m);
  const reMeli=/https:\/\/meli\.la\/[A-Za-z0-9_-]+/;
  L('popup aberto - procurando o link (locators)...');
  try{ const inp=p.locator('input[value*="meli.la"]').first(); if(await inp.count()>0){ const v=await inp.inputValue({timeout:4000}); const m=(v||'').match(reMeli); if(m) meli=m[0]; L('via input: '+meli); } }catch(e){ L('input falhou: '+String(e.message).slice(0,70)); }
  if(!meli){ try{ const t=p.getByText(reMeli).first(); if(await t.count()>0){ const txt=await t.innerText({timeout:4000}); const m=(txt||'').match(reMeli); if(m) meli=m[0]; L('via texto visivel: '+meli); } }catch(e){ L('texto falhou: '+String(e.message).slice(0,70)); } }
  const frames = p.frames ? p.frames() : [p];
  if(!meli){ for(const fr of frames){ try{ meli = await withTimeout(extractMeli(fr),4000,'timeout frame'); }catch(_){} if(meli) break; } }
  console.log('meli via texto:', meli);
  if(!meli){
    for(const fr of frames){ try{ await fr.evaluate(()=>{ window.__copied=''; if(!window.__hooked){ window.__hooked=true; if(navigator.clipboard&&navigator.clipboard.writeText){ const o=navigator.clipboard.writeText.bind(navigator.clipboard); navigator.clipboard.writeText=(t)=>{ window.__copied=String(t); return o(t).catch(()=>{}); }; } document.addEventListener('copy',()=>{ try{ if(!window.__copied) window.__copied=String(document.getSelection()); }catch(e){} }); } }); }catch(_){} }
    let clicked=false;
    for(const fr of frames){
      for(const sel of ['[data-testid="copy-button__label_link"]','button[aria-label="Link do produto"]','button.textfield-link__button']){
        const l=fr.locator(sel);
        if(await l.count()>0){
          try{ await l.first().click({timeout:5000}); clicked=true; console.log('Cliquei no botao copiar link do produto via', sel); }
          catch(e){ console.log('click normal falhou ('+sel+'), tentando force'); try{ await l.first().click({force:true,timeout:3000}); clicked=true; }catch(_){} }
          break;
        }
      }
      if(clicked) break;
    }
    if(!clicked){ try{ await p.getByText('Link do produto',{exact:true}).first().locator('xpath=following::button[1]').click({timeout:4000}); clicked=true; L('cliquei no 1o botao copiar depois do rotulo Link do produto'); }catch(e){ L('click por proximidade falhou: '+String(e.message).slice(0,70)); } }
    L('clicou no botao copiar? '+clicked);
    await p.waitForTimeout(1500);
    for(const fr of frames){ try{ const c=await withTimeout(fr.evaluate(()=>window.__copied||''),4000,'timeout'); const m=(c||'').match(/https?:\/\/\S+/); if(m){ meli=m[0]; break; } }catch(_){} }
    console.log('meli via captura do botao copiar:', meli);
    if(!meli){ try{ const c=await p.evaluate(()=>navigator.clipboard.readText().catch(()=>'')); const m=(c||'').match(/https?:\/\/\S+/); if(m) meli=m[0]; }catch(_){} console.log('meli via clipboard:', meli); }
    if(!meli){ for(const fr of frames){ try{ meli=await extractMeli(fr); }catch(_){} if(meli) break; } }
  }
  if(!meli){ try{ await p.screenshot({path:path.join(__dirname,'debug-compartilhar.png')}); }catch(_){} throw new Error('Popup abriu mas nao achei o link do produto (print salvo em bot-afiliado/debug-compartilhar.png)'); }
  console.log('ML afiliado:', meli);
  return meli;
}
// ---- Variacao de texto: cada envio sorteia frases diferentes (nunca repete a anterior do mesmo grupo) ----
// Para trocar ou acrescentar frases, edite so as listas abaixo. O titulo, os precos e o link nao mudam.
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
// Vantagem em kits: "Kit 10 Cuecas" -> preco por unidade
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

// Dashboard HTML
app.get('/dashboard', (req,res)=>res.redirect('/painel'));
app.get('/dashboard-antigo', (req,res)=>{
  res.send(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Painel Octo - V9</title><style>body{font-family:Arial;max-width:600px;margin:40px auto;padding:20px}input,select{width:100%;padding:10px;margin:8px 0}button{background:#3483fa;color:#fff;border:0;padding:12px 20px;border-radius:8px;cursor:pointer;font-size:16px} .card{background:#f5f5f5;padding:16px;border-radius:12px;margin-top:16px}</style></head><body>
  <h1>🛒 Painel Octo Promoções - V9</h1><p>Edita aqui, sem mexer em código. Depois clica em Salvar.</p>
  <form method="POST" action="/config">
  <label>Modo</label><select name="mode"><option value="ofertas" ${config.mode==='ofertas'?'selected':''}>Ofertas - 1a oferta da página /ofertas</option><option value="busca" ${config.mode==='busca'?'selected':''}>Busca por texto</option></select>
  <label>Texto da busca (só se modo=busca)</label><input name="query" value="${config.query||'tenis corrida'}" />
  <label>Quantas ofertas pegar</label><input name="limit" type="number" value="${config.limit}" />
  <label>Desconto mínimo % (0 = qualquer)</label><input name="minDiscount" type="number" value="${config.minDiscount}" />
  <label>ID do grupo WhatsApp</label><input name="groupId" value="${config.groupId}" />
  <button>💾 Salvar Config</button></form>
  <div class="card"><h3>Teste rápido</h3><a href="/test-offer" target="_blank"><button type="button">▶ Testar 1a Oferta Agora</button></a><p>Vai abrir o Chrome, pegar a 1a oferta de /ofertas, gerar meli.la e card local.</p></div>
  <div class="card"><h3>Config atual</h3><pre>${JSON.stringify(config,null,2)}</pre></div>
  </body></html>`);
});
app.post('/config', (req,res)=>{ config={...config, mode:req.body.mode, query:req.body.query, limit:parseInt(req.body.limit)||1, minDiscount:parseInt(req.body.minDiscount)||0, groupId:req.body.groupId}; saveConfig(); res.redirect('/dashboard'); });
app.get('/config', (req,res)=>res.json(config));
app.get('/health',(req,res)=>res.json({ok:true,version:'v25-alterna-ofertas', config}));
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
    res.json([offer]); // n8n espera array
  }catch(e){ console.error(e); res.status(500).json({error:e.message}); }
});
app.post('/convert-card', async(req,res)=>{ if(Array.isArray(req.body)) req.body=req.body[0]||{}; if(req.body && req.body.offer) req.body={...req.body.offer, ...req.body}; if(req.body && !req.body.link && req.body.url) req.body.link=req.body.url;
  try{
    const {link, title, priceNowNum, priceOldNum, discountPercent, pix, affiliateLink}=req.body||{};
    if(!(Number(priceNowNum) > 0)){ try{ markAsSent(link||'unknown', title||'', 'descartado: sem preco'); }catch(e){} log('Preco nao encontrado em: '+(title||link)+' - NAO enviada'); return res.status(422).json({ error:'Preco nao encontrado na pagina do produto - oferta descartada' }); }
    let meli = affiliateLink || ''; try{ if(!meli) meli = await getAffiliateLinkFromML(link); }catch(e){ if(String(e.message).includes('detached')){ console.log('Detached Frame, tentando de novo...'); page=null; meli = await getAffiliateLinkFromML(link); } else throw e; }
    const cardText = buildCardLocal({title, priceNowNum, priceOldNum, discountPercent, pix, isLightning: req.body.isLightning || STATE.isLightning}, meli);
    res.json({ cardText, affiliateLink: meli, title, imageUrl: STATE.lastImage });
  }catch(e){ console.error(e); res.status(500).json({error:e.message}); }
});

const DASHBOARD_HTML_FILE = path.join(__dirname, 'painel.html');
app.get('/painel', (req,res)=>{ res.setHeader('Content-Type','text/html; charset=utf-8'); res.send(fs.readFileSync(DASHBOARD_HTML_FILE,'utf8')); });
// --- Dashboard API v15 ---
app.get('/api/profiles', (req,res)=>{ res.json({ ok:true, profiles: CHROME_PROFILE_LIST.length?CHROME_PROFILE_LIST:listChromeProfiles(), selected: CHROME_PROFILE_SELECTED }); });
app.post('/api/select-profile', express.json(), (req,res)=>{ const sel = (req.body && (req.body.profile || req.body.dir)) || ''; if(!sel) return res.json({ok:false}); CHROME_PROFILE_SELECTED = sel; console.log('Perfil selecionado no painel: ' + sel); res.json({ok:true, profile: sel}); });
app.get('/api/test-chrome', async (req,res)=>{ try{ const p = await getPage(); await gotoWithRetry(p, 'https://www.mercadolivre.com.br/ofertas', 'Teste Chrome ML'); res.json({ok:true, url: p.url(), title: await p.title()}); }catch(e){ res.json({ok:false, msg:e.message}); } });
app.get('/api/status', (req,res)=>{ const now=Date.now(); const next=STATE.nextRun?new Date(STATE.nextRun).getTime():0; const remainMs=Math.max(0,next-now); const remainMin=Math.floor(remainMs/60000); const remainSec=Math.floor((remainMs%60000)/1000); res.json({ ok:true, minDiscount:STATE.minDiscount, searchTerm:STATE.searchTerm, running:RUNNING, auto:AUTO, startHour:STATE.startHour, endHour:STATE.endHour, outside:!inWindow(new Date()), robot:'online', lastRun:STATE.lastRun, nextRun:STATE.nextRun, remainMin, remainSec, remainText: remainMs>0 ? remainMin+'min '+remainSec+'s' : 'agora', lastOffer:STATE.lastOffer, intervalMin:STATE.intervalMin, query:STATE.query, groupId:STATE.groupId }); });
app.get('/api/gateway-status', async (req,res)=>{ try{ const r=await fetch('http://127.0.0.1:3000/api/status',{headers:{'X-Api-Key':GW_KEY}}); res.json({ online: r.ok, status: r.status }); }catch(e){ try{ const r2=await fetch('http://127.0.0.1:3000/'); res.json({ online: r2.ok }); }catch(e2){ res.json({ online:false }); } } });
app.get('/api/logs', (req,res)=>{ res.json({ logs: STATE.logs.slice(-100) }); });
app.get('/api/config', (req,res)=>{ res.json({ intervalMin:STATE.intervalMin, query:STATE.query, groupId:STATE.groupId }); });
app.post('/api/config', (req,res)=>{ applyHours(req.body); if(req.body.intervalMin) STATE.intervalMin=Number(req.body.intervalMin); if(req.body.query!==undefined) STATE.query=req.body.query; if(req.body.groupId) STATE.groupId=req.body.groupId; scheduleNext(); res.json({ ok:true, config:{ intervalMin:STATE.intervalMin, query:STATE.query, groupId:STATE.groupId }, nextRun:STATE.nextRun }); });
function proximoLink(loja){
  try{ const arq=path.join(__dirname,'links-'+loja+'.json'); if(!fs.existsSync(arq)) fs.writeFileSync(arq,'[]');
    return JSON.parse(fs.readFileSync(arq,'utf8')).find(i=>i.link && i.title && i.price>0 && (i.image || (loja!=='lomadee' && !i.semFoto)) && !(loja==='shopee' && i.commission>0 && i.commission<STATE.shopeeMinComm) && !isAlreadySent(i.link, i.title)) || null;
  }catch(e){ log('Erro lendo links-'+loja+'.json: '+e.message); return null; }
}
// O CSV da Shopee nao traz foto: tenta a meta og:image e depois abre a pagina no Chrome do robo
async function fotoShopee(it){
  const url = it.produto || it.link;
  try{ const r=await fetch(url,{headers:{'User-Agent':'facebookexternalhit/1.1'},signal:AbortSignal.timeout(15000)});
    const m=(await r.text()).match(/property="og:image"\s+content="([^"]*(?:susercontent|ltwebstatic)[^"]+)"/i); if(m) return m[1]; }catch(e){}
  try{ const p=await getPage(); await p.goto(url,{waitUntil:'domcontentloaded',timeout:60000}); await p.waitForTimeout(8000);
    return await p.evaluate(()=>{ const imgs=[...document.images].filter(i=>/susercontent\.com\/file\/|ltwebstatic\.com\/images/.test(i.src) && i.naturalWidth>=300).sort((a,b)=>b.naturalWidth*b.naturalHeight-a.naturalWidth*a.naturalHeight);
      return imgs.length ? imgs[0].src.replace(/@resize[^/?]*|_tn(?=$|\?)/,'') : ''; });
  }catch(e){ log('Foto Shopee: '+e.message); return ''; }
}
async function enviarLink(loja, it, res, myGen){
  let img=null;
  if(!it.image && loja!=='lomadee'){
    it.image = await fotoShopee(it) || '';
    log(it.image ? 'Foto '+loja+' encontrada' : 'Foto '+loja+' NAO encontrada: '+(it.produto||it.link));
    try{ const arq=path.join(__dirname,'links-'+loja+'.json'); const l=JSON.parse(fs.readFileSync(arq,'utf8')); const x=l.find(i=>i.link===it.link); if(x){ if(it.image) x.image=it.image; else x.semFoto=true; fs.writeFileSync(arq,JSON.stringify(l,null,2)); } }catch(e){}
    if(!it.image){ STATE.platIdx++; return res.json({ok:false, msg:'Sem foto para o produto '+loja+' - escolha a foto no cadastro'}); }
  }
  if(/^https?:/i.test(it.image)) img = await baixarImagem(it.image);
  else { try{ const b=fs.readFileSync(it.image); img={ base64:b.toString('base64'), mimetype: /\.png$/i.test(it.image)?'image/png':'image/jpeg' }; }catch(e){} }
  if(!img){ markAsSent(it.link, it.title, 'descartado: foto nao abriu'); STATE.platIdx++; return res.json({ok:false, msg:'Foto do link '+loja+' nao abriu - nao enviado'}); }
  if(myGen !== RUN_GEN) return;
  const text = buildCardLocal({title:it.title, priceNowNum:it.price, priceOldNum:it.old||0, isLightning:false}, it.link);
  const entry = markAsSent(it.link, it.title, 'enviando', {price:it.price, tipo:loja, afiliado:it.link});
  STATE.platIdx++;
  try{
    const r = await fetch('http://127.0.0.1:3000/api/sendText',{method:'POST',headers:{'Content-Type':'application/json','X-Api-Key':GW_KEY},signal:AbortSignal.timeout(120000),body:JSON.stringify({chatId:STATE.groupId, text, imageBase64:img.base64, imageMime:img.mimetype})});
    const t = await r.text(); if(!r.ok) throw new Error(t.slice(0,100));
  }catch(e){ entry.status='incerto: '+e.message+' (nao reenviado)'; saveHistory(); return res.json({ok:false, msg:'Envio '+loja+' sem confirmacao: '+e.message}); }
  entry.status='enviado'; saveHistory(); STATE.lastSendAt=Date.now(); log('ENVIADO ('+loja+'): '+it.title);
  await publicarSite({titulo:it.title, preco:it.price, preco_antigo:it.old||0, link:it.link, loja:{shopee:'Shopee',shein:'Shein',lomadee:'Lomadee'}[loja], imagem:it.image});
  return res.json({ok:true, msg:'Enviado link '+loja, title:it.title});
}
// Publica na loja (ingest.php). site-config.json: {"url":"https://.../ingest.php","chave":"<ingest_token>"}. Falha aqui nunca afeta o envio.
async function publicarSite(d){
  try{ const arq=path.join(__dirname,'site-config.json'); if(!fs.existsSync(arq)) return;
    const c=JSON.parse(fs.readFileSync(arq,'utf8').replace(/^\uFEFF/,'')); if(c.ativo===false || !c.chave || !/^https:/.test(c.url||'')) return;
    const hoje=new Date().toDateString(), dias=c.dias===undefined?7:+c.dias;
    if(dias>0 && STATE.ultimaLimpeza!==hoje){ try{ const l=await fetch(c.url.replace('ingest.php','limpar.php'),{method:'POST',headers:{'Content-Type':'application/json','X-Octo-Token':c.chave},signal:AbortSignal.timeout(20000),body:JSON.stringify({dias})});
      const t=await l.text(); if(l.ok) STATE.ultimaLimpeza=hoje; log('Limpeza da loja ('+dias+' dias): '+t.slice(0,120)); }catch(e){ log('Limpeza da loja falhou: '+e.message); } }
    const m=String(d.link).match(/MLB-?\d+/i);
    const chave=m ? m[0].toUpperCase() : require('crypto').createHash('sha1').update(String(d.link)).digest('hex');
    const imagem=/^https:/.test(d.imagem||'') ? d.imagem.replace(/\.webp(?=$|\?)/i,'.jpg') : '';
    const r=await fetch(c.url,{method:'POST',headers:{'Content-Type':'application/json','X-Octo-Token':c.chave},signal:AbortSignal.timeout(20000),body:JSON.stringify({chave, titulo:d.titulo, link:d.link, imagem, preco:d.preco})});
    log(r.ok ? 'Salvo na loja: '+d.titulo : 'Loja recusou ('+r.status+'): '+(await r.text()).slice(0,200));
  }catch(e){ log('Loja fora do ar: '+e.message); }
}
async function buscarShopee(){
  const termos=String(STATE.searchTerm||'').split(',').map(t=>t.trim()).filter(Boolean); if(!termos.length) return null;
  const termo=termos[(STATE.shopeeTermo=(STATE.shopeeTermo||0)+1) % termos.length];
  const p=await getPage();
  await p.goto('https://affiliate.shopee.com.br/offer/product_offer',{waitUntil:'domcontentloaded',timeout:60000});
  const box=p.locator('input[placeholder*="Buscar"]').first(); await box.fill(termo,{timeout:20000}); await box.press('Enter');
  try{ await p.getByRole('button',{name:'Pesquisar'}).click({timeout:5000}); }catch(e){}
  await p.waitForTimeout(6000); log('Busquei na Shopee: '+termo);
  const botoes=p.locator('button[class*="AffiliateItemCard__getlinkBtn"]'); const total=await botoes.count();
  for(let i=0;i<Math.min(total,30);i++){
    const d=await botoes.nth(i).evaluate(b=>{ let c=b; for(let k=0;k<8 && c.parentElement;k++){ c=c.parentElement; if(/comiss/i.test(c.innerText) && c.querySelector('img')) break; }
      const linhas=c.innerText.split('\n').map(x=>x.trim()).filter(Boolean);
      const img=[...c.querySelectorAll('img')].map(x=>x.src).find(s=>s.includes('susercontent'))||'';
      const fundo=[...c.querySelectorAll('[style*="susercontent"]')].map(x=>(x.style.backgroundImage.match(/url\("?([^")]+)/)||[])[1]).find(Boolean)||'';
      return { texto:c.innerText, title:linhas.filter(x=>!/OFF$|^\d+%|R\$|comiss|vendas|Obter link|Oficial|Indicado/i.test(x)).sort((a,b)=>b.length-a.length)[0]||'', image:(img||fundo).replace(/_tn(?=$|\?)|@resize[^/?]*/,'') }; });
    const pm=d.texto.match(/R\$\s*([\d.]+,\d{2})/), cm=d.texto.match(/comiss[ãa]o\s*(\d+(?:[.,]\d+)?)\s*%/i);
    const price=pm?parseFloat(pm[1].replace(/\./g,'').replace(',','.')):0, commission=cm?parseFloat(cm[1].replace(',','.')):0;
    if(!d.title || !d.image || !price || commission < STATE.shopeeMinComm) continue;
    if(STATE.maxPrice>0 && price>STATE.maxPrice) continue;
    if(isAlreadySent('shopee:'+d.title, d.title)) continue;
    await botoes.nth(i).click(); await p.waitForTimeout(4000);
    const link=await p.evaluate(()=>{ const t=[document.body.innerText, ...[...document.querySelectorAll('textarea,input')].map(e=>e.value)].join(' '); const m=t.match(/https:\/\/s\.shopee\.com\.br\/\w+/); return m?m[0]:''; });
    if(!link){ log('Shopee: nao achei o link no popup'); return null; }
    log('Shopee: '+d.title.slice(0,60)+' | R$ '+fmt(price)+' | comissao '+commission+'% | '+link);
    return { link, title:d.title, price, old:0, image:d.image, commission };
  }
  log('Shopee: nenhum produto novo nos filtros ('+total+' cards lidos)'); return null;
}
// Lomadee: busca no catalogo pela API oficial e gera o link de afiliado (precisa de products:read e shortener:write)
function tokenLomadee(){ try{ return JSON.parse(fs.readFileSync(path.join(__dirname,'lomadee-config.json'),'utf8').replace(/^\uFEFF/,'')).token||''; }catch(e){ return ''; } }
async function precoDaPagina(url){
  try{ const h=await (await fetch(url,{headers:{'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0'},signal:AbortSignal.timeout(15000)})).text();
    const m=h.match(/product:price:amount"\s+content="([\d.]+)"/i) || h.match(/"(?:lowPrice|price)"\s*:\s*"?(\d+(?:\.\d+)?)/);
    return m?parseFloat(m[1]):0; }catch(e){ return 0; }
}
async function buscarLomadee(){
  const token=tokenLomadee(); if(!token) return null;
  const api=async(rota,body)=>{ const r=await fetch('https://api.lomadee.com.br'+rota,{method:body?'POST':'GET',headers:{'x-api-key':token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(30000)});
    const t=await r.text(); if(!r.ok) throw new Error('Lomadee '+r.status+': '+t.slice(0,150)); return JSON.parse(t); };
  const termos=String(STATE.searchTerm||'').split(',').map(t=>t.trim()).filter(Boolean);
  const q=new URLSearchParams({limit:'100', isAvailable:'true'});
  if(termos.length) q.set('search', termos[(STATE.lomTermo=(STATE.lomTermo||0)+1)%termos.length]); else q.set('page', String(1+Math.floor(Math.random()*20)));
  let resp=await api('/affiliate/products?'+q);
  const paginas=Math.min(100, Math.ceil((resp.count||0)/100));
  if(!termos.length && paginas>0 && Number(q.get('page'))>paginas){ q.set('page', String(1+Math.floor(Math.random()*paginas))); resp=await api('/affiliate/products?'+q); }
  const lista=resp.data||[];
  const bons=[];
  for(const x of lista){
    const op=(x.options||[]).find(o=>o.available!==false && o.pricing&&o.pricing[0]) || (x.options||[])[0]; const pr=op&&op.pricing&&op.pricing[0];
    const image=((x.images||[])[0]||{}).url || (((op||{}).images||[])[0]||{}).url;
    if(!pr||!image||!x.url||!x.name) continue;
    const price=Number(pr.price), old=Number(pr.listPrice)>price?Number(pr.listPrice):0, off=old?Math.round(100-price/old*100):0;
    if(!(price>0) || (STATE.maxPrice>0 && price>STATE.maxPrice) || off<STATE.minDiscount || isAlreadySent(x.url,x.name)) continue;
    bons.push({org:x.organizationId, url:x.url, title:x.name.slice(0,150), price, old, image});
  }
  log('Lomadee: '+lista.length+' produtos, '+bons.length+' novos nos filtros (desconto '+STATE.minDiscount+'%+)');
  bons.sort(()=>Math.random()-0.5);
  for(const b of bons.slice(0,5)){
    const pg=await precoDaPagina(b.url);
    if(pg && Math.abs(pg-b.price)/b.price>0.15){
      if(Math.abs(pg-b.price/100)/(b.price/100)<=0.15){ b.price/=100; b.old/=100; }
      else { log('Lomadee: preco nao confere (API R$ '+fmt(b.price)+', loja R$ '+fmt(pg)+') - pulando '+b.title.slice(0,40)); continue; }
    }
    try{ const canais=await api('/affiliate/shortener/url',{organizationId:b.org, type:'Custom', url:b.url});
      const link=(canais.flatMap(c=>c.shortUrls||[]))[0];
      if(link) return {...b, link};
      log('Lomadee: sem link para '+b.title.slice(0,50)+' '+((canais[0]||{}).message||''));
    }catch(e){ log(e.message); }
  }
  return null;
}
// Divulga o site no grupo (endereco salvo em "Configurar loja"). Manda a capa do site como foto, se houver.
function configLoja(){ try{ return JSON.parse(fs.readFileSync(path.join(__dirname,'site-config.json'),'utf8').replace(/^\uFEFF/,'')); }catch(e){ return {}; } }
async function divulgarSite(){
  const c=configLoja(); if(!/^https:/.test(c.url||'')) return 'Loja nao configurada';
  if(!STATE.groupId) return 'Escolha o grupo antes';
  const site=c.url.replace(/ingest\.php.*$/,''); let img=null;
  try{ const h=await (await fetch(site,{signal:AbortSignal.timeout(15000)})).text();
    const m=h.match(/property="og:image"\s+content="([^"]+)"/i); if(m) img=await baixarImagem(new URL(m[1],site).href); }catch(e){}
  const corpo={chatId:STATE.groupId, text:(c.mensagem||'Veja todos os achados no nosso site:')+'\n\n'+site};
  if(img){ corpo.imageBase64=img.base64; corpo.imageMime=img.mimetype; }
  try{ const r=await fetch('http://127.0.0.1:3000/api/sendText',{method:'POST',headers:{'Content-Type':'application/json','X-Api-Key':GW_KEY},signal:AbortSignal.timeout(120000),body:JSON.stringify(corpo)});
    const msg=r.ok ? 'Site divulgado: '+site : 'Gateway recusou: '+(await r.text()).slice(0,120); log(msg); return msg;
  }catch(e){ log('Divulgacao falhou: '+e.message); return 'Falhou: '+e.message; }
}
app.post('/api/divulgar', async (req,res)=>res.json({msg: await divulgarSite()}));
async function runFlowHandler(req,res){
  const myGen = RUN_GEN;
  if(req.body){ applyHours(req.body); if(req.body.query!==undefined) STATE.query=req.body.query; if(req.body.intervalMin){ const n=Number(req.body.intervalMin); if(n>0) STATE.intervalMin=n; } if(req.body.groupId) STATE.groupId=req.body.groupId; }
  // v21: dashboard executa fluxo completo DIRETO, sem precisar de webhook no n8n
  // n8n continua so para automatico de 30min, nao precisa mexer nele
  STATE.lastRun=new Date().toISOString(); scheduleNext();
  log('Dashboard: executando fluxo completo direto (sem n8n)');
  try{
    // Alterna: Mercado Livre -> Shopee -> Shein (so lojas ligadas e com link ainda nao enviado)
    const ciclo = [{loja:'ml'}];
    for(const [loja,ligada] of [['shopee',STATE.shopeeOn],['shein',STATE.sheinOn],['lomadee',STATE.lomadeeOn]]){ if(!ligada) continue; const it = proximoLink(loja); if(it) ciclo.push({loja,it}); else log(loja+': sem link novo para enviar'); }
    if(STATE.shopeeBusca && String(STATE.searchTerm||'').trim()) ciclo.push({loja:'busca'});
    if(STATE.lomadeeOn && !ciclo.some(c=>c.loja==='lomadee') && tokenLomadee()) ciclo.push({loja:'lomadeeApi'});
    let vez = ciclo[STATE.platIdx % ciclo.length];
    if(vez.loja==='lomadeeApi'){
      let it=null; try{ it=await buscarLomadee(); }catch(e){ log(e.message); }
      if(myGen !== RUN_GEN) return;
      if(it) vez={loja:'lomadee', it}; else { STATE.platIdx++; vez={loja:'ml'}; }
    }
    if(vez.loja==='busca'){
      let it=null; try{ it=await buscarShopee(); }catch(e){ log('Busca Shopee falhou: '+e.message); }
      if(myGen !== RUN_GEN) return;
      if(it) vez={loja:'shopee', it}; else { STATE.platIdx++; vez={loja:'ml'}; }
    }
    if(vez.loja!=='ml') return await enviarLink(vez.loja, vez.it, res, myGen);
    let scan, scanRes={ok:true,status:200};
    try{ scan = [await getFirstOfferFromOfertas(STATE.query)]; }catch(e){ scan={error:e.message}; scanRes={ok:false,status:500}; }
    if(myGen !== RUN_GEN) return;
    log('Scan: '+(scan.title||scan.error||'ok'));
    if(!scanRes.ok) return res.json({ok:false, msg:'Scan falhou: '+(scan.error||scanRes.status)});
    const convPayload = scan.offer || (Array.isArray(scan)?scan[0]:scan) || scan; const convRes = await fetch('http://127.0.0.1:3001/convert-card',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({link: convPayload.link||convPayload.url, title: convPayload.title, priceNowNum: convPayload.priceNowNum, priceOldNum: convPayload.priceOldNum, pix: convPayload.pix, affiliateLink: convPayload.affiliateLink})});
    const conv = await convRes.json();
    log('Card: '+(conv.cardText?conv.cardText.slice(0,80):conv.error||'ok'));
    if(!convRes.ok && convRes.status!==422) try{ markAsSent(STATE.lastLink||'unknown', convPayload.title||'', 'descartado: falha no card'); }catch(e){}
    if(!convRes.ok) return res.json({ok:false, msg:'Card falhou: '+(conv.error||convRes.status)});
    if(!conv.imageUrl){ try{ markAsSent(STATE.lastLink || 'unknown', conv.title||'', 'descartado: sem imagem'); }catch(e){} log('Oferta sem imagem - NAO enviada'); return res.json({ok:false, msg:'Oferta sem imagem, nao enviei. Sera sorteada outra na proxima.'}); }
    const img = await baixarImagem(conv.imageUrl);
    if(!img){ try{ markAsSent(STATE.lastLink || 'unknown', conv.title||'', 'descartado: imagem nao baixou'); }catch(e){} log('Imagem nao baixou ('+conv.imageUrl+') - NAO enviada'); return res.json({ok:false, msg:'Nao consegui baixar a foto do produto; nao enviei. Sera sorteada outra na proxima.'}); }
    log('Imagem OK ('+Math.round(img.size/1024)+' KB, '+img.mimetype+'). Card pronto, aguardando 5s antes de enviar...'); await new Promise(r=>setTimeout(r,5000));
    if(myGen !== RUN_GEN){ log('Execucao cancelada pelo vigia - nao enviei'); return; }
    // registra ANTES de enviar: se qualquer coisa falhar no meio, este produto nunca e reenviado
    const tipoEnvio = STATE.isLightning ? 'relampago' : (/\bkit\b/i.test(conv.title||'') ? 'kit' : 'oferta');
    const entry = markAsSent(STATE.lastLink || 'unknown', conv.title||'', 'enviando', { price: convPayload.priceNowNum, tipo: tipoEnvio, afiliado: conv.affiliateLink||'' });
    const enviar = () => fetch('http://127.0.0.1:3000/api/sendText',{method:'POST',headers:{'Content-Type':'application/json','X-Api-Key':GW_KEY},signal:AbortSignal.timeout(120000),body:JSON.stringify({chatId:STATE.groupId, text:conv.cardText, imageBase64:img.base64, imageMime:img.mimetype})});
    let sendRes, sendTxt='';
    try{
      sendRes = await enviar(); sendTxt = await sendRes.text();
      if(!sendRes.ok && /detached|closed|Session|needRestart/i.test(sendTxt)){ log('Gateway reiniciando (nada foi enviado) - tentando de novo em 20s'); await new Promise(r=>setTimeout(r,20000)); sendRes = await enviar(); sendTxt = await sendRes.text(); log('Retry envio gateway: '+sendRes.status); }
    }catch(e){
      entry.status = 'incerto: '+e.message+' (nao reenviado)'; saveHistory();
      log('Envio sem resposta ('+e.message+') - a mensagem PODE ter sido entregue. NAO reenviei.');
      return res.json({ok:false, msg:'Envio sem resposta do gateway - verifique o grupo. Nao reenviei para nao duplicar.'});
    }
    log('Envio gateway: '+sendRes.status+' '+sendTxt.slice(0,200));
    if(!sendRes.ok){ entry.status = 'falha no envio (nao reenviado): '+sendTxt.slice(0,70); saveHistory(); return res.json({ok:false, msg:'Gateway falhou: '+sendTxt.slice(0,200)+' - este produto nao sera reenviado'}); }
    entry.status = 'enviado'; saveHistory();
    await publicarSite({titulo:conv.title, preco:convPayload.priceNowNum, preco_antigo:convPayload.priceOldNum||0, link:conv.affiliateLink, loja:'Mercado Livre', imagem:conv.imageUrl});
    STATE.rotIdx++; STATE.platIdx++; STATE.lastSendAt = Date.now();
    if(STATE.isLightning && STATE.lightningLabel && !LIGHTNING.sent.includes(STATE.lightningLabel)) LIGHTNING.sent.push(STATE.lightningLabel);
    log('ENVIADO: '+new Date().toLocaleTimeString('pt-BR')+' - '+(conv.title||'')+' | R$ '+fmt(convPayload.priceNowNum)+' | foto: '+(sendTxt.includes('"hasMedia":true')?'sim':'NAO CONFIRMADA'));
    STATE.lastOffer = conv.title||scan.title||'';
    return res.json({ok:true, msg:'Enviado direto pelo dashboard! Veja o grupo.', title:STATE.lastOffer});
  }catch(e){ log('Erro fluxo direto: '+e.message); return res.json({ok:false, msg:'Erro: '+e.message}); }
}
let RUNNING=false, RUN_GEN=0;
const RUN_TIMEOUT_MS = 15*60*1000;   // nenhuma execucao pode passar disso
app.get('/api/history', (req,res)=>res.json(SENT_HISTORY.slice(-200).reverse()));
app.post('/api/run-n8n', async (req,res)=>{
  if(RUNNING) return res.json({ok:false, msg:'Ja tem uma execucao em andamento - aguarde terminar'});
  RUNNING=true; const gen=++RUN_GEN; let timer; const antes=STATE.lastSendAt;
  try{
    await Promise.race([
      runFlowHandler(req,res),
      new Promise((_,rej)=>{ timer=setTimeout(()=>rej(new Error('TRAVOU: execucao passou de 15 min')), RUN_TIMEOUT_MS); })
    ]);
    const cada=parseInt(configLoja().divulgar,10)||0;
    if(cada>0 && STATE.lastSendAt!==antes){ STATE.desdeDivulgar=(STATE.desdeDivulgar||0)+1; if(STATE.desdeDivulgar>=cada){ STATE.desdeDivulgar=0; await new Promise(r=>setTimeout(r,20000)); await divulgarSite(); } }
  }catch(e){
    log('VIGIA: '+e.message+' - reiniciando o Chrome e seguindo o agendamento');
    RUN_GEN++;                       // a execucao travada, se acordar, nao envia mais nada
    await closeBrowser();
    if(!res.headersSent) res.json({ok:false, msg:'A execucao travou e foi cancelada. Tente de novo.'});
  } finally{ clearTimeout(timer); RUNNING=false; scheduleNext(); }
});

// --- Agendador interno: roda sozinho a cada STATE.intervalMin (sem n8n) ---
let AUTO = process.env.AUTO_RUN !== '0';
app.post('/api/auto', (req,res)=>{ AUTO = (req.body && req.body.on!==undefined) ? !!req.body.on : !AUTO; if(AUTO) scheduleNext(); log('Agendador automatico: '+(AUTO?'LIGADO':'PAUSADO')); res.json({ok:true, auto:AUTO, nextRun:STATE.nextRun}); });
setInterval(()=>{
  if(!AUTO || RUNNING || !STATE.nextRun) return;
  if(Date.now() >= new Date(STATE.nextRun).getTime()){
    if(!inWindow(new Date())){ scheduleNext(); log('Fora do horario ('+STATE.startHour+'h-'+STATE.endHour+'h): retoma em '+new Date(STATE.nextRun).toLocaleTimeString()); return; }
    log('Agendador: hora de rodar (a cada '+STATE.intervalMin+' min)');
    fetch('http://127.0.0.1:3001/api/run-n8n',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).catch(e=>log('Agendador falhou: '+e.message));
  }
}, 15000);
app.post('/api/run-now', async (req,res)=>{ log('Run manual - executando fluxo completo'); try{ const fwd = await fetch('http://127.0.0.1:3001/api/run-n8n',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(req.body||{})}); const j = await fwd.json(); return res.json(j); }catch(e){ return res.json({ok:false, msg:e.message}); } });
app.listen(3001, '127.0.0.1', ()=>{ console.log('ROBO v23 - painel em http://localhost:3001/painel | agendador automatico: '+(AUTO?'LIGADO':'PAUSADO')); if(AUTO){ scheduleNext(); console.log('Primeiro run automatico em ~'+STATE.intervalMin+' min (ou clique em Executar Agora)'); } });
