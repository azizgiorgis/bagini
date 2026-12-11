# Bagin

Bagin, masaüstünde Chromium kullanan, gizlilik odaklı bir tarayıcıdır. Yer imleri, ayarlar, isteğe bağlı geçmiş ve indirmeler cihazdaki SQLite veritabanında tutulur. Telemetri, bulut eşitlemesi veya arka planda otomatik güncelleme kontrolü yoktur.

## Geliştirme

Ön koşullar: Node.js 22.12+ ve npm.

```sh
npm install
npm run dev
```

Electron ikilisi eksikse `npx install-electron` komutuyla kurun. Kurulum ve paketleme:

```sh
npm run build
npm run dist
```

`npm run dist` çalıştığı işletim sistemi için Linux AppImage/deb, Windows NSIS `.exe` veya macOS `.dmg` üretir. macOS ve Windows paketleri kendi işletim sistemlerindeki runner'larda derlenmelidir.

## Veri ve güvenlik

Linux'ta profil `~/.local/share/app.bagini.browser`, macOS ve Windows'ta standart uygulama veri dizinlerinde tutulur. Profil yolu ve mevcut `persist:bagini` Chromium bölümü, önceki kurulumlardaki yerel verileri korumak için sabit bırakılmıştır.

Her uzak site ayrı `WebContentsView` içinde açılır; Node.js erişimi ve Bagin IPC köprüsü yoktur. Site pencereleri kısıtlı biçimde açılır. SQLite ve parola kasası uygulama içinde yerel kalır.

## Yayınlama

`docs/` GitHub Pages tanıtım sayfasıdır. `.github/workflows/pages.yml` `main` dalına yapılan belge gönderiminde sayfayı yayımlar. `.github/workflows/release.yml`, `package.json` değiştiğinde Linux, Windows ve macOS paketlerini oluşturup sürüm numarasından Release yayımlar. Windows paketi Windows 10 ve üzerini hedefler.

Yeni sürüm için `package.json` sürümünü artırıp `main` dalına gönderin:

```sh
npm version patch --no-git-tag-version
git add package.json package-lock.json
git commit -m "Release Bagin <version>"
git push origin main
```

Paketler imzasızdır; işletim sistemi ilk açılışta yayıncı uyarısı gösterebilir.
