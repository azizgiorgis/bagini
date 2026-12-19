export type SettingsCategory = { id: string; title: string; keys: readonly string[] };
export const SETTINGS_CATEGORIES: readonly SettingsCategory[];
export function settingsCategoryForKey(key: string): string | null;
export function normalizeSettingsSearch(value: unknown): string;
export function filterSettings<T extends { title?: string; description?: string }>(items: readonly T[], query: string): T[];
export function safeSettingsCategory(hash: string | null | undefined, categories?: readonly { id: string }[]): string | null;
export function parseSettingsPageUrl(value: string): { url: string; category: string | null } | null;
export function menuPageActions(tab?: { url?: string; errorPage?: boolean } | null): { pageActionsEnabled: boolean; zoomEnabled: boolean; isInternal: boolean; isError: boolean };
export function menuActionKeepsOpen(action: string | null | undefined): boolean;
