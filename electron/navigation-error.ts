export type NavigationErrorKind = 'offline' | 'dns' | 'tls' | 'other';

export type NavigationErrorClassification = {
  code: string;
  kind: NavigationErrorKind;
  title: string;
  description: string;
  retry: true;
  httpOnerisi: boolean;
};

const errorNames = new Map<number, string>([
  [-7, 'ERR_TIMED_OUT'], [-21, 'ERR_NETWORK_CHANGED'], [-100, 'ERR_CONNECTION_CLOSED'],
  [-101, 'ERR_CONNECTION_RESET'], [-102, 'ERR_CONNECTION_REFUSED'], [-103, 'ERR_CONNECTION_ABORTED'],
  [-105, 'ERR_NAME_NOT_RESOLVED'], [-106, 'ERR_INTERNET_DISCONNECTED'], [-107, 'ERR_SSL_PROTOCOL_ERROR'],
  [-109, 'ERR_ADDRESS_UNREACHABLE'], [-111, 'ERR_TUNNEL_CONNECTION_FAILED'],
  [-112, 'ERR_SSL_CLIENT_AUTH_CERT_NEEDED'], [-113, 'ERR_SSL_VERSION_OR_CIPHER_MISMATCH'],
  [-118, 'ERR_SSL_RENEGOTIATION_REQUESTED'], [-122, 'ERR_SSL_PINNED_KEY_NOT_IN_CERT_CHAIN'],
  [-115, 'ERR_PROXY_AUTH_REQUESTED'], [-130, 'ERR_PROXY_CONNECTION_FAILED'], [-131, 'ERR_PROXY_CERTIFICATE_INVALID'],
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

const offlineCodes = new Set([-7, -21, -100, -101, -102, -103, -105, -106, -109, -111, -115, -130, -131, -132, -136, -138, -336, -337]);
const tlsCodes = new Set([-107, -112, -113, -118, -122, -155, -156, -157, -158, -159, -160, -200, -201, -202, -203, -204, -205, -206, -207, -208, -210, -211, -212, -213, -214, -217]);
const httpFallbackCodes = new Set([-107, -113]);

export function classifyNavigationError(errorCode: number): NavigationErrorClassification {
  const code = errorNames.get(errorCode) ?? `ERR_NETWORK_${Math.abs(errorCode)}`;
  const kind: NavigationErrorKind = errorCode === -105 || errorCode === -337
    ? 'dns'
    : tlsCodes.has(errorCode) ? 'tls' : offlineCodes.has(errorCode) ? 'offline' : 'other';
  const title = kind === 'dns' ? 'Site bulunamadı'
    : kind === 'offline' ? 'İnternet bağlantısı yok'
      : kind === 'tls' ? 'Bağlantınız güvenli değil' : 'Sayfa yüklenemedi';
  const description = kind === 'dns' ? 'Bu siteye ulaşılamadı. Alan adı bulunamadı.'
    : kind === 'offline' ? 'İnternet bağlantınızı kontrol edip yeniden deneyin.'
      : kind === 'tls' ? 'Güvenli bağlantı kurulamadı. Sertifika veya TLS ayarlarını kontrol edin.'
        : 'Sayfa yüklenirken bir bağlantı hatası oluştu. Yeniden deneyebilirsiniz.';
  return { code, kind, title, description, retry: true, httpOnerisi: httpFallbackCodes.has(errorCode) };
}
