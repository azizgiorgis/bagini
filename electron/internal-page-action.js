export function internalPageAction(hasOpenPage, isActivePage) {
  if (isActivePage) return 'none';
  return hasOpenPage ? 'activate' : 'open';
}
