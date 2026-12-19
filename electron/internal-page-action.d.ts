export type InternalPageAction = 'open' | 'activate' | 'none';
export function internalPageAction(hasOpenPage: boolean, isActivePage: boolean): InternalPageAction;
