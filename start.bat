@echo off
chcp 65001 > nul
title Stok Sayim Sistemi
color 0B
echo.
echo  =====================================
echo   Stok Sayim Sistemi Baslatiliyor...
echo  =====================================
echo.

REM Node.js kontrol
node -v > nul 2>&1
if errorlevel 1 (
    echo  HATA: Node.js bulunamadi!
    echo  Lutfen https://nodejs.org adresinden indirin.
    echo.
    pause
    exit /b 1
)

REM npm install (ilk calistirilma)
if not exist "node_modules" (
    echo  Bagimliliklar yukleniyor, lutfen bekleyin...
    npm install
    echo.
)

REM Sunucuyu baslat
node server.js
pause
