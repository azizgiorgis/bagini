# Bagin

Bagin, Electron ve Chromium tabanlı bir masaüstü tarayıcısıdır. Hesap veya tarayıcı bulut eşitlemesi yoktur. Ayarlar, yer imleri, indirme kayıtları ve isteğe bağlı parola kayıtları bu bilgisayarda tutulur. Geçmiş normal kullanımda kaydedilir. Ayarlardaki geçici kayıt duraklatma anahtarı yeni geçmiş ve parola kaydını durdurur, açık site oturumlarına dokunmaz ve uygulama yeniden açıldığında kapalı başlar.

## Geliştirme ve paketleme

Node.js 22.12 veya üzeri gerekir.

```sh
npm install
npm run dev
npm run build
npm run dist
```

Paketler derleme yapılan işletim sistemi için üretilir. Windows ve macOS paketleri ilgili sistem runner'ında oluşturulur.

## Yerel veri ve güvenlik

SQLite profili Linux'ta `~/.local/share/app.bagini.browser`, macOS'ta `~/Library/Application Support/app.bagini.browser`, Windows'ta `%APPDATA%/app.bagini.browser` içindedir. Parolalar Electron `safeStorage` ile korunur. Site formundaki giriş bilgileri ancak kullanıcı Bagin'in yerel onay penceresinde kaydetmeyi seçerse kasaya yazılır. Doldurma da parola kasasındaki açık kullanıcı eylemiyle başlar.

Web siteleri sandbox ve context isolation açık `WebContentsView` içinde çalışır. Sayfalara Node.js veya Bagin IPC API'si verilmez. Form gönderimini izleyen preload bir API açmaz, yalnızca kaydetme adayı oluşturur. Onay ve origin denetimi ana süreçte yapılır.

## Dağıtım

Sürümler GitHub Releases üzerinden dağıtılır. Tanıtım ve indirme sayfası: <https://azizgiorgis.github.io/bagini/>. Bu depo uygulamanın dağıtım kaynağı olarak yönetilir.
