export type UnlistenFn = () => void;

type Event<T> = { payload: T };

export function invoke<T = unknown>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (window.bagini) return window.bagini.invoke(command, args) as Promise<T>;
  return import('@tauri-apps/api/core').then(({ invoke: tauriInvoke }) => tauriInvoke<T>(command, args));
}

export async function listen<T>(channel: string, callback: (event: Event<T>) => void): Promise<UnlistenFn> {
  if (window.bagini) return window.bagini.listen(channel, (payload) => callback({ payload: payload as T }));
  const { listen: tauriListen } = await import('@tauri-apps/api/event');
  return tauriListen<T>(channel, callback);
}
