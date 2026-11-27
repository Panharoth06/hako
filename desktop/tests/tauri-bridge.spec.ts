import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IpcChannel } from '@/services/tauri/channel';
import {
  createTauriBridgeClient,
  normalizeByteChunk,
  normalizeTerminalEvent,
} from '@/services/tauri/client';
import type { ContainerLogBatch, ImagePullProgress, TerminalStreamEvent } from '@/types/ipc';

describe('Tauri IPC Channel bridge', () => {
  beforeEach(() => {
    let nextId = 1;
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        invoke: vi.fn(),
        transformCallback: vi.fn(() => nextId++),
      },
    });
  });

  afterEach(() => {
    delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  it('bridges @tauri-apps/api Channel payloads into IpcChannel for logs', async () => {
    const invokeSpy = vi.fn(async (_cmd: string, args?: Record<string, unknown>) => {
      const ch = args?.channel as { onmessage?: (msg: unknown) => void };
      ch.onmessage?.({
        sessionId: 'log-1',
        entries: [{ timestamp: '2026-11-27T00:00:00.000Z', stream: 'stdout', message: 'ready' }],
        droppedCount: 0,
      });
      return 'log-1';
    });

    const client = createTauriBridgeClient(invokeSpy);
    const ipcChannel = new IpcChannel<ContainerLogBatch>();
    const received: ContainerLogBatch[] = [];
    ipcChannel.subscribe((batch) => received.push(batch));

    const sid = await client.logsStart({ serverId: 'srv-1', containerId: 'ctr-1' }, ipcChannel);
    expect(sid).toBe('log-1');
    expect(received).toHaveLength(1);
    expect(received[0]?.entries[0]?.message).toBe('ready');
  });

  it('normalizes TerminalStreamEvent output byte arrays into Uint8Array and sends array on write', async () => {
    const invokeSpy = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'terminal_open') {
        const ch = args?.channel as { onmessage?: (msg: unknown) => void };
        ch.onmessage?.({ type: 'output', data: [104, 105] });
        ch.onmessage?.({ type: 'exit', exitCode: 0 });
        return 'term-1';
      }
      return undefined;
    });

    const client = createTauriBridgeClient(invokeSpy);
    const ipcChannel = new IpcChannel<TerminalStreamEvent>();
    const events: TerminalStreamEvent[] = [];
    ipcChannel.subscribe((evt) => events.push(evt));

    await client.terminalOpen(
      { serverId: 'srv-1', containerId: 'ctr-1', cols: 80, rows: 24 },
      ipcChannel,
    );

    expect(events[0]?.type).toBe('output');
    if (events[0]?.type === 'output') {
      expect(events[0].data).toBeInstanceOf(Uint8Array);
      expect(Array.from(events[0].data)).toEqual([104, 105]);
    }
    expect(events[1]).toEqual({ type: 'exit', exitCode: 0 });

    await client.terminalWrite('term-1', new Uint8Array([108, 115, 10]));
    expect(invokeSpy).toHaveBeenCalledWith('terminal_write', {
      sessionId: 'term-1',
      data: [108, 115, 10],
    });
  });

  it('normalizes base64 and array byte chunks consistently', () => {
    expect(Array.from(normalizeByteChunk([65, 66]))).toEqual([65, 66]);
    expect(Array.from(normalizeByteChunk('QUI='))).toEqual([65, 66]);
    expect(normalizeTerminalEvent({ type: 'closed' })).toEqual({ type: 'closed' });
  });

  it('bridges image_pull stream frames and invokes image_pull_cancel with sessionId', async () => {
    const invokeSpy = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'image_pull') {
        const ch = args?.channel as { onmessage?: (msg: unknown) => void };
        ch.onmessage?.({
          status: 'Downloading',
          id: 'layer-1',
          progressDetail: { current: 512, total: 1024 },
          done: false,
        });
        return 'pull-42';
      }
      return undefined;
    });

    const client = createTauriBridgeClient(invokeSpy);
    const ipcChannel = new IpcChannel<ImagePullProgress>();
    const frames: ImagePullProgress[] = [];
    ipcChannel.subscribe((frame) => frames.push(frame));

    const sid = await client.imagePull('srv-1', 'redis:7-alpine', ipcChannel);
    expect(sid).toBe('pull-42');
    expect(frames).toHaveLength(1);
    expect(frames[0]?.progressDetail).toEqual({ current: 512, total: 1024 });

    await client.imagePullCancel(sid);
    expect(invokeSpy).toHaveBeenCalledWith('image_pull_cancel', { sessionId: 'pull-42' });

    await client.hostMetricsHistory('srv-1');
    expect(invokeSpy).toHaveBeenCalledWith('host_metrics_history', { serverId: 'srv-1' });

    await client.hostMetricsSample('srv-1');
    expect(invokeSpy).toHaveBeenCalledWith('host_metrics_sample', { serverId: 'srv-1' });

    await client.dockerEventsHistory();
    expect(invokeSpy).toHaveBeenCalledWith('docker_events_history', { serverId: null });

    await client.dockerEventsHistory('srv-1');
    expect(invokeSpy).toHaveBeenCalledWith('docker_events_history', { serverId: 'srv-1' });
  });
});
