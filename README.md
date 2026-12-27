<p align="center">
  <img src="docs/assets/bagin-logo.png" alt="Bagin logo" width="56" height="56" />
</p>

<h1 align="center">Bagin</h1>

<p align="center">
  <strong><a href="#turkce">Türkçe</a></strong> · <strong><a href="#english">English</a></strong>
</p>

<p align="center">
  Yerel veri odaklı, açık kaynaklı Chromium tabanlı masaüstü tarayıcısı · Local-first, open-source Chromium-based desktop browser
</p>

---

<a id="turkce"></a>

## Türkçe

Bagin, Chromium tabanlı bir masaüstü tarayıcısıdır. Hesap veya bulut eşitlemesi kullanmaz. Uygulamanın ayarları, yer imleri, indirme kayıtları, parolaları ve tarayıcı profili kullanıcının bilgisayarında saklanır. Parolalar, işletim sisteminin sunduğu korumayla `safeStorage` üzerinden şifrelenir. Geçmiş kaydı ayarlardan duraklatılabilir.

HTTPS giriş alanına odaklanınca parola önerisi gösterilebilir; doldurma yalnızca kullanıcı bir kaydı seçtiğinde başlar. Tam origin eşleşmeleri önce sunulur. Tam eşleşme yoksa aynı kayıt edilebilir alan adındaki kayıtlar, kendi origin bilgileriyle benzer site olarak gösterilir. HTTP ve farklı kayıt edilebilir alan adları için öneri verilmez. Bu özellik ayarlardan kapatılabilir ve varsayılan olarak açıktır.

Web sitelerini açmak için internet bağlantısı gerekir. Bagin, yerel tarama verilerini bir Bagin sunucusuna göndermez. Bagin başlangıçta GitHub Releases güncellemelerini denetler; bu seçenek Ayarlar'dan kapatılabilir. Güncelleme bulunursa indirme ve kurulum için kullanıcı onayı ister.

**Geliştirici:** Atilla Yılmaz

### Ekran görüntüleri

| Başlatıcı | Yeni pencere ve yer imleri |
| :---: | :---: |
| ![Bagin başlatıcı ekranı](docs/assets/screenshots/baslatici.webp) | ![Bagin yeni pencere ve yer imleri](docs/assets/screenshots/yeni-pencere.webp) |
| **Ayarlar** | **İndirilenler** |
| ![Bagin ayarlar sayfası](docs/assets/screenshots/ayarlar.webp) | ![Bagin indirilenler sayfası](docs/assets/screenshots/indirmeler.webp) |
| **İlk kurulum** | **Güncelleme penceresi** |
| ![Bagin ilk kurulum ekranı](docs/assets/screenshots/kurulum.webp) | ![Bagin güncelleme penceresi](docs/assets/screenshots/guncelleme.webp) |

### İndirme

- Tanıtım ve indirme sayfası: <https://azizgiorgis.github.io/bagini/>
- GitHub sürümleri: <https://github.com/azizgiorgis/bagini/releases>

Free code signing provided by [SignPath.io](https://about.signpath.io/), a certificate by [SignPath Foundation](https://signpath.org/).

### Cihaz içi çeviri

Sayfa ve seçili metin çevirisi **Bergamot Translator WASM** çalışma zamanıyla tamamen cihaz üzerinde ve çevrimdışı çalışır; sayfa metni dışarı gönderilmez.

- **`en→tr`:** [`Helsinki-NLP/opus-mt_tiny_eng-tur`](https://huggingface.co/Helsinki-NLP/opus-mt_tiny_eng-tur) (`Apache-2.0`) modelinden `int8shiftAlphaAll` kuantizasyonu ve lexical shortlist ile türetilmiş gömülü paket.
- **`tr→en`:** Mozilla `tiny` modeli (`MPL-2.0`).
- Tüm model dosyaları kullanım öncesinde sabit SHA-256 özetleriyle doğrulanır. Ayrıntılı lisans ve dönüşüm bilgileri için [electron/THIRD_PARTY_NOTICES.md](electron/THIRD_PARTY_NOTICES.md) dosyasına bakın.

### Performans ve kaynak kullanımı

Boşta CPU ve fan yükünü azaltmak için `0.1.96` ile birlikte preload DOM gözlemcileri (`MutationObserver`) kısıtlanır/toplu işlenir, arka plana alınan veya küçültülen sekmelerde `setVisible(false)` + `setBackgroundThrottling(true)` uygulanır ve X11 başlatıcı ekranında katmanlı `backdrop-filter: blur()` geçişleri kaldırılmıştır.

### Kaynak koddan derleme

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

### Yerel veri

Bagin'in SQLite veritabanı ve Chromium profili Electron'un uygulama veri dizininde tutulur. Varsayılan dizin Linux'ta `~/.local/share/app.bagini.browser`, macOS'ta `~/Library/Application Support/app.bagini.browser`, Windows'ta `%APPDATA%/app.bagini.browser` konumudur. Ayarlardaki veri temizleme seçenekleri çerezleri, önbelleği ve oturum verilerini yönetir.

### Konum (Geolocation)

Açık kaynak Bagin paketlerinde gömülü bir Google API anahtarı bulunmaz. Bu nedenle varsayılan ağ konum sağlayıcısı (`googleapis.com`) anahtar olmadan `403` döndürebilir.

- **Manuel konum (önerilen):** **Ayarlar → Gizlilik ve güvenlik → Manuel konum** bölümünden isteğe bağlı olarak yerel enlem/boylam girebilirsiniz. Bu koordinatlar varsayılan olarak kapalıdır ve yalnızca Konum izni **"İzin ver"** olan güvenli sitelere (`https://` veya `localhost`/`127.0.0.1`) sunulur.
- **Kendi API anahtarınız:** Gelişmiş kullanıcılar `GOOGLE_API_KEY` ortam değişkenini tanımlayarak Chromium'un yerleşik ağ konum sağlayıcısını kullanabilir. Bagin hiçbir zaman kod içine veya pakete API anahtarı gömmez.

### Kod imzalama

Windows paketlerinin kaynağı, onay akışı ve mevcut SignPath durumu için [CODE_SIGNING.md](CODE_SIGNING.md) dosyasına bakın.

### Destek

Bagin bağımsız olarak geliştirilen açık kaynaklı bir projedir. Geliştirilmesine destek olmak isterseniz:

- **GitHub Sponsors:** [github.com/sponsors/azizgiorgis](https://github.com/sponsors/azizgiorgis)
- **Payoneer:** [Bağış sayfasını aç](https://link.payoneer.com/Token?t=3FE8AF04E7C74BA09E1E66F561B0E849&src=pl)

### Lisans

MIT — [LICENSE](LICENSE)

---

<a id="english"></a>

## English

_[Türkçe sürüme dön](#turkce)_

Bagin is an open-source, Chromium-based desktop web browser with no accounts and no cloud sync. Settings, bookmarks, downloads, saved passwords, and the browser profile stay on your computer. Saved passwords are encrypted via Electron `safeStorage` using the operating system's credential protection. Browsing history recording can be paused in Settings.

Password suggestions can appear when focusing an HTTPS login field, and autofill runs only after you explicitly pick an entry. Exact origin matches are shown first; otherwise, entries on the same registrable domain are offered as related sites with their origin clearly labeled. No suggestions are offered on HTTP pages or unrelated domains. This feature is enabled by default and can be turned off in Settings.

An internet connection is required to browse websites. Bagin does not send local browsing data to any Bagin server. On startup, Bagin checks GitHub Releases for updates (can be disabled in Settings) and always asks for confirmation before downloading or installing.

**Developer:** Atilla Yılmaz

### Screenshots

| Launcher | New window & bookmarks |
| :---: | :---: |
| ![Bagin launcher screen](docs/assets/screenshots/baslatici.webp) | ![Bagin new window and bookmarks](docs/assets/screenshots/yeni-pencere.webp) |
| **Settings** | **Downloads** |
| ![Bagin settings page](docs/assets/screenshots/ayarlar.webp) | ![Bagin downloads page](docs/assets/screenshots/indirmeler.webp) |
| **First-run setup** | **Update window** |
| ![Bagin first-run setup screen](docs/assets/screenshots/kurulum.webp) | ![Bagin update window](docs/assets/screenshots/guncelleme.webp) |

### Download

- Landing & download page: <https://azizgiorgis.github.io/bagini/>
- GitHub Releases: <https://github.com/azizgiorgis/bagini/releases>

Free code signing provided by [SignPath.io](https://about.signpath.io/), a certificate by [SignPath Foundation](https://signpath.org/).

### On-device translation

Page and selected-text translation run fully offline on your device using the **Bergamot Translator WASM** runtime — page text is never sent to an external service.

- **`en→tr`:** Bundled `int8shiftAlphaAll` quantized model and lexical shortlist derived from [`Helsinki-NLP/opus-mt_tiny_eng-tur`](https://huggingface.co/Helsinki-NLP/opus-mt_tiny_eng-tur) (`Apache-2.0`).
- **`tr→en`:** Mozilla `tiny` model (`MPL-2.0`).
- Every bundled model file is verified against pinned SHA-256 hashes before use. See [electron/THIRD_PARTY_NOTICES.md](electron/THIRD_PARTY_NOTICES.md) for license and modification details.

### Performance & idle resource usage

Starting in `0.1.96`, preload `MutationObserver` scans are throttled and batched, background or minimized tabs explicitly apply `setVisible(false)` + `setBackgroundThrottling(true)`, and redundant stacked `backdrop-filter: blur()` passes on the X11 launcher page are removed to reduce idle CPU and fan usage.

### Build from source

Requires Node.js 22.12 or later. After cloning the repository, run inside the project directory:

```sh
npm ci
npm run dev
npm run build
```

To package for your target operating system:

```sh
npm run dist -- --linux --x64 --publish never
npm run dist -- --win --x64 --publish never
npm run dist -- --mac --universal --publish never
```

Windows and macOS packages must be built on their respective OS runners. Official multi-platform releases are built via GitHub Actions.

### Local data

Bagin's SQLite database and Chromium profile live in Electron's app data directory: `~/.local/share/app.bagini.browser` on Linux, `~/Library/Application Support/app.bagini.browser` on macOS, and `%APPDATA%/app.bagini.browser` on Windows. Data-clearing controls in Settings manage cookies, cache, and session data.

### Geolocation

Open-source Bagin builds do not embed a Google API key, so Chromium's default network location provider (`googleapis.com`) may return `403` without one.

- **Manual location (recommended):** Optionally set local latitude/longitude under **Settings → Privacy & Security → Manual location**. Disabled by default and exposed only to secure origins (`https://`, `localhost`, `127.0.0.1`) where Location permission is set to **Allow**.
- **Bring your own API key:** Advanced users may set the `GOOGLE_API_KEY` environment variable to use Chromium's built-in network location provider. Bagin never embeds API keys in code or packages.

### Code signing

See [CODE_SIGNING.md](CODE_SIGNING.md) for Windows build provenance, approval flow, and current SignPath status.

### Support

Bagin is an independently developed open-source project. If you would like to support development:

- **GitHub Sponsors:** [github.com/sponsors/azizgiorgis](https://github.com/sponsors/azizgiorgis)
- **Payoneer:** [Open donation page](https://link.payoneer.com/Token?t=3FE8AF04E7C74BA09E1E66F561B0E849&src=pl)

### License

MIT — [LICENSE](LICENSE)
