@echo off
echo Limpando duplicatas *_1.* *_2.* etc...
cd /d %~dp0
del /q *_1.* *_2.* *_3.* *_4.* *_5.* *_6.* *_7.* 2>nul
del /q bot-afiliado\*_1.* bot-afiliado\*_2.* 2>nul
del /q waha\*_1.* waha\*_2.* 2>nul
rmdir /s /q bot-afiliado\bot-afiliado 2>nul
rmdir /s /q __pycache__ 2>nul
rmdir /s /q bot-afiliado\__pycache__ 2>nul
echo Limpo. Agora extraia o ZIP v22 numa pasta NOVA, nunca por cima.
pause
