function isSecureOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  } catch {
    return false;
  }
}

export const DEFAULT_MANUAL_LOCATION_ACCURACY = 100;
export const MAX_MANUAL_LOCATION_LABEL_LENGTH = 80;

export type ManualLocationConfig = {
  enabled: boolean;
  latitude: number | null;
  longitude: number | null;
  accuracy: number;
  label: string;
};

export type GeolocationFallbackState =
  | {
      active: true;
      permission: 'allow';
      hasApiKey: boolean;
      latitude: number;
      longitude: number;
      accuracy: number;
      label: string;
    }
  | {
      active: false;
      permission: 'ask' | 'allow' | 'block';
      hasApiKey: boolean;
    };

export function isValidLatitude(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= -90 && value <= 90;
}

export function isValidLongitude(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= -180 && value <= 180;
}

export function isValidAccuracy(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 100_000;
}

export function resolveManualLocationForOrigin(input: {
  origin: string | null;
  permission: 'ask' | 'allow' | 'block';
  manual: ManualLocationConfig;
  hasApiKey: boolean;
}): GeolocationFallbackState {
  const { origin, permission, manual, hasApiKey } = input;
  if (
    !origin ||
    !isSecureOrigin(origin) ||
    permission !== 'allow' ||
    !manual.enabled ||
    !isValidLatitude(manual.latitude) ||
    !isValidLongitude(manual.longitude)
  ) {
    return { active: false, permission, hasApiKey };
  }
  const accuracy = isValidAccuracy(manual.accuracy) ? manual.accuracy : DEFAULT_MANUAL_LOCATION_ACCURACY;
  const label = typeof manual.label === 'string' ? manual.label.trim().slice(0, MAX_MANUAL_LOCATION_LABEL_LENGTH) : '';
  return {
    active: true,
    permission: 'allow',
    hasApiKey,
    latitude: manual.latitude,
    longitude: manual.longitude,
    accuracy,
    label,
  };
}
