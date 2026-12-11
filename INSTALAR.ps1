
# Octo Promocoes - Instalador v9
Write-Host "==============================================" -ForegroundColor Cyan
Write-Host "  OCTO PROMOCOES - INSTALADOR AUTOMATICO v9" -ForegroundColor Cyan
Write-Host "==============================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "O que este instalador vai procurar:" -ForegroundColor Yellow
Write-Host "  - node.exe"
Write-Host "  - npm.cmd"
Write-Host "  - n8n.cmd"
Write-Host "  - chrome.exe"
Write-Host "  - playwright, express, whatsapp-web.js, qrcode-terminal"
Write-Host ""
# Garante pastas - se rodar so o PS1 solto, cria as pastas
$root = $PSScriptRoot

# --- Detecta layout: se extraiu DENTRO de bot-afiliado, nao cria bot-afiliado/bot-afiliado ---
if(Test-Path "$root\robot-v3.js"){
  $botDir = $root
  Write-Host "Detectado: voce extraiu dentro de bot-afiliado - usando $root como pasta do robo (sem criar subpasta duplicada)" -ForegroundColor Yellow
} else {
  $botDir = "$botDir"
}
if(Test-Path "$root\gateway.js"){
  $wahaDir = $root
} elseif(Test-Path "$wahaDir\gateway.js"){
  $wahaDir = "$wahaDir"
} else {
  $wahaDir = "$wahaDir"
}
Write-Host "Pasta do robo: $botDir" -ForegroundColor Cyan
Write-Host "Pasta do gateway: $wahaDir" -ForegroundColor Cyan


function Refresh-Path {
  Write-Host "Recarregando PATH (Node acabou de instalar, senao npm nao aparece)..." -ForegroundColor Yellow
  $machine = [Environment]::GetEnvironmentVariable("Path","Machine")
  $user = [Environment]::GetEnvironmentVariable("Path","User")
  $env:Path = "$machine;$user"
  foreach($c in @("$env:ProgramFiles\nodejs", "$env:LOCALAPPDATA\Programs\nodejs", "$env:APPDATA\npm")){ if(Test-Path $c -and $env:Path -notlike "*$c*"){ $env:Path = "$env:Path;$c" } }
  $n = Get-Command npm -ErrorAction SilentlyContinue
  if($n){ Write-Host "npm ACHADO agora: $($n.Source) - $(npm --version)" -ForegroundColor Green } else { Write-Host "npm ainda NAO ACHADO" -ForegroundColor Red }
}
function Get-NpmPath { $c = Get-Command npm -ErrorAction SilentlyContinue; if($c){ return $c.Source }; foreach($p in @("$env:ProgramFiles\nodejs\npm.cmd","$env:APPDATA\npm\npm.cmd")){ if(Test-Path $p){ return $p } }; return "npm" }
function Get-NpxPath { $c = Get-Command npx -ErrorAction SilentlyContinue; if($c){ return $c.Source }; foreach($p in @("$env:ProgramFiles\nodejs\npx.cmd","$env:APPDATA\npm\npx.cmd")){ if(Test-Path $p){ return $p } }; return "npx" }
$npmExe = Get-NpmPath
$npxExe = Get-NpxPath

if(-not (Test-Path "$botDir")){ New-Item -ItemType Directory -Path "$botDir" | Out-Null; Write-Host "Criando pasta bot-afiliado em $botDir" }
if(-not (Test-Path "$wahaDir")){ New-Item -ItemType Directory -Path "$wahaDir" | Out-Null; Write-Host "Criando pasta waha em $wahaDir" }
if(-not (Test-Path "$botDir\robot-v3.js")){ Write-Host "AVISO: robot-v3.js nao encontrado em $botDir - copie os arquivos do ZIP completo para esta pasta" -ForegroundColor Red }
if(-not (Test-Path "$wahaDir\gateway.js")){ Write-Host "AVISO: gateway.js nao encontrado em $wahaDir - copie os arquivos do ZIP completo para esta pasta" -ForegroundColor Red }
Write-Host "Limpando duplicatas *_1.* de extracoes anteriores..." -ForegroundColor Yellow
Get-ChildItem -Recurse -Filter "*_1.*" | ForEach-Object { Write-Host "  Apagando duplicata: $($_.FullName)" -ForegroundColor DarkGray; Remove-Item $_.FullName -Force }
Write-Host "1. Procurando por cada item..." -ForegroundColor Yellow
Write-Host "----------------------------------------------"
function Test-Item($label, $exe, $verArgs, $extraPaths){
  Write-Host "Procurando por $label ($exe)..." -NoNewline
  $found = Get-Command $exe -ErrorAction SilentlyContinue
  if(-not $found -and $extraPaths){
    foreach($pp in $extraPaths){ if(Test-Path $pp){ Write-Host " ACHADO em $pp" -ForegroundColor Green; return $true } }
  }
  if($found){
    $ver = ""
    try{ $ver = & $exe $verArgs }catch{ $ver = "" }
    Write-Host " ACHADO - $ver - caminho: $($found.Source)" -ForegroundColor Green
    return $true
  } else {
    Write-Host " NAO ACHADO" -ForegroundColor Red
    return $false
  }
}
$hasNode = Test-Item "Node.js" "node" "--version" @()
$hasNpm = Test-Item "NPM" "npm" "--version" @()
$hasN8n = Test-Item "n8n" "n8n" "--version" @()
$chromePaths = @("$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe", "C:\Program Files\Google\Chrome\Application\chrome.exe", "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe")
$hasChrome = Test-Item "Google Chrome" "chrome" "--version" $chromePaths
Write-Host ""
Write-Host "Procurando por bibliotecas..." -ForegroundColor Yellow
foreach($lib in @("playwright","express","whatsapp-web.js","qrcode-terminal")){
  $f1 = Test-Path "$botDir\node_modules\$lib"
  $f2 = Test-Path "$wahaDir\node_modules\$lib"
  if($f1 -or $f2){ Write-Host "  $lib - ACHADO" -ForegroundColor Green } else { Write-Host "  $lib - NAO ACHADO" -ForegroundColor Red }
}
Write-Host "----------------------------------------------"
$ans = Read-Host "Instalar o que falta automaticamente? [S/n]"
if($ans -ne "n" -and $ans -ne "N"){
  if(-not $hasNode){ Write-Host "Instalando node.exe..." -ForegroundColor Yellow; winget install OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements; Refresh-Path; $npmExe = Get-NpmPath; $npxExe = Get-NpxPath }
  if(-not $hasN8n){ Write-Host "Instalando n8n..." -ForegroundColor Yellow; & $npmExe install -g n8n }
  if(-not $hasChrome){ Write-Host "Instalando chrome.exe..." -ForegroundColor Yellow; winget install Google.Chrome --accept-source-agreements --accept-package-agreements }
}
Write-Host ""
if(-not (Get-Command npm -ErrorAction SilentlyContinue)){ Refresh-Path; $npmExe = Get-NpmPath; $npxExe = Get-NpxPath }
Write-Host "Usando npm em: $npmExe" -ForegroundColor Cyan
Write-Host "Usando npx em: $npxExe" -ForegroundColor Cyan
Write-Host "2. Instalando dependencias..." -ForegroundColor Yellow
$env:PUPPETEER_SKIP_DOWNLOAD = "1"
$env:PUPPETEER_SKIP_CHROMIUM_DOWNLOAD = "1"
Write-Host "Instalando playwright..." -ForegroundColor Cyan
Write-Host "  Comando: & $npmExe install playwright --prefix $botDir" -ForegroundColor DarkGray
& $npmExe install playwright --prefix "$botDir"
Write-Host "Instalando express (robo)..." -ForegroundColor Cyan
& $npmExe install express --prefix "$botDir"
Write-Host "Instalando dotenv (robo)..." -ForegroundColor Cyan
& $npmExe install dotenv --prefix "$botDir"
Write-Host "Instalando playwright chromium (navegador do robo)..." -ForegroundColor Cyan
& $npxExe --prefix "$botDir" playwright install chromium
Write-Host "Instalando gateway (whatsapp-web.js)..." -ForegroundColor Cyan
Write-Host "  Comando: & $npmExe install whatsapp-web.js --prefix $wahaDir (pulando download do Chrome do puppeteer, usa Chrome do sistema)" -ForegroundColor DarkGray
& $npmExe install whatsapp-web.js --prefix "$wahaDir"
Write-Host "Instalando express (gateway)..." -ForegroundColor Cyan
& $npmExe install express --prefix "$wahaDir"
Write-Host "Instalando qrcode-terminal (QR do WhatsApp)..." -ForegroundColor Cyan
& $npmExe install qrcode-terminal --prefix "$wahaDir"

Write-Host ""
Write-Host "Verificando dependencias instaladas..." -ForegroundColor Yellow
foreach($check in @("$botDir\\node_modules\\playwright", "$botDir\\node_modules\\express", "$botDir\\node_modules\\dotenv", "$wahaDir\\node_modules\\whatsapp-web.js", "$wahaDir\\node_modules\\qrcode-terminal")){
  if(Test-Path $check){ Write-Host "  OK: $check" -ForegroundColor Green } else { Write-Host "  FALTA: $check - vou tentar instalar de novo" -ForegroundColor Red }
}
Write-Host "Dependencias instaladas em:" -ForegroundColor Green
Write-Host "  $botDir\node_modules"
Write-Host "  $wahaDir\node_modules"
Write-Host ""
Write-Host "Abrindo gateway primeiro para listar grupos..." -ForegroundColor Yellow
Start-Process powershell -ArgumentList "-NoExit -Command cd '$wahaDir'; node gateway.js"
Start-Sleep -Seconds 8
Write-Host "3. Encontrando ID do grupo WhatsApp..." -ForegroundColor Yellow
Write-Host "Esperando gateway conectar (escaneie o QR se aparecer no terminal do gateway)..." -ForegroundColor Cyan
Write-Host "Comando usado: Invoke-RestMethod http://localhost:3000/api/chats -Headers @{X-Api-Key=octo123456}" -ForegroundColor DarkGray
$group = ""
try{
  Write-Host "Verificando se gateway subiu na porta 3000..." -ForegroundColor Cyan
  $portOk = $false; for($pt=1; $pt -le 6; $pt++){ try{ $tc = Test-NetConnection -ComputerName localhost -Port 3000 -WarningAction SilentlyContinue -InformationLevel Quiet; if($tc){ $portOk=$true; break } }catch{}; Write-Host "  Porta 3000 ainda fechada ($pt/6) - olhe o terminal do GATEWAY, pode ter erro (ex: Cannot find module)" -ForegroundColor DarkGray; Start-Sleep -Seconds 5 }
  if(-not $portOk){ Write-Host "GATEWAY NAO SUBIU na porta 3000. Nao adianta listar grupos." -ForegroundColor Red; Write-Host "  1. Olhe o terminal do GATEWAY - qual erro apareceu?" -ForegroundColor Yellow; Write-Host "  2. O gateway.js fica em $wahaDir, NAO em $botDir" -ForegroundColor Yellow; Write-Host "  3. Rode: cd $wahaDir; node gateway.js" -ForegroundColor Yellow; Write-Host "  4. Depois rode LISTAR-GRUPOS.bat" -ForegroundColor Yellow }
  Write-Host "Aguardando gateway responder (ate 60s)..." -ForegroundColor Cyan
  $chats = $null; for($try=1; $try -le 12; $try++){ try{ $chats = Invoke-RestMethod -Uri "http://localhost:3000/api/chats" -Headers @{"X-Api-Key"="octo123456"} -TimeoutSec 5; break }catch{ Write-Host "  Tentativa $try/12 - gateway ainda subindo..." -ForegroundColor DarkGray; Start-Sleep -Seconds 5 } }
  if(-not $chats){ Write-Host "Gateway nao respondeu - use LISTAR-GRUPOS.bat depois" -ForegroundColor Yellow }
  $groups = $chats | Where-Object { $_.isGroup -eq $true }
  if($groups){
    Write-Host ""
    Write-Host "Grupos encontrados no seu WhatsApp:" -ForegroundColor Green
    $i=1
    foreach($g in $groups){ Write-Host "  [$i] $($g.name)  ->  $($g.id)" -ForegroundColor Cyan; $i++ }
    Write-Host ""
    $pick = Read-Host "Digite o numero do grupo de destino (ex: 1) ou cole o ID direto"
    if($pick -match "^\d+$" -and [int]$pick -ge 1 -and [int]$pick -le $groups.Count){ $group = $groups[[int]$pick-1].id; Write-Host "Escolhido: $($groups[[int]$pick-1].name) -> $group" -ForegroundColor Green }
    elseif($pick -match "@g.us"){ $group = $pick }
    else { Write-Host "Nao entendi, vou usar o padrao." -ForegroundColor Yellow }
  } else {
    Write-Host "Nenhum grupo listado - gateway ainda conectando." -ForegroundColor Yellow
  }
}catch{
  Write-Host "Nao consegui listar grupos agora. Manual depois:" -ForegroundColor Yellow
  Write-Host "Invoke-RestMethod -Uri http://localhost:3000/api/chats -Headers @{'X-Api-Key'='octo123456'} | Where-Object isGroup | Format-Table name, id" -ForegroundColor DarkGray
}
Write-Host "3b. Configuracao..." -ForegroundColor Yellow
if([string]::IsNullOrWhiteSpace($group)){ $group = Read-Host "ID do grupo WhatsApp de destino (Enter = 120363431982570926@g.us)" }
if([string]::IsNullOrWhiteSpace($group)){ $group="120363431982570926@g.us" }
$query = Read-Host "Query / Nicho inicial (Enter = vazio = alterna Ofertas / Relampago)"
$interval = Read-Host "Intervalo em minutos (Enter = 30)"
if([string]::IsNullOrWhiteSpace($interval)){ $interval="30" }
$config = @{ mode="ofertas"; limit=1; minDiscount=0; groupId=$group; autoSend=$false; query=$query; intervalMin=[int]$interval } | ConvertTo-Json
$config | Out-File -Encoding utf8 "$botDir\config.json"
Write-Host "Config salva em $botDir\config.json : $config" -ForegroundColor Green
Write-Host ""
Write-Host "4. Abrindo terminais..." -ForegroundColor Yellow
Write-Host "Gateway ja aberto no passo 3 (para listar grupos)" -ForegroundColor Cyan
Write-Host "Abrindo robo: node robot-v3.js em $botDir" -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit -Command cd '$botDir'; node robot-v3.js"
Start-Sleep -Seconds 2
Write-Host "Abrindo n8n: n8n start" -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit -Command n8n start"
Start-Sleep -Seconds 3
Write-Host "Abrindo dashboard: http://localhost:3001/painel" -ForegroundColor Cyan
Start-Process "http://localhost:3001/painel"
Write-Host "PRONTO! Deixe os 3 terminais abertos." -ForegroundColor Green
Read-Host "Aperte Enter para sair"