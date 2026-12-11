export {};

declare global {
  interface Window {
    bagini?: {
      invoke(command: string, args?: Record<string, unknown>): Promise<unknown>;
      listen(channel: string, callback: (payload: unknown) => void): () => void;
    };
  }
}
