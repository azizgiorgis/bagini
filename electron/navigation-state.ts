export type NavigationAvailability = { canGoBack: boolean; canGoForward: boolean };

export function navigationAvailability(history: {
  canGoBack: () => boolean;
  canGoForward: () => boolean;
}): NavigationAvailability {
  try {
    return { canGoBack: history.canGoBack(), canGoForward: history.canGoForward() };
  } catch {
    // A WebContents can be destroyed between an event and a snapshot.
    return { canGoBack: false, canGoForward: false };
  }
}
