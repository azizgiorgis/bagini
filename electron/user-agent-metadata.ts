export type UserAgentMetadataInput = {
  chromeVersion: string;
  appVersion: string;
  platform: NodeJS.Platform;
  arch: string;
};

export function buildUserAgentMetadata(input: UserAgentMetadataInput) {
  const chromeVersion = input.chromeVersion || '0.0.0.0';
  const appVersion = input.appVersion || '0.0.0';
  const chromeMajor = chromeVersion.split('.')[0] || '0';
  const appMajor = appVersion.split('.')[0] || '0';
  const platform = input.platform === 'win32' ? 'Windows' : input.platform === 'darwin' ? 'macOS' : 'Linux';
  const navigatorPlatform = input.platform === 'win32' ? 'Win32'
    : input.platform === 'darwin' ? 'MacIntel'
      : `Linux ${input.arch === 'arm64' ? 'aarch64' : input.arch === 'arm' ? 'armv7l' : input.arch === 'ia32' ? 'i686' : 'x86_64'}`;
  const architecture = input.arch === 'arm64' || input.arch === 'arm' ? 'arm' : 'x86';
  const bitness = input.arch === 'ia32' || input.arch === 'arm' ? '32' : '64';
  const brands = [
    { brand: 'Not_A Brand', version: '8' },
    { brand: 'Chromium', version: chromeMajor },
    { brand: 'Bagin', version: appMajor },
  ];
  return {
    platform,
    navigatorPlatform,
    userAgentMetadata: {
      brands,
      fullVersionList: [
        { brand: 'Not_A Brand', version: '8.0.0.0' },
        { brand: 'Chromium', version: chromeVersion },
        { brand: 'Bagin', version: appVersion },
      ],
      platform,
      platformVersion: '',
      architecture,
      model: '',
      mobile: false,
      bitness,
      wow64: false,
    },
  };
}

export function serializeLowEntropyClientHints(metadata: ReturnType<typeof buildUserAgentMetadata>['userAgentMetadata']) {
  const quote = (value: string) => `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
  return {
    'Sec-CH-UA': metadata.brands.map(({ brand, version }) => `${quote(brand)};v=${quote(version)}`).join(', '),
    'Sec-CH-UA-Mobile': metadata.mobile ? '?1' : '?0',
    'Sec-CH-UA-Platform': quote(metadata.platform),
  };
}

export function buildNativeLowEntropyClientHints(input: { chromeVersion: string; platform: NodeJS.Platform }) {
  const chromeMajor = (input.chromeVersion || '0').split('.')[0] || '0';
  const platform = input.platform === 'win32' ? 'Windows' : input.platform === 'darwin' ? 'macOS' : 'Linux';
  const quote = (value: string) => `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
  return {
    'Sec-CH-UA': `${quote('Not:A-Brand')};v=${quote('8')}, ${quote('Chromium')};v=${quote(chromeMajor)}`,
    'Sec-CH-UA-Mobile': '?0',
    'Sec-CH-UA-Platform': quote(platform),
  };
}

export function acceptLanguagesForLocale(localeInput: string) {
  let locale = 'en-US';
  try { locale = Intl.getCanonicalLocales(localeInput)[0] || locale; } catch { /* use a stable system-language fallback */ }
  const language = locale.split('-')[0].toLowerCase();
  if (locale === language) locale = language === 'tr' ? 'tr-TR' : language === 'en' ? 'en-US' : locale;
  // Electron/Chromium adds quality weights when serializing Accept-Language.
  const candidates = [locale, language, 'en-US', 'en'];
  const seen = new Set<string>();
  return candidates.filter((item) => {
    const base = item.split(';')[0].toLowerCase();
    if (seen.has(base)) return false;
    seen.add(base);
    return true;
  }).join(',');
}

export function acceptLanguageHeaderForLocale(localeInput: string) {
  return acceptLanguagesForLocale(localeInput).split(',').map((language, index) =>
    index === 0 ? language : `${language};q=${(1 - index / 10).toFixed(1)}`,
  ).join(',');
}
