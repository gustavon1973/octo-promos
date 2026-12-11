
# Listar grupos WhatsApp - enumerado, so grupos
Write-Host "Buscando grupos no WhatsApp..." -ForegroundColor Yellow
Write-Host "Comando: Invoke-RestMethod http://localhost:3000/api/chats -Headers @{'X-Api-Key'='octo123456'}" -ForegroundColor DarkGray
try{
  $chats = $null; for($try=1; $try -le 12; $try++){ try{ $chats = Invoke-RestMethod -Uri "http://localhost:3000/api/chats" -Headers @{"X-Api-Key"="octo123456"} -TimeoutSec 5; break }catch{ Write-Host "  Tentativa $try/12 - aguardando gateway..." -ForegroundColor DarkGray; Start-Sleep -Seconds 5 } }
  $groups = $chats | Where-Object { $_.isGroup -eq $true } | Sort-Object name
  if(-not $groups){ Write-Host "Nenhum grupo encontrado. Verifique se o gateway esta rodando e o WhatsApp conectado." -ForegroundColor Red; exit }
  Write-Host ""
  Write-Host "Grupos encontrados:" -ForegroundColor Green
  $i=1
  foreach($g in $groups){
    Write-Host ("  [{0}] {1}  ->  {2}" -f $i, $g.name, $g.id) -ForegroundColor Cyan
    $i++
  }
  Write-Host ""
  $pick = Read-Host "Digite o numero do grupo (ex: 4 para Octo Promocoes) ou cole o ID"
  if($pick -match "^\d+$" -and [int]$pick -ge 1 -and [int]$pick -le $groups.Count){
    $sel = $groups[[int]$pick-1]
    Write-Host ""
    Write-Host "Escolhido: $($sel.name)" -ForegroundColor Green
    Write-Host "ID: $($sel.id)" -ForegroundColor Yellow
    Write-Host "Copie este ID para o config.json ou para o dashboard." -ForegroundColor Cyan
    $sel.id | Set-Clipboard
    Write-Host "(ID copiado para a area de transferencia)" -ForegroundColor DarkGray
  } elseif($pick -match "@g.us"){
    Write-Host "ID: $pick" -ForegroundColor Yellow
  }
}catch{
  Write-Host "Erro: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host "Gateway rodando? Rode: node gateway.js em waha" -ForegroundColor Yellow
}
Read-Host "Aperte Enter para sair"
