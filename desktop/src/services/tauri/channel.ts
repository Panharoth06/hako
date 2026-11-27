export type ChannelListener<T> = (payload: T) => void;

export class IpcChannel<T> {
  private listeners = new Set<ChannelListener<T>>();
  private closed = false;

  onmessage: ChannelListener<T> | null = null;

  subscribe(listener: ChannelListener<T>): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(payload: T): void {
    if (this.closed) return;
    if (this.onmessage) {
      this.onmessage(payload);
    }
    for (const listener of this.listeners) {
      listener(payload);
    }
  }

  close(): void {
    this.closed = true;
    this.onmessage = null;
    this.listeners.clear();
  }

  get isClosed(): boolean {
    return this.closed;
  }
}
