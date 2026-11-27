import { computed, readonly, ref } from 'vue';
import { getVersion } from '@tauri-apps/api/app';
import { relaunch } from '@tauri-apps/plugin-process';
import { check, type DownloadEvent } from '@tauri-apps/plugin-updater';

export type UpdaterStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'error';

export interface UpdateHandle {
  version: string;
  date?: string;
  body?: string;
  downloadAndInstall: (onEvent?: (event: DownloadEvent) => void) => Promise<void>;
  close?: () => Promise<void>;
}

export interface UpdaterTransport {
  isSupported: () => boolean;
  getCurrentVersion: () => Promise<string>;
  check: () => Promise<UpdateHandle | null>;
  relaunch: () => Promise<void>;
}

function createDefaultTransport(): UpdaterTransport {
  const isTauri = (): boolean =>
    typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);

  return {
    isSupported: isTauri,
    getCurrentVersion: async () => {
      if (!isTauri()) {
        return __HAKO_APP_VERSION__;
      }
      return getVersion();
    },
    check: async () => {
      const update = await check();
      if (!update) return null;
      return {
        version: update.version,
        date: update.date,
        body: update.body,
        downloadAndInstall: (onEvent) => update.downloadAndInstall(onEvent),
        close: () => update.close(),
      };
    },
    relaunch: () => relaunch(),
  };
}

let activeTransport: UpdaterTransport = createDefaultTransport();

const status = ref<UpdaterStatus>('idle');
const currentVersion = ref<string>(__HAKO_APP_VERSION__);
const availableVersion = ref<string | null>(null);
const releaseNotes = ref<string | null>(null);
const releaseDate = ref<string | null>(null);
const errorMessage = ref<string | null>(null);
const downloadedBytes = ref<number>(0);
const totalBytes = ref<number | null>(null);
const dismissed = ref<boolean>(false);
const lastCheckedAt = ref<number | null>(null);
let pendingUpdate: UpdateHandle | null = null;
let startupChecked = false;
let versionLoaded = false;

export function setUpdaterTransport(transport: UpdaterTransport | null): void {
  activeTransport = transport ?? createDefaultTransport();
}

export function resetUpdaterState(): void {
  status.value = 'idle';
  currentVersion.value = __HAKO_APP_VERSION__;
  availableVersion.value = null;
  releaseNotes.value = null;
  releaseDate.value = null;
  errorMessage.value = null;
  downloadedBytes.value = 0;
  totalBytes.value = null;
  dismissed.value = false;
  lastCheckedAt.value = null;
  pendingUpdate = null;
  startupChecked = false;
  versionLoaded = false;
}

function formatUpdaterError(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return 'Unable to check for updates right now.';
}

async function releasePendingHandle(): Promise<void> {
  if (pendingUpdate?.close) {
    try {
      await pendingUpdate.close();
    } catch {
      // Ignore cleanup errors for already-closed resources.
    }
  }
  pendingUpdate = null;
}

export async function loadCurrentVersion(): Promise<string> {
  if (versionLoaded) return currentVersion.value;
  try {
    currentVersion.value = await activeTransport.getCurrentVersion();
    versionLoaded = true;
  } catch {
    currentVersion.value = __HAKO_APP_VERSION__;
  }
  return currentVersion.value;
}

export async function checkForUpdates(options: { silent?: boolean } = {}): Promise<boolean> {
  if (status.value === 'checking' || status.value === 'downloading') {
    return Boolean(pendingUpdate);
  }

  await loadCurrentVersion();
  errorMessage.value = null;

  if (!activeTransport.isSupported()) {
    if (!options.silent) {
      status.value = 'up-to-date';
      lastCheckedAt.value = Date.now();
    }
    return false;
  }

  status.value = 'checking';
  try {
    await releasePendingHandle();
    const update = await activeTransport.check();
    lastCheckedAt.value = Date.now();

    if (!update) {
      availableVersion.value = null;
      releaseNotes.value = null;
      releaseDate.value = null;
      status.value = 'up-to-date';
      return false;
    }

    pendingUpdate = update;
    availableVersion.value = update.version;
    releaseNotes.value = update.body?.trim() ? update.body.trim() : null;
    releaseDate.value = update.date ?? null;
    dismissed.value = false;
    status.value = 'available';
    return true;
  } catch (err) {
    if (options.silent) {
      status.value = 'idle';
    } else {
      errorMessage.value = formatUpdaterError(err);
      status.value = 'error';
    }
    return false;
  }
}

export async function installUpdateAndRelaunch(): Promise<void> {
  if (!pendingUpdate || status.value === 'downloading') return;

  if (status.value === 'ready') {
    await activeTransport.relaunch();
    return;
  }

  errorMessage.value = null;
  downloadedBytes.value = 0;
  totalBytes.value = null;
  status.value = 'downloading';

  try {
    await pendingUpdate.downloadAndInstall((event) => {
      if (event.event === 'Started') {
        totalBytes.value = event.data.contentLength ?? null;
      } else if (event.event === 'Progress') {
        downloadedBytes.value += event.data.chunkLength;
      } else if (event.event === 'Finished') {
        if (totalBytes.value !== null) {
          downloadedBytes.value = totalBytes.value;
        }
      }
    });
    pendingUpdate = null;
    status.value = 'ready';
    await activeTransport.relaunch();
  } catch (err) {
    errorMessage.value = formatUpdaterError(err);
    status.value = 'error';
  }
}

export function maybeCheckOnStartup(): void {
  if (startupChecked) return;
  startupChecked = true;
  void loadCurrentVersion();
  if (!activeTransport.isSupported()) return;
  void checkForUpdates({ silent: true });
}

export function dismissUpdateBanner(): void {
  dismissed.value = true;
}

export function useAppUpdater() {
  const isSupported = computed(() => activeTransport.isSupported());
  const progressPercent = computed<number | null>(() => {
    if (totalBytes.value === null || totalBytes.value <= 0) return null;
    return Math.min(100, Math.round((downloadedBytes.value / totalBytes.value) * 100));
  });
  const bannerVisible = computed(
    () =>
      !dismissed.value &&
      (status.value === 'available' ||
        status.value === 'downloading' ||
        status.value === 'ready'),
  );

  return {
    status: readonly(status),
    currentVersion: readonly(currentVersion),
    availableVersion: readonly(availableVersion),
    releaseNotes: readonly(releaseNotes),
    releaseDate: readonly(releaseDate),
    errorMessage: readonly(errorMessage),
    progressPercent,
    lastCheckedAt: readonly(lastCheckedAt),
    isSupported,
    bannerVisible,
    loadCurrentVersion,
    checkForUpdates,
    installUpdateAndRelaunch,
    maybeCheckOnStartup,
    dismissUpdateBanner,
  };
}
