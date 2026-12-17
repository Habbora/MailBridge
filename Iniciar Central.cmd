@echo off
cd /d "%~dp0"
bun scripts/config.ts || goto erro
docker compose -f compose.central.yaml up -d --build --wait || goto erro
echo http://127.0.0.1:8787
echo Token administrativo em dados/admin
pause
exit /b 0
:erro
echo Confira o Docker Desktop e a configuracao do projeto.
pause
exit /b 1
