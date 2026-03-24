# 📦 Stok Sayım Sistemi

Yerel ağda çalışan, çoklu kullanıcı destekli, kamera ile barkod okuyabilen web tabanlı stok sayım sistemi.

---

## 🚀 Kurulum (1 Seferlik)

### Gereksinimler
- [Node.js](https://nodejs.org) (v16 veya üzeri)

### Adımlar

```bash
# 1. Klasöre girin
cd stok-sayim

# 2. Bağımlılıkları yükleyin
npm install

# 3. Başlatın
node server.js
```

**Windows için:** `start.bat` dosyasını çift tıklayın  
**Mac/Linux için:** `./start.sh` çalıştırın

---

## 📱 Cihazlardan Bağlanma

Sunucu başladığında terminalde şu şekilde bir çıktı görürsünüz:

```
╔══════════════════════════════════════════════╗
║      📦  STOK SAYIM SİSTEMİ HAZIR           ║
╠══════════════════════════════════════════════╣
║  💻 Bu bilgisayar : https://localhost:3000   ║
║  📱 Diğer cihazlar: https://192.168.1.X:3000 ║
╚══════════════════════════════════════════════╝
```

**Android / Windows:** Tarayıcıda `https://192.168.1.X:3000` adresini açın.  
Güvenlik uyarısı çıkarsa **"Gelişmiş → Siteye Devam Et"** tıklayın.

---

## 🍎 iOS iPhone/iPad (Önemli!)

iOS Safari, kamera için HTTPS + güvenilir sertifika ister.  
**Bir kez** sertifika yüklemeniz gerekir:

1. iPhone'da **Safari** ile şu adresi açın:
   ```
   https://192.168.1.X:3000/cert.pem
   ```
2. **"İzin Ver"** deyin → Profil indirildi bildirimi gelir
3. **Ayarlar → İndirilen Profil → Yükle** (sağ üst)
4. Şifre girmeniz istenebilir
5. **Ayarlar → Genel → Hakkında → Sertifika Güven Ayarları**
6. "stok-sayim.local" yanındaki anahtarı **AÇ** (etkinleştir)
7. Artık `https://192.168.1.X:3000` adresini açabilirsiniz ✅

> Bu işlem sadece bir kez yapılır. Sertifika 10 yıl geçerlidir.

---

## 🔑 Varsayılan Giriş

| Kullanıcı | Şifre    | Yetki     |
|-----------|----------|-----------|
| admin     | admin123 | Yönetici  |

> **İlk kurulumda admin şifresini değiştirin!**  
> `users.json` dosyasını düzenleyerek veya uygulama içinden yeni kullanıcı ekleyip admin'i silebilirsiniz.

---

## 📂 Dosya Yapısı

```
stok-sayim/
├── server.js          # Ana sunucu
├── public/
│   └── index.html     # Web arayüzü
├── stock.json         # Stok verisi (otomatik oluşur)
├── users.json         # Kullanıcılar (otomatik oluşur)
├── cert.pem           # SSL sertifikası (otomatik oluşur)
├── key.pem            # SSL anahtarı (otomatik oluşur)
├── start.bat          # Windows başlatıcı
└── start.sh           # Mac/Linux başlatıcı
```

---

## 💡 Özellikler

- 📷 **Kamera ile barkod tarama** – EAN-8, EAN-13, Code-128, QR ve daha fazlası
- 👥 **Çoklu kullanıcı** – Aynı anda birden fazla kişi bağlanabilir
- 🔄 **Gerçek zamanlı senkronizasyon** – Bir kullanıcının okuması anında diğerlerine yansır
- ➕ **Toplama mantığı** – Aynı barkod farklı kullanıcılarca okutulunca adetler toplanır
- ✏️ **Inline düzenleme** – Ürün adına veya adete tıklayarak düzenleyin
- 📥 **Excel export** – Tüm stok + özet sayfasıyla birlikte
- 💾 **Kalıcı kayıt** – Sunucu kapatılsa bile `stock.json` korunur
- 🔊 **Ses + titreşim** – Başarılı okutmada geri bildirim

---

## ⚙️ Port Değiştirme

`server.js` içinde:
```javascript
const PORT = 3000;       // HTTPS portu
const HTTP_PORT = 3080;  // HTTP → HTTPS yönlendirme portu
```

---

## 🛡 Güvenlik Notu

Bu sistem **yalnızca yerel ağ** kullanımı içindir.  
İnternet üzerinden erişime açmayın.
