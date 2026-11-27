import { computed, getCurrentInstance, onUnmounted, ref } from 'vue';
import { IpcChannel } from '@/services/tauri/channel';
import { getIpcClient, toAppError } from '@/services/tauri/client';
import type { AppError, TerminalStreamEvent } from '@/types/ipc';

export type TerminalTabStatus = 'connecting' | 'open' | 'exited' | 'error' | 'closed';

export interface TerminalTabSession {
  tabId: string;
  title: string;
  serverId: string;
  containerId: string;
  sessionId: string | null;
  status: TerminalTabStatus;
  exitCode: number | null;
  error: AppError | null;
}

export type TerminalOutputSink = (data: Uint8Array) => void;

export function useTerminal() {
  const tabs = ref<TerminalTabSession[]>([]);
  const activeTabId = ref<string | null>(null);

  const channels = new Map<string, IpcChannel<TerminalStreamEvent>>();
  const outputSinks = new Map<string, TerminalOutputSink>();
  const pendingOutputs = new Map<string, Uint8Array[]>();
  const closedTabIds = new Set<string>();
  const encoder = new TextEncoder();
  let disposed = false;

  const activeTab = computed<TerminalTabSession | null>(() => {
    if (!activeTabId.value) return tabs.value[0] ?? null;
    return tabs.value.find((t) => t.tabId === activeTabId.value) ?? tabs.value[0] ?? null;
  });

  function updateTab(tabId: string, patch: Partial<TerminalTabSession>) {
    tabs.value = tabs.value.map((t) => (t.tabId === tabId ? { ...t, ...patch } : t));
  }

  function registerOutputSink(tabId: string, sink: TerminalOutputSink) {
    outputSinks.set(tabId, sink);
    const queued = pendingOutputs.get(tabId);
    if (queued && queued.length > 0) {
      pendingOutputs.delete(tabId);
      for (const chunk of queued) {
        sink(chunk);
      }
    }
  }

  function unregisterOutputSink(tabId: string) {
    outputSinks.delete(tabId);
    pendingOutputs.delete(tabId);
  }

  async function openTab(
    serverId: string,
    containerId: string,
    title: string,
    cols = 80,
    rows = 24,
    command: string[] = ['/bin/sh'],
  ): Promise<string> {
    const tabId = `term-tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    if (disposed) return tabId;

    const nextTab: TerminalTabSession = {
      tabId,
      title,
      serverId,
      containerId,
      sessionId: null,
      status: 'connecting',
      exitCode: null,
      error: null,
    };
    tabs.value = [...tabs.value, nextTab];
    activeTabId.value = tabId;

    const channel = new IpcChannel<TerminalStreamEvent>();
    channels.set(tabId, channel);
    channel.onmessage = (event) => {
      switch (event.type) {
        case 'output': {
          const sink = outputSinks.get(tabId);
          if (sink) {
            sink(event.data);
          } else {
            const queue = pendingOutputs.get(tabId) ?? [];
            if (queue.length < 64) {
              queue.push(event.data);
              pendingOutputs.set(tabId, queue);
            }
          }
          break;
        }
        case 'exit':
          updateTab(tabId, { status: 'exited', exitCode: event.exitCode });
          break;
        case 'error':
          updateTab(tabId, { status: 'error', error: event.error });
          break;
        case 'closed':
          updateTab(tabId, { status: 'closed' });
          break;
      }
    };

    try {
      const sessionId = await getIpcClient().terminalOpen(
        {
          serverId,
          containerId,
          command,
          cols,
          rows,
        },
        channel,
      );
      if (disposed || closedTabIds.has(tabId) || channel.isClosed) {
        channel.close();
        channels.delete(tabId);
        pendingOutputs.delete(tabId);
        try {
          await getIpcClient().terminalClose(sessionId);
        } catch {
          // Ignore close errors during teardown
        }
        return tabId;
      }
      updateTab(tabId, { sessionId, status: 'open' });
    } catch (err) {
      channel.close();
      channels.delete(tabId);
      pendingOutputs.delete(tabId);
      if (!disposed && !closedTabIds.has(tabId)) {
        updateTab(tabId, {
          status: 'error',
          error: toAppError(err, serverId),
        });
      }
    }

    return tabId;
  }

  async function sendInput(tabId: string, input: string | Uint8Array): Promise<void> {
    const tab = tabs.value.find((t) => t.tabId === tabId);
    if (!tab?.sessionId || tab.status !== 'open') return;
    const bytes = typeof input === 'string' ? encoder.encode(input) : input;
    await getIpcClient().terminalWrite(tab.sessionId, bytes);
  }

  async function resizeTab(tabId: string, cols: number, rows: number): Promise<void> {
    const tab = tabs.value.find((t) => t.tabId === tabId);
    if (!tab?.sessionId || tab.status !== 'open') return;
    if (cols <= 0 || rows <= 0) return;
    await getIpcClient().terminalResize(tab.sessionId, { cols, rows });
  }

  async function closeTab(tabId: string): Promise<void> {
    closedTabIds.add(tabId);
    const tab = tabs.value.find((t) => t.tabId === tabId);
    const channel = channels.get(tabId);
    if (channel) {
      channel.close();
      channels.delete(tabId);
    }
    outputSinks.delete(tabId);
    pendingOutputs.delete(tabId);

    if (tab?.sessionId) {
      try {
        await getIpcClient().terminalClose(tab.sessionId);
      } catch {
        // Ignore close errors during teardown
      }
    }

    tabs.value = tabs.value.filter((t) => t.tabId !== tabId);
    if (activeTabId.value === tabId) {
      activeTabId.value = tabs.value[0]?.tabId ?? null;
    }
  }

  async function closeAll() {
    const allIds = tabs.value.map((t) => t.tabId);
    await Promise.all(allIds.map((id) => closeTab(id)));
  }

  if (getCurrentInstance()) {
    onUnmounted(() => {
      disposed = true;
      void closeAll();
    });
  }

  return {
    tabs,
    activeTabId,
    activeTab,
    registerOutputSink,
    unregisterOutputSink,
    openTab,
    sendInput,
    resizeTab,
    closeTab,
    closeAll,
  };
}
