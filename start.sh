#!/bin/bash
echo ""
echo "  ====================================="
echo "   📦 Stok Sayım Sistemi Başlatılıyor"
echo "  ====================================="
echo ""

# Node.js kontrol
if ! command -v node &> /dev/null; then
    echo "  HATA: Node.js bulunamadı!"
    echo "  Lütfen https://nodejs.org adresinden indirin."
    exit 1
fi

# npm install (ilk çalıştırma)
if [ ! -d "node_modules" ]; then
    echo "  Bağımlılıklar yükleniyor..."
    npm install
    echo ""
fi

node server.js
