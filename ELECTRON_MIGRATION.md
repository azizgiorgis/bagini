# Bagin Electron geçişi

## Hedef mimari

- `BrowserWindow`: React tab/URL/ayar şeridini ve yalnızca yerel arayüzü taşır.
- `WebContentsView`: Her uzak siteyi ayrı Chromium web içeriğinde gösterir. Tüm sekmeler `persist:bagini` adlı aynı yerel Electron oturumunu kullanır.
- `preload.ts`: UI için sınırlı `invoke` ve event API'si sunar. Uzak site WebContentsView'lerinde preload, Node entegrasyonu veya Bagin IPC köprüsü yoktur.
- `main.ts`: Sekmeleri, navigasyon/pop-up politikasını, pencere boyutlarını ve izin verilen IPC komutlarını yönetir.
- `database.ts`: SQLite'ı Electron'un `userData` konumunda açar. Linux'ta `~/.local/share/app.bagini.browser`, macOS'ta `~/Library/Application Support/app.bagini.browser`, Windows'ta `%APPDATA%/app.bagini.browser` kullanılır.

Electron güncelleme kontrolü veya telemetri kodu eklenmedi. Chromium'un arka plan ağı, komponent güncellemesi, domain reliability, sync ve hyperlink ping davranışları kapalıdır. Üretim UI'sı yerel `dist/` dosyalarından yüklenir; ağ bağlantısı kullanıcının açtığı web siteleri içindir.

## Tauri'den taşınacaklar

- `src/App.tsx`, `src/components/Icon.tsx`, `src/styles.css`, `src/assets/`: React UI, simgeler, minimalist tek satır başlık ve paneller.
- `src-tauri/src/db.rs`: SQLite tabloları, ayar varsayılanları, yer imleri, geçmiş, indirmeler ve arama motorları. İlk port `electron/database.ts` içindedir.
- `src-tauri/src/commands.rs`: komutlar `electron/main.ts` içindeki doğrulanan IPC komutlarına dönüşür.
- `src-tauri/src/tabs.rs`: `WebviewWindow`/child WebView yönetimi `WebContentsView` sekmelerine dönüşür.
- `src-tauri/src/lib.rs`: uygulama kurulumu, kapanış temizliği ve pencere yaşam döngüsü Electron ana sürecine taşınır.

`src/lib/desktop.ts` Electron preload köprüsünü kullanır; Tauri API fallback'i de mevcut Tauri UI çalıştırmasını geçiş sırasında korur. `src-tauri/` ve eski `bagini.sqlite3` dosyası silinmez.

## Veri migrasyonu uyarısı

İlk Electron iskeleti özellikle `bagini-electron.sqlite3` adında ayrı bir SQLite dosyası açar. Tauri veritabanındaki parola kayıtları işletim sistemi keyring'inde ayrı tutulduğu için eski SQLite şemasını olduğu gibi Electron şemasına açmak güvenli değildir. Yer imleri/ayarlar/geçmiş/indirmeler ile keyring parolaları için doğrulamalı, geri alınabilir bir tek seferlik migrasyon tamamlanmadan eski dosya veya keyring girdileri silinmemelidir.

## Güvenlik kararları

- Yerel renderer: `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, CSP ve dar IPC komut listesi.
- Uzak sayfalar: ayrı WebContentsView; Node API'si ve preload yok; yalnızca `http:`/`https:` navigasyonu.
- Yeni pencere: varsayılan olarak engelli. `accounts.google.com` ve açan sitenin Firebase auth callback'i kontrollü popup olarak açılır; diğer kullanıcı tarafından açılan sekme hedefleri yeni sekmeye dönüştürülür.
- Firebase auth popup'ları aynı persistent session'ı ve gerçek Chromium `window.opener` ilişkisini kullanır. Bagin callback sayfasını zorla kapatmaz; Firebase handler'ın mesajlaşma ve kapanma akışına izin verir.
- Üçüncü taraf Firebase `signInWithPopup` akışı genel olarak `bagini://` callback'ine çevrilemez. Böyle bir dönüş için site sahibinin OAuth redirect URI'ını uygulama protokolüne kaydetmesi ve callback/state/PKCE akışını desteklemesi gerekir. Bagin bu sitelerin OAuth istemcisi veya backend'i değildir.
- Parolalar SQLite'ta şifreli blob olarak tutulur; Electron `safeStorage` async API'si kullanılır. Linux'ta `basic_text` backend saptanırsa parola import/decrypt işlemi reddedilir.
- Kapanışta veri temizleme tercihi yerel SQLite'ta kalır; açıkken paylaşılmış Chromium oturumunun çerez/cache/storage verisi ayara göre silinir.

## İlk kurulum

```sh
npm install
npm run dev
```

Paket derleme başlangıcı:

```sh
npm run build
npm run dist
```

`npm run dist` o an derleme yapılan işletim sistemi için Linux AppImage/deb, Windows NSIS veya macOS dmg üretir. macOS/Windows paketleri kendi işletim sistemi runner'larında alınmalıdır.

## Aşamalar

1. Electron kabuğu ve Chromium WebContentsView iskeleti.
2. Tauri SQLite/keyring verilerinin yedekli tek seferlik migrasyonu.
3. Tauri komutlarının tümünün Electron IPC'ye taşınması ve güvenlik/pop-up akışlarının masaüstünde doğrulanması.
4. Linux, Windows ve macOS paketlerinin CI üzerinde ayrı ayrı üretilmesi.
