# Bagini

Yerel ve gizlilik odaklı masaüstü tarayıcısı. Tauri v2, Rust, React ve TypeScript ile geliştirilir.

## Geliştirme kurulumu

Ön koşullar: Node.js 20.19+ veya 22.12+, Rust stable (rustup/cargo) ve işletim sistemine ait Tauri v2 derleme bağımlılıkları. Linux'ta WebKitGTK geliştirme paketleri, Windows'ta WebView2, macOS'ta Xcode Command Line Tools gerekir.

```sh
npm install
npm run tauri dev
```

Frontend'i tek başına çalıştırmak için `npm run dev` kullanın. Masaüstü derlemesi için:

```sh
npm run tauri build
```

Tauri hedef işletim sisteminin yerel SDK ve sistem kitaplıklarını kullandığından, Linux, macOS ve Windows paketlerini ilgili platformda üretin.

## 2. adım: Rust çekirdeği

`src-tauri/src/commands.rs` arayüz komutlarını, `tabs.rs` sekme ve webview yaşam döngüsünü, `db.rs` SQLite tablolarını ve yerel saklamayı yönetir. Veritabanı `app_data_dir()/bagini.sqlite3` yolundadır. Geçmiş varsayılan olarak kapalı, kapanışta web verisi temizliği varsayılan olarak açıktır.

Tüm sekmeler normal, yeniden boyutlandırılabilir tek ana pencerenin içinde child webview olarak gösterilir. Tauri v2'de aynı pencereye webview ekleme API'si `unstable` özelliğini gerektirir; proje bu özelliği etkinleştirir. Bu seçim native pencere çerçevesini, tek pencere davranışını ve içerik alanının doğru boyutlandırılmasını sağlar. Her sekme için ayrı bir webview oluşturulur; yalnızca `main` arayüz webview'i capability alır.

Arayüz üst şeridi ana pencerenin içinde kalır. Sekme webview'leri pencere boyutu değişince kullanılabilir içerik alanına yeniden boyutlandırılır. Yer imleri ve ayarlar açıldığında web sayfası, panel kapanana kadar şeridin altında kalan alana göre ayarlanır.

Uygulama açılışında yerel bir başlangıç ekranı gösterilir; kullanıcı adres girmeden veya yeni sekme açmadan hiçbir web sitesine otomatik gezinme yapılmaz.

Harici sayfa pencerelerine capability verilmez. Rust komutları da çağrıyı yalnızca `main` yerel arayüz penceresinden kabul eder. Sekme gezintisi yalnızca HTTP ve HTTPS adreslerini kabul eder; HTTP(S) ve `about:blank` popup istekleri Tauri/Wry’nin ilişkili popup mekanizmasıyla açılır.

## Dağıtım

`docs/` GitHub Pages tanıtım sayfasıdır. `.github/workflows/pages.yml`, `main` veya `master` dalına gönderimde bu klasörü GitHub Pages'e yayımlar. Depo ayarlarında **Settings → Pages → Build and deployment → Source: GitHub Actions** seçili olmalıdır.

`.github/workflows/release.yml`, `v*` biçimindeki bir sürüm etiketi gönderildiğinde Linux x86_64 (`.AppImage`, `.deb`), Windows x86_64 (`.exe`, `.msi`) ve macOS (Apple Silicon ve Intel `.dmg`) kurulum paketlerini oluşturup GitHub Release'e yükler. İlk sürüm için, depo kurulduktan ve değişiklikler gönderildikten sonra:

```sh
git tag v0.1.4
git push origin v0.1.4
```

İndirme sayfasındaki düğmeler son yayımlanmış Release asset'lerine doğrudan gider. Kod imzalama sertifikaları eklenmediği için yayın paketleri imzasız olacaktır.
