# Bagin

Bagin, Chromium tabanlı bir masaüstü tarayıcısıdır. Hesap veya bulut eşitlemesi kullanmaz. Uygulamanın ayarları, yer imleri, indirme kayıtları, parolaları ve tarayıcı profili kullanıcının bilgisayarında saklanır. Parolalar, işletim sisteminin sunduğu korumayla `safeStorage` üzerinden şifrelenir. Geçmiş kaydı ayarlardan duraklatılabilir.

Geliştirici: Aziz Atilla Yılmaz.

Web sitelerini açmak için internet bağlantısı gerekir. Bagin, yerel tarama verilerini bir Bagin sunucusuna göndermez. Güncelleme denetimi ayarlardan açılabilir.

## İndirme

- Tanıtım ve indirme sayfası: <https://azizgiorgis.github.io/bagini/>
- GitHub sürümleri: <https://github.com/azizgiorgis/bagini/releases>

Free code signing provided by [SignPath.io](https://about.signpath.io/), a certificate by [SignPath Foundation](https://signpath.org/).

## Kaynak koddan derleme

Node.js 22.12 veya üzeri gerekir. Depoyu klonladıktan sonra proje dizininde çalıştırın:

```sh
npm ci
npm run dev
npm run build
```

Paket üretmek için hedef işletim sisteminde aşağıdaki komutlardan birini çalıştırın:

```sh
npm run dist -- --linux --x64 --publish never
npm run dist -- --win --x64 --publish never
npm run dist -- --mac --universal --publish never
```

Windows ve macOS paketleri ilgili işletim sistemi runner'ında derlenmelidir. Resmî çoklu platform derlemeleri GitHub Actions üzerinden yapılır.

## Yerel veri

Bagin'in SQLite veritabanı ve Chromium profili Electron'un uygulama veri dizininde tutulur. Varsayılan dizin Linux'ta `~/.local/share/app.bagini.browser`, macOS'ta `~/Library/Application Support/app.bagini.browser`, Windows'ta `%APPDATA%/app.bagini.browser` konumudur. Ayarlardaki veri temizleme seçenekleri çerezleri, önbelleği ve oturum verilerini yönetir.

## Kod imzalama

Windows paketlerinin kaynağı, onay akışı ve mevcut SignPath durumu için [CODE_SIGNING.md](CODE_SIGNING.md) dosyasına bakın.
