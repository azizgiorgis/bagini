# Electron tarayıcıda "Bu tarayıcı veya uygulama güvenli olmayabilir" hatası nasıl çözüldü

*Gizlilik odaklı bir Electron tarayıcısı olan Bagin'i geliştirirken edindiğimiz deneyimlerden pratik bir rehber. English version: [google-sign-in-guide](google-sign-in-guide.md).*

Electron üzerinde bir tarayıcı ya da web görünümlü bir uygulama geliştiriyorsan ve Google girişi birden **"Bu tarayıcı veya uygulama güvenli olmayabilir"** demeye başladıysa, bu rehber bizim yaşadıklarımızı, işe yaramayanları ve sonunda çalışan düzeni anlatıyor. Bagin 0.1.54 (Electron 45, Chromium 156) durumunu yansıtır. Google denetimlerini istediği zaman değiştirebilir, bu yüzden bunu garanti değil, saha notu olarak oku.

### 1. Belirti

`accounts.google.com` üzerindeki giriş Bagin içinde çalışmaz oldu. Google "desteklenmeyen tarayıcı" mesajını gösterip devam etmeyi reddetti. Diğer siteler normal açılıyordu.

### 2. İlk denediğimiz (ve çıkmaz sokak olan) yol

İlk tepkimiz yaygın olanıydı: tarayıcıyı her yerde Chrome gibi göstermek. Tüm sitelere Chrome tarzı bir `User-Agent` gönderdik. Giriş yine başarısız oldu. Üstelik her siteye "Chrome'um" diyen bir tarayıcı hem daha az dürüst hem de bakımı daha zor bir tarayıcı demek.

Bundan çıkardığımız ders: Google'ın giriş sayfalarında **olmadığın bir şey gibi görünmek daha güvenli değil, daha riskliydi.** Google'ın denetimlerini göremiyoruz, bu yüzden hangi sinyalin engeli tetiklediğini kesin bildiğimizi iddia etmiyoruz. Yalnızca gözlemlediğimizi aktarıyoruz.

### 3. İşe yarayan çözüm

Mantığı tersine çevirdik:

- **Varsayılan: Electron'un yerel kimliğine dokunma.** `User-Agent` değişikliği yok, başlık yeniden yazma yok, debugger bağlama yok. Sayfalar Electron'u olduğu gibi görür.
- **İstisna: gerçekten Chrome kimliği isteyen çok kısa bir liste.** Bugün bu yalnızca `web.whatsapp.com` ve alt alan adları, çünkü WhatsApp Web Chrome olmayan tarayıcıları reddediyor.

Google giriş adresleri (`accounts.google.com`, `accounts.youtube.com`, `consent.google.com`, `myaccount.google.com`, `ogs.google.com`, ayrıca `fonts.gstatic.com` ve `lh3.googleusercontent.com` gibi yardımcı adresler) yerel kimlikte kalır. Giriş yeniden çalıştı.

### 4. İstisna için Chrome kimliği nasıl uygulanıyor

Yalnızca listedeki adreslerde Bagin kimliği her katmanda tutarlı olarak ayarlar, çünkü yarım uygulanmış kimlik kolayca fark edilir:

- `WebContents` üzerinde (`contents.setUserAgent`) ve giden HTTP isteklerinde `User-Agent`.
- Yalnızca HTTPS isteklerinde Client Hints başlıkları (`Sec-CH-UA`, `Sec-CH-UA-Mobile`, `Sec-CH-UA-Platform`).
- Sistem diline göre üretilen `Accept-Language`.
- DevTools protokolüyle (`Emulation.setUserAgentOverride` ve `userAgentMetadata`) `navigator.userAgentData` ve `navigator.platform`. Marka listesi gerçek Chromium sürümünü ve kendi marka adımızı kullanır, bilinçli olarak **"Google Chrome" demez.**

Ağ katmanı tek bir `webRequest.onBeforeSendHeaders` işleyicisidir ve başlıkları yalnızca o sekmenin o anki kimliği Chrome kimliğiyse değiştirir.

### 5. Yanlış yapması kolay kısım: kimlik gezintiyi takip etmeli

Kimlik uygulama genelinde bir ayar değil, sekme ve gezinti başınadır. Doğru şekilde ileri geri geçirmek gerekti:

- WhatsApp → Google girişi: yerel kimliğe dön, debugger'ı ayır.
- Google girişi → WhatsApp: Chrome kimliğini yeniden uygula.
- Yönlendirme zincirinin ortasında kimlik kurma.
- Açılır pencereler ve yardımcı pencereler kendi `WebContents`'leridir. Açılışta, `will-navigate`, `did-start-navigation` ve `will-redirect` olaylarında aynı mantık gerekir.
- Listedeki bir siteden çıkarken mutlaka temizle, yoksa geçersiz kılma bir sonraki siteye sızar.

Bu geçişleri birim testleriyle kapattık (`uygula` → `sıfırla` → `uygula` dizileri, listede olmayan adreslere asla dokunulmaması, `accounts.google.com.evil.example` veya `notweb.whatsapp.com` gibi benzer alan adlarının asla eşleşmemesi).

### 6. Karşılaştığımız tuzaklar

- **Liste eşleştirmesi tam olmalı.** Adresi ve gerçek alt alan adlarını eşleştir, alt dize değil.
- **Paketli sürümde ve temiz profille dene.** `npm run dev` ile kurulu uygulama farklı davranabilir.
- **Ayrı bir geliştirme profili kullan.** Test sırasında tekrar tekrar giriş yapmak gerçek hesaplarından çıkış yaptırabilir.
- **Gerçekten Chrome değilsen Client Hints'e "Google Chrome" ekleme.**

### 7. Kontrol listesi

1. Temiz profil ve paketli sürümle yeniden üret.
2. Genel `User-Agent` değişikliklerini kaldır. Yerel kimlikle başla.
3. Gerçekten gerektiren adlandırılmış bir adres için kimlik değişikliği ekle.
4. Tüm katmanları birlikte uygula (UA, Client Hints, `Accept-Language`, `navigator.userAgentData`) ya da hiçbirini.
5. Her gezintide, açılır pencerede ve yönlendirmede kimliği yeniden değerlendir.
6. Geçişler ve benzer alan adları için test yaz.

### 8. Sınırlar

Bu, tek bir sürüm kombinasyonunda bizim için işe yarayan şey. Google'ın denetimlerini biz kontrol etmiyoruz, haber vermeden değişebilirler ve çalışmaya devam edeceğinin sözünü veremeyiz. Yine bozulursa kontrol listesinin 1. adımından başla.

*Bagin projesi tarafından 2026-12-20'de yazıldı.*
