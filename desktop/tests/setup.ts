import { afterEach, beforeEach } from 'vitest';
import { clearHostMetricsHistory } from '@/composables/useMetrics';
import { resetUpdaterState, setUpdaterTransport } from '@/composables/useAppUpdater';
import { setIpcClient } from '@/services/tauri/client';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

if (
  typeof globalThis.localStorage === 'undefined' ||
  typeof globalThis.localStorage?.clear !== 'function'
) {
  const mem = createMemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', { value: mem, configurable: true });
  if (typeof window !== 'undefined') {
    Object.defineProperty(window, 'localStorage', { value: mem, configurable: true });
  }
}

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

if (typeof HTMLElement !== 'undefined') {
  const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  const origClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');

  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      const role = this.getAttribute?.('role');
      if (role === 'grid' || role === 'log') return 900;
      return origClientWidth?.get ? origClientWidth.get.call(this) : 0;
    },
  });

  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get() {
      const role = this.getAttribute?.('role');
      if (role === 'grid' || role === 'log') return 480;
      return origClientHeight?.get ? origClientHeight.get.call(this) : 0;
    },
  });
}

beforeEach(() => {
  localStorage.clear();
  clearHostMetricsHistory();
  const root = document.documentElement;
  root.classList.remove('dark');
  delete root.dataset.theme;
  delete root.dataset.accent;
  delete root.dataset.density;
  delete root.dataset.reducedMotion;
  delete root.dataset.contrast;
  root.style.removeProperty('--dv-font-scale');
  setIpcClient(null);
  setUpdaterTransport(null);
  resetUpdaterState();
});

afterEach(() => {
  setIpcClient(null);
  setUpdaterTransport(null);
  resetUpdaterState();
});
