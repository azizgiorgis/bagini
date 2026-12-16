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
