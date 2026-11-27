import { describe, expect, it, vi } from 'vitest';
import {
  setUpdaterTransport,
  useAppUpdater,
  type UpdateHandle,
} from '@/composables/useAppUpdater';

describe('useAppUpdater', () => {
  it('marks up-to-date when no newer version is published', async () => {
    setUpdaterTransport({
      isSupported: () => true,
      getCurrentVersion: async () => '0.1.0',
      check: async () => null,
      relaunch: async () => {},
    });

    const updater = useAppUpdater();
    const found = await updater.checkForUpdates();

    expect(found).toBe(false);
    expect(updater.currentVersion.value).toBe('0.1.0');
    expect(updater.status.value).toBe('up-to-date');
    expect(updater.bannerVisible.value).toBe(false);
  });

  it('tracks download progress and relaunches when installing an update', async () => {
    const relaunchMock = vi.fn(async () => {});
    const handle: UpdateHandle = {
      version: '0.2.0',
      body: 'Cross-platform release support',
      downloadAndInstall: async (onEvent) => {
        onEvent?.({ event: 'Started', data: { contentLength: 200 } });
        onEvent?.({ event: 'Progress', data: { chunkLength: 100 } });
        expect(useAppUpdater().progressPercent.value).toBe(50);
        onEvent?.({ event: 'Finished' });
      },
    };

    setUpdaterTransport({
      isSupported: () => true,
      getCurrentVersion: async () => '0.1.0',
      check: async () => handle,
      relaunch: relaunchMock,
    });

    const updater = useAppUpdater();
    const found = await updater.checkForUpdates();

    expect(found).toBe(true);
    expect(updater.status.value).toBe('available');
    expect(updater.availableVersion.value).toBe('0.2.0');
    expect(updater.releaseNotes.value).toBe('Cross-platform release support');
    expect(updater.bannerVisible.value).toBe(true);

    await updater.installUpdateAndRelaunch();

    expect(updater.status.value).toBe('ready');
    expect(updater.progressPercent.value).toBe(100);
    expect(relaunchMock).toHaveBeenCalledTimes(1);
  });

  it('hides banner on dismiss without clearing available version', async () => {
    setUpdaterTransport({
      isSupported: () => true,
      getCurrentVersion: async () => '0.1.0',
      check: async () => ({
        version: '0.2.0',
        downloadAndInstall: async () => {},
      }),
      relaunch: async () => {},
    });

    const updater = useAppUpdater();
    await updater.checkForUpdates();
    expect(updater.bannerVisible.value).toBe(true);

    updater.dismissUpdateBanner();
    expect(updater.bannerVisible.value).toBe(false);
    expect(updater.availableVersion.value).toBe('0.2.0');
  });

  it('captures errors cleanly on explicit checks and stays quiet on silent startup checks', async () => {
    setUpdaterTransport({
      isSupported: () => true,
      getCurrentVersion: async () => '0.1.0',
      check: async () => {
        throw new Error('Network unreachable');
      },
      relaunch: async () => {},
    });

    const updater = useAppUpdater();
    await updater.checkForUpdates({ silent: true });
    expect(updater.status.value).toBe('idle');
    expect(updater.errorMessage.value).toBeNull();

    await updater.checkForUpdates();
    expect(updater.status.value).toBe('error');
    expect(updater.errorMessage.value).toBe('Network unreachable');
  });

  it('falls back cleanly when running outside Tauri', async () => {
    setUpdaterTransport({
      isSupported: () => false,
      getCurrentVersion: async () => '0.1.0',
      check: async () => {
        throw new Error('Should not be called outside Tauri');
      },
      relaunch: async () => {},
    });

    const updater = useAppUpdater();
    const found = await updater.checkForUpdates();
    expect(found).toBe(false);
    expect(updater.status.value).toBe('up-to-date');
  });
});
