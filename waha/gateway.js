// gateway-v2.js - Sem Docker, usa seu Chrome já instalado, sem baixar outro Chrome
// npm i whatsapp-web.js express qrcode-terminal
// node gateway-v2.js

const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const express = require('express');
const app = express();
app.use((req,res,next)=>{ res.header('Access-Control-Allow-Origin','*'); res.header('Access-Control-Allow-Headers','Content-Type, X-Api-Key, Authorization'); res.header('Access-Control-Allow-Methods','GET,POST,PUT,DELETE,OPTIONS'); if(req.method==='OPTIONS') return res.sendStatus(200); next(); });
app.use(express.json());

const API_KEY = process.env.API_KEY || 'octo123456';
const fsx = require('fs');
const CHROME_PATH = process.env.CHROME_PATH || ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'].find(f=>fsx.existsSync(f)) || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const client = new Client({
  authStrategy: new LocalAuth({ dataPath: './wweb-session' }),
  puppeteer: {
    headless: true,
    executablePath: CHROME_PATH, // usa seu Chrome, não baixa outro
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-gpu']
  }
});

// Matriz do QR em texto (linhas de 0/1 separadas por |). O app Python desenha um QR grande a partir disso.
function qrMatrix(text){
  const QRCodeLib = require('qrcode-terminal/vendor/QRCode');
  const QRErrorCorrectLevel = require('qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel');
  const q = new QRCodeLib(-1, QRErrorCorrectLevel.L); q.addData(text); q.make();
  const n = q.getModuleCount(), rows = [];
  for(let r=0;r<n;r++){ let s=''; for(let c=0;c<n;c++) s += q.modules[r][c] ? '1' : '0'; rows.push(s); }
  return rows.join('|');
}
client.on('qr', (qr) => {
  console.log('=== ESCANEIA ESSE QR NO WHATSAPP ===');
  if(process.env.OCTO_APP === '1'){
    // Rodando dentro do app Python: manda a matriz (o app mostra o QR grande num painel proprio)
    try{ console.log('QR_MATRIX:' + qrMatrix(qr)); return; }
    catch(e){ console.log('Nao consegui gerar QR para o app (' + e.message + ') - usando QR de texto abaixo'); }
  }
  qrcode.generate(qr, { small: true });
});
client.on('ready', () => console.log('✅ GATEWAY PRONTO - WORKING'));
client.on('authenticated', () => console.log('✅ Autenticado'));
client.on('auth_failure', (m) => console.log('❌ Falha auth', m));

client.on('message', async (msg) => {
  console.log(`Mensagem de ${msg.from}: ${msg.body}`);
  try {
    await fetch('http://127.0.0.1:5678/webhook/waha-ml', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'message', payload: { from: msg.from, body: msg.body, fromMe: msg.fromMe } })
    });
  } catch(e){ console.log('n8n ainda não está ouvindo, tudo bem'); }
});

let isRestarting=false;
async function restartClient(){
  if(isRestarting) return; isRestarting=true;
  console.log('Gateway detached - reiniciando Chrome do WhatsApp...');
  try{ await client.destroy(); }catch(e){}
  try{ await client.initialize(); console.log('Gateway reiniciado, aguarde QR se pedir'); }catch(e){ console.log('Falha restart', e.message); }
  setTimeout(()=>{ isRestarting=false; }, 10000);
}
app.post('/api/sendText', async (req, res) => {
  if(req.headers['x-api-key'] !== API_KEY) return res.status(401).json({ error: 'API Key errada' });
  const { chatId, text, imageUrl } = req.body;
  try {
    if(imageUrl){
      // envia a foto com o card como legenda: a mensagem so sai com a imagem ja baixada
      const media = await MessageMedia.fromUrl(imageUrl.replace(/\.webp(?=$|\?)/, '.jpg'), { unsafeMime: true });
      if(!/^image\/(jpe?g|png)/.test(media.mimetype||'')) throw new Error('Imagem invalida: ' + media.mimetype);
      await client.sendMessage(chatId, media, { caption: text });
    } else await client.sendMessage(chatId, text);
    return res.json({ ok: true });
  }
  catch(e){
    console.log('Send falhou:', e.message);
    if(e.message.includes('detached') || e.message.includes('closed') || e.message.includes('Session')){
      await restartClient();
      return res.status(500).json({ error: e.message, needRestart:true, msg:'Gateway reiniciando, tente de novo em 15s' });
    }
    return res.status(500).json({ error: e.message });
  }
});
app.post('/api/restart', async (req,res)=>{ await restartClient(); res.json({ok:true, msg:'Reiniciando gateway'}); });

app.get('/api/status', (req,res)=>{ res.json({ ok:true, status: client && client.info ? 'WORKING' : 'STARTING', online:true }); });
// Le so id e nome direto do WhatsApp Web (getChats carrega todas as conversas e e lento)
let groupsCache = [];
async function listGroups(){
  let list = [];
  try{
    list = await client.pupPage.evaluate(() => window.require('WAWebCollections').Chat.getModelsArray()
      .filter(c => c.id.server === 'g.us')
      .map(c => ({ id: c.id._serialized, name: c.formattedTitle || c.name || c.id._serialized })));
  }catch(e){ console.log('Leitura rapida de grupos falhou:', e.message); }
  if(!list.length) list = (await client.getChats()).filter(c=>c.isGroup).map(c => ({ id: c.id._serialized, name: c.name || c.id._serialized }));
  if(list.length) groupsCache = list;
  return groupsCache;
}
app.get('/api/groups', async (req, res) => {
  if(req.headers['x-api-key'] !== API_KEY) return res.status(401).json({ error: 'API Key errada' });
  try{ res.json(await listGroups()); }catch(e){ if(groupsCache.length) return res.json(groupsCache); res.status(500).json({error:e.message}); }
});
app.get('/api/chats', async (req, res) => {
  if(req.headers['x-api-key'] !== API_KEY) return res.status(401).json({ error: 'API Key errada' });
  const chats = await client.getChats();
  res.json(chats.map(c => ({ id: c.id._serialized, name: c.name, isGroup: c.isGroup })));
});
app.get('/health', (req,res)=>res.json({ ok: true, gateway: 'whatsapp-web.js sem docker - usando Chrome do sistema' }));

client.initialize();
app.listen(3000, '127.0.0.1', ()=>console.log('Gateway em http://127.0.0.1:3000 (somente esta maquina)'));
