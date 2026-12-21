export type NavigationErrorKind = 'offline' | 'dns' | 'tls' | 'other';

export type NavigationErrorClassification = {
  code: string;
  kind: NavigationErrorKind;
  title: string;
  description: string;
  retry: true;
  httpOnerisi: boolean;
};

export type NavigationErrorCopy = {
  eyebrow: string;
  title: string;
  description: string;
  guidance: string;
  technical: string;
  checks: string[];
  primaryAction: 'back' | 'retry';
  tone: 'danger' | 'warning' | 'neutral';
};

const errorNames = new Map<number, string>([
  [-7, 'ERR_TIMED_OUT'], [-21, 'ERR_NETWORK_CHANGED'], [-100, 'ERR_CONNECTION_CLOSED'],
  [-101, 'ERR_CONNECTION_RESET'], [-102, 'ERR_CONNECTION_REFUSED'], [-103, 'ERR_CONNECTION_ABORTED'],
  [-105, 'ERR_NAME_NOT_RESOLVED'], [-106, 'ERR_INTERNET_DISCONNECTED'], [-107, 'ERR_SSL_PROTOCOL_ERROR'],
  [-109, 'ERR_ADDRESS_UNREACHABLE'], [-111, 'ERR_TUNNEL_CONNECTION_FAILED'],
  [-112, 'ERR_SSL_CLIENT_AUTH_CERT_NEEDED'], [-113, 'ERR_SSL_VERSION_OR_CIPHER_MISMATCH'],
  [-114, 'ERR_SSL_RENEGOTIATION_REQUESTED'], [-115, 'ERR_PROXY_AUTH_REQUESTED'],
  [-118, 'ERR_CONNECTION_TIMED_OUT'], [-122, 'ERR_SSL_PINNED_KEY_NOT_IN_CERT_CHAIN'],
  [-130, 'ERR_PROXY_CONNECTION_FAILED'], [-131, 'ERR_PROXY_CERTIFICATE_INVALID'],
  [-132, 'ERR_PROXY_AUTH_UNSUPPORTED'], [-136, 'ERR_PROXY_CERTIFICATE_INVALID'],
  [-138, 'ERR_NETWORK_ACCESS_DENIED'], [-200, 'ERR_CERT_COMMON_NAME_INVALID'],
  [-201, 'ERR_CERT_DATE_INVALID'], [-202, 'ERR_CERT_AUTHORITY_INVALID'],
  [-203, 'ERR_CERT_CONTAINS_ERRORS'], [-204, 'ERR_CERT_NO_REVOCATION_MECHANISM'],
  [-205, 'ERR_CERT_UNABLE_TO_CHECK_REVOCATION'], [-206, 'ERR_CERT_REVOKED'],
  [-207, 'ERR_CERT_INVALID'], [-208, 'ERR_CERT_WEAK_SIGNATURE_ALGORITHM'],
  [-210, 'ERR_CERT_NON_UNIQUE_NAME'], [-211, 'ERR_CERT_WEAK_KEY'],
  [-212, 'ERR_CERT_NAME_CONSTRAINT_VIOLATION'], [-213, 'ERR_CERT_VALIDITY_TOO_LONG'],
  [-214, 'ERR_CERTIFICATE_TRANSPARENCY_REQUIRED'], [-217, 'ERR_CERT_SYMANTEC_LEGACY'],
  [-336, 'ERR_NO_SUPPORTED_PROXIES'], [-337, 'ERR_NAME_RESOLUTION_FAILED'],
]);

const offlineCodes = new Set([
  -7, -21, -100, -101, -102, -103, -105, -106, -109, -111, -115, -118,
  -130, -131, -132, -136, -138, -336, -337,
]);
const tlsCodes = new Set([
  -107, -112, -113, -114, -122, -155, -156, -157, -158, -159, -160,
  -200, -201, -202, -203, -204, -205, -206, -207, -208, -210, -211, -212, -213, -214, -217,
]);
const httpFallbackCodes = new Set([-107, -113]);

export function buildNavigationErrorCopy(input: {
  code: string;
  kind: NavigationErrorKind;
  host: string;
  language: 'tr' | 'en';
}): NavigationErrorCopy {
  const { code, kind, language } = input;
  const host = input.host.trim() || (language === 'tr' ? 'Bu site' : 'This site');

  if (language === 'tr') {
    const tlsChecks = [
      'Sistem tarih ve saat ayarlarınızın doğru olduğundan emin olun.',
      'Bir proxy, VPN veya güvenlik duvarı/antivirüs HTTPS trafiğini denetliyorsa ayarlarını kontrol edin.',
      'Kurumsal veya halka açık bir ağdaysanız oturum açma ekranını veya ağ yöneticisi uyarısını kontrol edin.',
    ];
    switch (code) {
      case 'ERR_CERT_AUTHORITY_INVALID':
        return {
          eyebrow: 'Güvenlik sertifikası hatası',
          title: `${host} güvenilir bir sertifika sunmadı`,
          description: `${host} sitesinin güvenlik sertifikası cihazınızın güvendiği bir sertifika otoritesi tarafından doğrulanamadı.`,
          guidance: 'Güvenliğiniz için bu sitede şifre veya kişisel bilgi paylaşmadan geri dönün.',
          technical: 'Sunucunun gönderdiği sertifika zinciri işletim sisteminin güvenilir kök sertifika deposuyla eşleşmiyor (olası kendinden imzalı sertifika, eksik ara sertifika veya araya giren proxy).',
          checks: tlsChecks,
          primaryAction: 'back',
          tone: 'danger',
        };
      case 'ERR_CERT_DATE_INVALID':
        return {
          eyebrow: 'Güvenlik sertifikası hatası',
          title: `${host} sertifikasının geçerlilik süresi hatalı`,
          description: `${host} sitesinin güvenlik sertifikasının süresi dolmuş veya henüz geçerli değil.`,
          guidance: 'Bilgisayarınızın tarih ve saatini kontrol edin; doğruysa site yöneticisinin sertifikayı yenilemesi gerekir.',
          technical: 'Sertifikanın geçerlilik aralığı (notBefore / notAfter) cihazın mevcut sistem saati dışında kalıyor.',
          checks: tlsChecks,
          primaryAction: 'back',
          tone: 'danger',
        };
      case 'ERR_CERT_COMMON_NAME_INVALID':
        return {
          eyebrow: 'Güvenlik sertifikası hatası',
          title: `${host} alan adı sertifikayla eşleşmiyor`,
          description: `Bağlandığınız sunucu ${host} yerine farklı bir alan adına ait güvenlik sertifikası sundu.`,
          guidance: 'Adresi doğru yazdığınızdan emin olun; sorun sürerse bağlantıyı terk etmeniz önerilir.',
          technical: 'Sertifikanın Subject Alternative Name (SAN) veya Common Name (CN) alanı istenen hostname ile eşleşmiyor.',
          checks: tlsChecks,
          primaryAction: 'back',
          tone: 'danger',
        };
      case 'ERR_CERT_REVOKED':
        return {
          eyebrow: 'Güvenlik sertifikası hatası',
          title: `${host} sertifikası iptal edilmiş`,
          description: `${host} sitesinin güvenlik sertifikası yayıncısı tarafından iptal edildiği için güvenli bağlantı kurulamadı.`,
          guidance: 'Bu site şu an güvenli değil. Kimlik bilgilerinizi girmeden güvenli sayfaya dönün.',
          technical: 'Sertifika iptal denetiminde (CRL/OCSP) sertifikanın geçerliliğini yitirdiği bildirildi.',
          checks: [
            'Bu sitede oturum açmayın veya hassas veri göndermeyin.',
            'Sistem saatini ve varsa proxy/güvenlik duvarı ayarlarını kontrol edin.',
            'Site sahibi sertifikayı yeniledikten sonra tekrar deneyin.',
          ],
          primaryAction: 'back',
          tone: 'danger',
        };
      case 'ERR_SSL_PROTOCOL_ERROR':
      case 'ERR_SSL_VERSION_OR_CIPHER_MISMATCH':
        return {
          eyebrow: 'TLS bağlantı hatası',
          title: `${host} ile güvenli bağlantı kurulamadı`,
          description: `${host} sunucusuyla TLS el sıkışması tamamlanamadı veya ortak bir şifreleme yöntemi bulunamadı.`,
          guidance: 'Ağ ayarlarınızı ve sistem saatinizi kontrol edip yeniden deneyebilirsiniz.',
          technical: 'Sunucu geçersiz bir TLS yanıtı döndürdü ya da yalnızca desteklenmeyen eski bir protokol/şifre paketi sunuyor.',
          checks: tlsChecks,
          primaryAction: 'back',
          tone: 'danger',
        };
      case 'ERR_NAME_NOT_RESOLVED':
      case 'ERR_NAME_RESOLUTION_FAILED':
        return {
          eyebrow: 'DNS hatası',
          title: `${host} adresi bulunamadı`,
          description: `${host} sunucusunun IP adresi DNS üzerinden çözümlenemedi.`,
          guidance: 'Adreste yazım hatası olup olmadığını kontrol edin ve birkaç saniye sonra yeniden deneyin.',
          technical: 'Sistem DNS çözümleyicisi bu alan adı için geçerli bir IP kaydı döndürmedi.',
          checks: [
            'Adres çubuğundaki alan adı yazımını kontrol edin.',
            'İnternet bağlantınızı, VPN veya özel DNS ayarlarınızı kontrol edin.',
            'Modemi/yönlendiriciyi yeniden başlatıp tekrar deneyin.',
          ],
          primaryAction: 'retry',
          tone: 'neutral',
        };
      case 'ERR_INTERNET_DISCONNECTED':
      case 'ERR_NETWORK_CHANGED':
        return {
          eyebrow: 'Ağ hatası',
          title: code === 'ERR_NETWORK_CHANGED' ? 'Ağ bağlantısı değişti' : 'İnternet bağlantısı yok',
          description: code === 'ERR_NETWORK_CHANGED'
            ? `${host} yüklenirken ağ bağlantısında bir değişiklik algılandı.`
            : `${host} sitesine ulaşılamadı çünkü cihazınız çevrimdışı görünüyor.`,
          guidance: 'Wi-Fi veya kablolu bağlantınızı kontrol edin. Bağlantı geldiğinde yeniden deneyebilirsiniz.',
          technical: code === 'ERR_NETWORK_CHANGED'
            ? 'Aktif ağ arayüzü veya IP yapılandırması yükleme sırasında değiştiği için istek kesildi.'
            : 'İşletim sistemi aktif bir internet bağlantısı bildirmiyor.',
          checks: [
            'Wi-Fi veya Ethernet kablosunun bağlı olduğundan emin olun.',
            'Uçak modunun kapalı olduğunu kontrol edin.',
            'VPN, proxy veya güvenlik duvarı yazılımınızın trafiği kesmediğini doğrulayın.',
          ],
          primaryAction: 'retry',
          tone: 'neutral',
        };
      case 'ERR_CONNECTION_TIMED_OUT':
      case 'ERR_TIMED_OUT':
        return {
          eyebrow: 'Zaman aşımı',
          title: `${host} yanıt vermekte gecikti`,
          description: `${host} sunucusundan zamanında yanıt alınamadığı için bağlantı kapatıldı.`,
          guidance: 'Sunucu geçici olarak yoğun olabilir veya ağınız isteği yavaşlatıyor olabilir.',
          technical: 'TCP/HTTP bağlantısı Chromium zaman aşımı süresi içinde tamamlanamadı.',
          checks: [
            'İnternet bağlantınızın kararlılığını ve hızını kontrol edin.',
            'Proxy veya güvenlik duvarının bu siteyi engellemediğinden emin olun.',
            'Biraz bekleyip yeniden deneyin.',
          ],
          primaryAction: 'retry',
          tone: 'warning',
        };
      case 'ERR_CONNECTION_REFUSED':
        return {
          eyebrow: 'Bağlantı reddedildi',
          title: `${host} bağlantıyı reddetti`,
          description: `${host} sunucusu gelen bağlantıyı kabul etmedi veya ilgili port kapalı.`,
          guidance: 'Hizmet geçici olarak durdurulmuş ya da güvenlik duvarı tarafından engellenmiş olabilir.',
          technical: 'Hedef sunucu bağlantı isteğine TCP RST (red) yanıtı döndürdü.',
          checks: [
            'Adresteki port numarasının doğru olduğundan emin olun.',
            'Yerel bir servis açıyorsanız uygulamanın çalıştığını doğrulayın.',
            'Güvenlik duvarı veya proxy ayarlarını kontrol edin.',
          ],
          primaryAction: 'retry',
          tone: 'warning',
        };
      default:
        if (kind === 'tls') {
          return {
            eyebrow: 'Güvenlik sertifikası hatası',
            title: `${host} bağlantısı güvenli değil`,
            description: `${host} sitesi için güvenli TLS/sertifika doğrulaması tamamlanamadı.`,
            guidance: 'Güvenliğiniz için şifre veya kişisel veri paylaşmadan geri dönün.',
            technical: `Chromium güvenli bağlantı doğrulamasını ${code} koduyla reddetti.`,
            checks: tlsChecks,
            primaryAction: 'back',
            tone: 'danger',
          };
        }
        if (kind === 'dns') {
          return {
            eyebrow: 'DNS hatası',
            title: `${host} adresi bulunamadı`,
            description: `${host} alan adı çözümlenemedi.`,
            guidance: 'Adresi ve DNS ayarlarınızı kontrol edip yeniden deneyin.',
            technical: `DNS çözümleme işlemi ${code} hatasıyla sonlandı.`,
            checks: [
              'Adres çubuğundaki alan adı yazımını kontrol edin.',
              'DNS veya VPN ayarlarınızı kontrol edin.',
            ],
            primaryAction: 'retry',
            tone: 'neutral',
          };
        }
        if (kind === 'offline') {
          return {
            eyebrow: 'Bağlantı hatası',
            title: `${host} sitesine ulaşılamadı`,
            description: `İnternet bağlantınız kesilmiş veya ${host} ile iletişim kurulamıyor olabilir.`,
            guidance: 'Ağ bağlantınızı kontrol edip yeniden deneyin.',
            technical: `Ağ isteği ${code} koduyla tamamlanamadı.`,
            checks: [
              'İnternet bağlantınızı kontrol edin.',
              'Proxy, VPN veya güvenlik duvarı ayarlarını gözden geçirin.',
            ],
            primaryAction: 'retry',
            tone: 'warning',
          };
        }
        return {
          eyebrow: 'Bağlantı hatası',
          title: `${host} yüklenemedi`,
          description: `${host} sayfası yüklenirken bir bağlantı hatası oluştu.`,
          guidance: 'Birkaç saniye sonra yeniden deneyebilirsiniz.',
          technical: `Gezinme isteği ${code} hatasıyla sonlandı.`,
          checks: [
            'İnternet bağlantınızı kontrol edin.',
            'Adres yazımını doğrulayın ve yeniden deneyin.',
          ],
          primaryAction: 'retry',
          tone: 'neutral',
        };
    }
  }

  const tlsChecks = [
    'Verify that your system date and time settings are accurate.',
    'Check whether a proxy, VPN, firewall, or antivirus is inspecting HTTPS traffic.',
    'If you are on a corporate or public Wi-Fi network, check for a captive portal or network notice.',
  ];
  switch (code) {
    case 'ERR_CERT_AUTHORITY_INVALID':
      return {
        eyebrow: 'Security certificate error',
        title: `${host} did not present a trusted certificate`,
        description: `The security certificate for ${host} could not be verified by a trusted certificate authority.`,
        guidance: 'For your safety, go back without entering passwords or personal information.',
        technical: 'The certificate chain returned by the server does not match your operating system trust store (possible self-signed certificate, missing intermediate, or intercepting proxy).',
        checks: tlsChecks,
        primaryAction: 'back',
        tone: 'danger',
      };
    case 'ERR_CERT_DATE_INVALID':
      return {
        eyebrow: 'Security certificate error',
        title: `The certificate for ${host} has invalid dates`,
        description: `The security certificate for ${host} has expired or is not yet valid.`,
        guidance: 'Check your device date and time. If they are correct, the site owner needs to renew the certificate.',
        technical: 'The certificate validity period (notBefore / notAfter) does not cover the current system clock.',
        checks: tlsChecks,
        primaryAction: 'back',
        tone: 'danger',
      };
    case 'ERR_CERT_COMMON_NAME_INVALID':
      return {
        eyebrow: 'Security certificate error',
        title: `${host} does not match its certificate`,
        description: `The server presented a security certificate issued for a different domain than ${host}.`,
        guidance: 'Double-check the address and avoid continuing if the warning persists.',
        technical: 'The certificate Subject Alternative Name (SAN) or Common Name (CN) does not match the requested hostname.',
        checks: tlsChecks,
        primaryAction: 'back',
        tone: 'danger',
      };
    case 'ERR_CERT_REVOKED':
      return {
        eyebrow: 'Security certificate error',
        title: `The certificate for ${host} has been revoked`,
        description: `A secure connection to ${host} could not be established because its certificate was revoked by the issuer.`,
        guidance: 'Do not sign in or share sensitive data on this site.',
        technical: 'Revocation checking (CRL/OCSP) reported that the certificate is no longer valid.',
        checks: [
          'Do not enter credentials or sensitive information.',
          'Check system clock and proxy/security software settings.',
          'Try again after the site owner replaces the certificate.',
        ],
        primaryAction: 'back',
        tone: 'danger',
      };
    case 'ERR_SSL_PROTOCOL_ERROR':
    case 'ERR_SSL_VERSION_OR_CIPHER_MISMATCH':
      return {
        eyebrow: 'TLS connection error',
        title: `Could not establish a secure connection to ${host}`,
        description: `The TLS handshake with ${host} failed or no supported cipher suite could be negotiated.`,
        guidance: 'Check your network settings and system clock, then try again.',
        technical: 'The server returned an invalid TLS response or only offered an unsupported protocol/cipher.',
        checks: tlsChecks,
        primaryAction: 'back',
        tone: 'danger',
      };
    case 'ERR_NAME_NOT_RESOLVED':
    case 'ERR_NAME_RESOLUTION_FAILED':
      return {
        eyebrow: 'DNS error',
        title: `${host} could not be found`,
        description: `The IP address for ${host} could not be resolved via DNS.`,
        guidance: 'Check the domain name for typos and try again in a moment.',
        technical: 'The system DNS resolver did not return a valid address record for this host.',
        checks: [
          'Check the address bar for spelling mistakes.',
          'Verify your internet connection, VPN, or custom DNS settings.',
          'Restart your router/modem and retry.',
        ],
        primaryAction: 'retry',
        tone: 'neutral',
      };
    case 'ERR_INTERNET_DISCONNECTED':
    case 'ERR_NETWORK_CHANGED':
      return {
        eyebrow: 'Network error',
        title: code === 'ERR_NETWORK_CHANGED' ? 'Your network changed' : 'No internet connection',
        description: code === 'ERR_NETWORK_CHANGED'
          ? `A network change was detected while loading ${host}.`
          : `${host} could not be reached because this device appears to be offline.`,
        guidance: 'Check your Wi-Fi or wired connection and try again once you are back online.',
        technical: code === 'ERR_NETWORK_CHANGED'
          ? 'The active network interface or IP configuration changed during the request.'
          : 'The operating system reports no active internet connection.',
        checks: [
          'Check that Wi-Fi or Ethernet is connected.',
          'Make sure airplane mode is turned off.',
          'Check that no VPN, proxy, or firewall is blocking traffic.',
        ],
        primaryAction: 'retry',
        tone: 'neutral',
      };
    case 'ERR_CONNECTION_TIMED_OUT':
    case 'ERR_TIMED_OUT':
      return {
        eyebrow: 'Connection timed out',
        title: `${host} took too long to respond`,
        description: `The connection to ${host} was closed because the server did not respond in time.`,
        guidance: 'The server may be busy or your network connection may be slow.',
        technical: 'The TCP/HTTP request exceeded the Chromium timeout threshold.',
        checks: [
          'Check your internet speed and stability.',
          'Verify that a firewall or proxy is not blocking this site.',
          'Wait a moment and try again.',
        ],
        primaryAction: 'retry',
        tone: 'warning',
      };
    case 'ERR_CONNECTION_REFUSED':
      return {
        eyebrow: 'Connection refused',
        title: `${host} refused to connect`,
        description: `The server at ${host} actively refused the connection or the port is closed.`,
        guidance: 'The service may be stopped or blocked by a firewall.',
        technical: 'The target host responded with TCP RST (connection refused).',
        checks: [
          'Verify the port number in the address.',
          'If accessing a local service, confirm that it is running.',
          'Check firewall and proxy rules.',
        ],
        primaryAction: 'retry',
        tone: 'warning',
      };
    default:
      if (kind === 'tls') {
        return {
          eyebrow: 'Security certificate error',
          title: `Connection to ${host} is not secure`,
          description: `TLS/certificate verification failed for ${host}.`,
          guidance: 'For your safety, go back without entering passwords or personal data.',
          technical: `Chromium rejected the secure connection with error ${code}.`,
          checks: tlsChecks,
          primaryAction: 'back',
          tone: 'danger',
        };
      }
      if (kind === 'dns') {
        return {
          eyebrow: 'DNS error',
          title: `${host} could not be found`,
          description: `The domain name ${host} could not be resolved.`,
          guidance: 'Check the address and DNS settings, then try again.',
          technical: `DNS resolution failed with error ${code}.`,
          checks: [
            'Check the address bar for typos.',
            'Check your DNS or VPN settings.',
          ],
          primaryAction: 'retry',
          tone: 'neutral',
        };
      }
      if (kind === 'offline') {
        return {
          eyebrow: 'Connection error',
          title: `Could not reach ${host}`,
          description: `Your connection may be offline or ${host} cannot be reached right now.`,
          guidance: 'Check your network connection and try again.',
          technical: `The network request failed with error ${code}.`,
          checks: [
            'Check your internet connection.',
            'Review proxy, VPN, or firewall settings.',
          ],
          primaryAction: 'retry',
          tone: 'warning',
        };
      }
      return {
        eyebrow: 'Connection error',
        title: `${host} could not be loaded`,
        description: `A connection error occurred while loading ${host}.`,
        guidance: 'You can try again in a moment.',
        technical: `Navigation failed with error ${code}.`,
        checks: [
          'Check your internet connection.',
          'Verify the address and retry.',
        ],
        primaryAction: 'retry',
        tone: 'neutral',
      };
  }
}

export function classifyNavigationError(errorCode: number): NavigationErrorClassification {
  const code = errorNames.get(errorCode) ?? `ERR_NETWORK_${Math.abs(errorCode)}`;
  const kind: NavigationErrorKind = errorCode === -105 || errorCode === -337
    ? 'dns'
    : tlsCodes.has(errorCode) ? 'tls' : offlineCodes.has(errorCode) ? 'offline' : 'other';
  const copy = buildNavigationErrorCopy({ code, kind, host: '', language: 'tr' });
  return {
    code,
    kind,
    title: copy.title,
    description: copy.description,
    retry: true,
    httpOnerisi: httpFallbackCodes.has(errorCode),
  };
}
