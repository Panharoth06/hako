import { computed } from 'vue';

export interface PlatformShortcuts {
  isMac: Readonly<{ value: boolean }>;
  modKey: Readonly<{ value: string }>;
  formatShortcut: (key: string) => string;
  isCommandShortcut: (event: KeyboardEvent, key: string) => boolean;
}

export function detectMacPlatform(platformOverride?: string): boolean {
  if (platformOverride !== undefined) {
    return /mac|darwin/i.test(platformOverride);
  }
  if (typeof navigator === 'undefined') {
    return false;
  }
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const raw = nav.userAgentData?.platform || navigator.platform || navigator.userAgent || '';
  return /mac|iphone|ipad|ipod/i.test(raw);
}

export function usePlatformShortcuts(platformOverride?: string): PlatformShortcuts {
  const isMac = computed(() => detectMacPlatform(platformOverride));
  const modKey = computed(() => (isMac.value ? '⌘' : 'Ctrl'));

  function formatShortcut(key: string): string {
    const normalized = key.toUpperCase();
    return isMac.value ? `${modKey.value}${normalized}` : `${modKey.value}+${normalized}`;
  }

  function isCommandShortcut(event: KeyboardEvent, key: string): boolean {
    const matchesKey = event.key.toLowerCase() === key.toLowerCase();
    if (!matchesKey) return false;
    return isMac.value ? event.metaKey && !event.ctrlKey : event.ctrlKey || event.metaKey;
  }

  return {
    isMac,
    modKey,
    formatShortcut,
    isCommandShortcut,
  };
}
