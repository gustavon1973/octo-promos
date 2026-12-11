@echo off
chcp 65001 >nul
cd /d %~dp0
title Octo Promocoes

rem Acha um Python que funcione com tkinter. O "python" vazio da Microsoft Store nao conta.
set "PY="
python -c "import tkinter" >nul 2>nul
if not errorlevel 1 set "PY=python"
if defined PY goto run
py -3 -c "import tkinter" >nul 2>nul
if not errorlevel 1 set "PY=py -3"
if defined PY goto run

echo.
echo  Python nao encontrado neste PC. Instalando o Python 3.12 com o winget...
echo  Se o Windows pedir permissao, clique em SIM.
echo.
winget install -e --id Python.Python.3.12 --accept-source-agreements --accept-package-agreements
echo.
echo  ============================================================
echo   Pronto. FECHE esta janela e abra o ABRIR-APP.bat de novo.
echo   O Windows precisa recarregar para enxergar o Python novo.
echo  ============================================================
pause
exit /b

:run
%PY% octo_app.py
if errorlevel 1 goto erro
exit /b

:erro
echo.
echo  O app fechou com erro. Copie o texto acima e me mande.
pause
exit /b
