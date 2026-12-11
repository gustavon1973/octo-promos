# INICIAR TUDO - Octo Promocoes v15 - Nomes ja certos, nao renomeia nada
# Robo: bot-afiliado/robot-v3.js | Gateway: waha/gateway.js
Write-Host "==============================================" -ForegroundColor Cyan
Write-Host "  OCTO PROMOCOES - INICIAR TUDO v15" -ForegroundColor Cyan
Write-Host "==============================================" -ForegroundColor Cyan
Write-Host ""
$root = $PSScriptRoot
# --- Detecta layout, sem renomear arquivos ---
# Se extraiu DENTRO de bot-afiliado, robo = $root. Senao, robo = $root\bot-afiliado
if(Test-Path "$root\robot-v3.js"){ $botDir = $root } else { $botDir = "$root\bot-afiliado" }
# Gateway SEMPRE em waha\gateway.js - prioridade para a subpasta waha, mesmo que tenha gateway.js solto em bot-afiliado
if(Test-Path "$botDir\waha\gateway.js"){ $wahaDir = "$botDir\waha" }
elseif(Test-Path "$root\waha\gateway.js"){ $wahaDir = "$root\waha" }
elseif(Test-Path "$root\gateway.js"){ $wahaDir = $root }
else { $wahaDir = "$root\waha" }
Write-Host "Pasta do robo: $botDir" -ForegroundColor Cyan
Write-Host "  Robo: $botDir\robot-v3.js" -ForegroundColor DarkGray
Write-Host "Pasta do gateway: $wahaDir" -ForegroundColor Cyan
Write-Host "  Gateway: $wahaDir\gateway.js (sempre em waha, nao em bot-afiliado)" -ForegroundColor DarkGray
if(Test-Path "$botDir\gateway.js"){ Write-Host "AVISO: tem um gateway.js solto em $botDir - vou IGNORAR ele e usar $wahaDir\gateway.js" -ForegroundColor Yellow }
if(-not (Test-Path "$wahaDir\gateway.js")){ Write-Host "ERRO: nao achei $wahaDir\gateway.js - copie o ZIP completo" -ForegroundColor Red; Read-Host "Enter para sair"; exit }
if(-not (Test-Path "$botDir\robot-v3.js")){ Write-Host "ERRO: nao achei $botDir\robot-v3.js" -ForegroundColor Red; Read-Host "Enter para sair"; exit }
# Recarrega PATH (npm apos instalar Node)
$machine = [Environment]::GetEnvironmentVariable("Path","Machine")
$userPath = [Environment]::GetEnvironmentVariable("Path","User")
$env:Path = "$machine;$userPath"
Write-Host "Pasta: $root" -ForegroundColor DarkGray
Write-Host ""
function Test-Port($port, $label){
  try{
    $c = Test-NetConnection -ComputerName localhost -Port $port -WarningAction SilentlyContinue -InformationLevel Quiet
    if($c){ Write-Host "  $label na porta $port ja esta rodando - pulando" -ForegroundColor Yellow; return $true }
  }catch{}
  Write-Host "  $label na porta $port livre - vai abrir" -ForegroundColor Green
  return $false
}
$gwRunning = Test-Port 3000 "Gateway WhatsApp"
$robotRunning = Test-Port 3001 "Robo / Dashboard"
$n8nRunning = Test-Port 5678 "n8n"
Write-Host ""
# Auto-instala whatsapp-web.js se faltar em waha (evita Cannot find module)
if(-not (Test-Path "$wahaDir\node_modules\whatsapp-web.js")){
  Write-Host "whatsapp-web.js nao achado em $wahaDir - instalando agora..." -ForegroundColor Yellow
  $npmCmd = Get-Command npm -ErrorAction SilentlyContinue
  if($npmCmd){ & $npmCmd.Source install whatsapp-web.js express qrcode-terminal --prefix "$wahaDir" } else { Write-Host "npm nao achado - rode INSTALAR.bat primeiro" -ForegroundColor Red }
}
if(-not $gwRunning){
  Write-Host "[1/3] Abrindo gateway em um terminal..." -ForegroundColor Cyan
  Write-Host "  Comando: cd $wahaDir; node gateway.js" -ForegroundColor DarkGray
  Start-Process powershell -ArgumentList "-NoExit -Command cd '$wahaDir'; Write-Host 'GATEWAY - Octo Promocoes'; node gateway.js"
  Start-Sleep -Seconds 2
}
if(-not $robotRunning){
  Write-Host "[2/3] Abrindo robo em outro terminal..." -ForegroundColor Cyan
  Write-Host "  Comando: cd $botDir; node robot-v3.js" -ForegroundColor DarkGray
  Start-Process powershell -ArgumentList "-NoExit -Command cd '$botDir'; Write-Host 'ROBO - Octo Promocoes'; node robot-v3.js"
  Start-Sleep -Seconds 2
}
if((-not $n8nRunning) -and ($env:USAR_N8N -eq '1')){  # n8n e opcional: so abre com USAR_N8N=1
  Write-Host "[3/3] Abrindo n8n em outro terminal..." -ForegroundColor Cyan
  Write-Host "  Comando: n8n start" -ForegroundColor DarkGray
  Start-Process powershell -ArgumentList "-NoExit -Command Write-Host 'N8N - Octo Promocoes'; n8n start"
  Start-Sleep -Seconds 3
}
Write-Host ""
Write-Host "Abrindo dashboard: http://localhost:3001/painel" -ForegroundColor Cyan
Start-Process "http://localhost:3001/painel"
Write-Host ""
Write-Host "PRONTO!" -ForegroundColor Green
Write-Host "  Terminal 1: Gateway - $wahaDir\gateway.js - http://localhost:3000" -ForegroundColor Cyan
Write-Host "  Terminal 2: Robo - $botDir\robot-v3.js - http://localhost:3001/painel" -ForegroundColor Cyan
Write-Host "  Terminal 3: n8n - http://localhost:5678 (criar conta de dono 1 vez, se for primeira vez)" -ForegroundColor Cyan
Write-Host "  Deixe os 3 terminais abertos." -ForegroundColor Yellow
Read-Host "Aperte Enter para sair (os terminais continuam abertos)"
