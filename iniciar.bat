@echo off
chcp 65001 >nul
title GoLive - Compartilhamento de Tela e Audio
cd /d "%~dp0"

echo ====================================================================
echo      🚀 GoLive • Screen & Audio Live Stream
echo      Transmissao de tela e audio em tempo real sem login
echo ====================================================================
echo.
echo [1/3] Verificando dependencias...
if not exist "node_modules\express\package.json" (
  call npm install
  if errorlevel 1 (
    echo.
    echo ERRO: Nao foi possivel instalar as dependencias.
    pause
    exit /b 1
  )
)

echo [2/3] Iniciando servidor WebRTC...
set "GOLIVE_PORT=3000"
set "ENABLE_TUNNEL=false"

:: Abre o navegador automaticamente
start "" cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:3000"

echo [3/3] Abrindo http://localhost:3000
echo.
echo Dica: Você pode abrir em duas abas ou computadores diferentes para testar!
echo Pressione Ctrl + C para encerrar o servidor.
echo.
node server.js
pause
