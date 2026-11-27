import { Channel as TauriChannel, invoke as tauriInvoke } from '@tauri-apps/api/core';
import { listen as tauriListen } from '@tauri-apps/api/event';
import type {
  AppError,
  ConnectionStatus,
  Container,
  ContainerActionType,
  ContainerDetails,
  ContainerFilters,
  ContainerLogBatch,
  ContainerStatsFrame,
  DockerEvent,
  DockerImage,
  DockerNetwork,
  DockerVolume,
  HealthStatus,
  HostMetricsFrame,
  ImagePruneResult,
  ImagePullProgress,
  LogRequest,
  MtlsEnrollConfig,
  NetworkCreateConfig,
  PinnedCertificate,
  Server,
  ServerConfig,
  ServerInfo,
  SshHostEntry,
  SshServerConfig,
  StorageClearScope,
  StorageSummary,
  TerminalConfig,
  TerminalDimensions,
  TerminalStreamEvent,
  UserPreferences,
  VolumeCreateConfig,
  VolumePruneResult,
} from '@/types/ipc';
import type { IpcChannel } from './channel';
import { createMockIpcAdapter } from './mockAdapter';

export class IpcClientError extends Error {
  readonly appError: AppError;

  constructor(appError: AppError) {
    super(appError.message);
    this.name = 'IpcClientError';
    this.appError = appError;
  }
}

export function isAppError(value: unknown): value is AppError {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.code === 'string' &&
    typeof candidate.message === 'string' &&
    typeof candidate.retryable === 'boolean'
  );
}

export function toAppError(err: unknown, serverId?: string): AppError {
  if (err instanceof IpcClientError) {
    return err.appError;
  }
  if (isAppError(err)) {
    return err;
  }
  if (err instanceof Error) {
    return {
      code: 'OPERATION_FAILED',
      message: err.message,
      serverId,
      retryable: true,
    };
  }
  return {
    code: 'OPERATION_FAILED',
    message: 'An unexpected operation failure occurred.',
    serverId,
    retryable: true,
  };
}

export interface HakoIpcClient {
  sshHostsDiscover(): Promise<SshHostEntry[]>;
  serverAddSsh(config: SshServerConfig): Promise<Server>;
  serverEnroll(config: MtlsEnrollConfig): Promise<Server>;
  serverAdd(config: ServerConfig): Promise<Server>;
  serverRemove(serverId: string): Promise<void>;
  serverConnect(serverId: string): Promise<ConnectionStatus>;
  serverDisconnect(serverId: string): Promise<void>;
  serverList(): Promise<Server[]>;
  serverHealth(serverId: string): Promise<HealthStatus>;
  serverInfo(serverId: string): Promise<ServerInfo>;

  containerList(serverId: string, filters?: ContainerFilters): Promise<Container[]>;
  containerInspect(serverId: string, containerId: string): Promise<ContainerDetails>;
  containerAction(
    serverId: string,
    containerId: string,
    action: ContainerActionType,
    options?: { timeoutSeconds?: number; force?: boolean },
  ): Promise<void>;

  imageList(serverId: string): Promise<DockerImage[]>;
  imagePull(
    serverId: string,
    reference: string,
    channel: IpcChannel<ImagePullProgress>,
  ): Promise<string>;
  imagePullCancel(sessionId: string): Promise<void>;
  imageTag(serverId: string, imageId: string, repo: string, tag: string): Promise<void>;
  imageRemove(serverId: string, imageId: string, force?: boolean): Promise<void>;
  imagePrune(serverId: string, allUnused: boolean): Promise<ImagePruneResult>;

  volumeList(serverId: string): Promise<DockerVolume[]>;
  volumeCreate(serverId: string, config: VolumeCreateConfig): Promise<DockerVolume>;
  volumeRemove(serverId: string, name: string, force?: boolean): Promise<void>;
  volumePrune(serverId: string): Promise<VolumePruneResult>;

  networkList(serverId: string): Promise<DockerNetwork[]>;
  networkCreate(serverId: string, config: NetworkCreateConfig): Promise<DockerNetwork>;
  networkRemove(serverId: string, networkId: string): Promise<void>;
  networkConnect(serverId: string, networkId: string, containerId: string): Promise<void>;
  networkDisconnect(serverId: string, networkId: string, containerId: string): Promise<void>;

  containerStatsHistory(serverId: string, containerId: string): Promise<ContainerStatsFrame[]>;
  containerStatsStart(
    serverId: string,
    containerIds: string[],
    channel: IpcChannel<ContainerStatsFrame>,
  ): Promise<string>;
  containerStatsStop(sessionId: string): Promise<void>;

  hostMetricsHistory(serverId: string): Promise<HostMetricsFrame[]>;
  hostMetricsSample(serverId: string): Promise<HostMetricsFrame>;
  hostMetricsStart(
    serverId: string,
    intervalSeconds: number,
    channel: IpcChannel<HostMetricsFrame>,
  ): Promise<string>;
  hostMetricsStop(sessionId: string): Promise<void>;

  dockerEventsHistory(serverId?: string): Promise<DockerEvent[]>;
  dockerEventsStart(serverId: string, channel: IpcChannel<DockerEvent>): Promise<string>;
  dockerEventsStop(sessionId: string): Promise<void>;

  logsHistory(serverId: string, containerId: string, limit?: number): Promise<ContainerLogEntry[]>;
  logsStart(request: LogRequest, channel: IpcChannel<ContainerLogBatch>): Promise<string>;
  logsStop(sessionId: string): Promise<void>;

  terminalOpen(config: TerminalConfig, channel: IpcChannel<TerminalStreamEvent>): Promise<string>;
  terminalWrite(sessionId: string, data: Uint8Array): Promise<void>;
  terminalResize(sessionId: string, dimensions: TerminalDimensions): Promise<void>;
  terminalClose(sessionId: string): Promise<void>;

  preferencesGet(): Promise<UserPreferences>;
  preferencesSet(prefs: Partial<UserPreferences>): Promise<UserPreferences>;
  certificatesList(): Promise<PinnedCertificate[]>;
  storageSummary(): Promise<StorageSummary>;
  storageClearCache(): Promise<StorageSummary>;
  storageClearHistory(scope: StorageClearScope): Promise<StorageSummary>;
}

interface TauriInternals {
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: TauriInternals;
  }
}

export function normalizeByteChunk(raw: unknown): Uint8Array {
  if (raw instanceof Uint8Array) {
    return raw;
  }
  if (raw instanceof ArrayBuffer) {
    return new Uint8Array(raw);
  }
  if (Array.isArray(raw)) {
    return Uint8Array.from(raw);
  }
  if (typeof raw === 'string') {
    if (typeof atob === 'function') {
      const bin = atob(raw);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        out[i] = bin.charCodeAt(i);
      }
      return out;
    }
    return new TextEncoder().encode(raw);
  }
  return new Uint8Array();
}

export function normalizeTerminalEvent(raw: unknown): TerminalStreamEvent {
  if (raw && typeof raw === 'object' && 'type' in raw) {
    const evt = raw as { type: string; data?: unknown; exitCode?: number; error?: AppError };
    if (evt.type === 'output') {
      return { type: 'output', data: normalizeByteChunk(evt.data) };
    }
    if (evt.type === 'exit') {
      return { type: 'exit', exitCode: evt.exitCode ?? 0 };
    }
    if (evt.type === 'error' && evt.error) {
      return { type: 'error', error: evt.error };
    }
  }
  return { type: 'closed' };
}

function bridgeTauriChannel<T>(
  ipcChannel: IpcChannel<T>,
  transform?: (raw: unknown) => T,
): TauriChannel<unknown> {
  const channel = new TauriChannel<unknown>();
  channel.onmessage = (payload: unknown) => {
    if (ipcChannel.isClosed) return;
    ipcChannel.emit(transform ? transform(payload) : (payload as T));
  };
  return channel;
}

export function createTauriBridgeClient(
  invokeOverride?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>,
): HakoIpcClient {
  const invoke = <T>(cmd: string, args?: Record<string, unknown>) =>
    invokeOverride ? invokeOverride<T>(cmd, args) : tauriInvoke<T>(cmd, args);

  return {
    sshHostsDiscover: () => invoke<SshHostEntry[]>('ssh_hosts_discover'),
    serverAddSsh: (config) => invoke<Server>('server_add_ssh', { config }),
    serverEnroll: (config) => invoke<Server>('server_enroll', { config }),
    serverAdd: (config) => invoke<Server>('server_add', { config }),
    serverRemove: (serverId) => invoke<void>('server_remove', { serverId }),
    serverConnect: (serverId) => invoke<ConnectionStatus>('server_connect', { serverId }),
    serverDisconnect: (serverId) => invoke<void>('server_disconnect', { serverId }),
    serverList: () => invoke<Server[]>('server_list'),
    serverHealth: (serverId) => invoke<HealthStatus>('server_health', { serverId }),
    serverInfo: (serverId) => invoke<ServerInfo>('server_info', { serverId }),
    containerList: (serverId, filters) =>
      invoke<Container[]>('container_list', { serverId, filters }),
    containerInspect: (serverId, containerId) =>
      invoke<ContainerDetails>('container_inspect', { serverId, containerId }),
    containerAction: (serverId, containerId, action, options) =>
      invoke<void>(`container_${action}`, { serverId, containerId, ...options }),
    imageList: (serverId) => invoke<DockerImage[]>('image_list', { serverId }),
    imagePull: (serverId, reference, channel) =>
      invoke<string>('image_pull', {
        serverId,
        reference,
        channel: bridgeTauriChannel(channel),
      }),
    imagePullCancel: (sessionId) => invoke<void>('image_pull_cancel', { sessionId }),
    imageTag: (serverId, imageId, repo, tag) =>
      invoke<void>('image_tag', { serverId, imageId, repo, tag }),
    imageRemove: (serverId, imageId, force) =>
      invoke<void>('image_remove', { serverId, imageId, force: Boolean(force) }),
    imagePrune: (serverId, allUnused) =>
      invoke<ImagePruneResult>('image_prune', { serverId, allUnused }),
    volumeList: (serverId) => invoke<DockerVolume[]>('volume_list', { serverId }),
    volumeCreate: (serverId, config) => invoke<DockerVolume>('volume_create', { serverId, config }),
    volumeRemove: (serverId, name, force) =>
      invoke<void>('volume_remove', { serverId, name, force: Boolean(force) }),
    volumePrune: (serverId) => invoke<VolumePruneResult>('volume_prune', { serverId }),
    networkList: (serverId) => invoke<DockerNetwork[]>('network_list', { serverId }),
    networkCreate: (serverId, config) =>
      invoke<DockerNetwork>('network_create', { serverId, config }),
    networkRemove: (serverId, networkId) => invoke<void>('network_remove', { serverId, networkId }),
    networkConnect: (serverId, networkId, containerId) =>
      invoke<void>('network_connect', { serverId, networkId, containerId }),
    networkDisconnect: (serverId, networkId, containerId) =>
      invoke<void>('network_disconnect', { serverId, networkId, containerId }),
    containerStatsHistory: (serverId, containerId) =>
      invoke<ContainerStatsFrame[]>('container_stats_history', { serverId, containerId }),
    containerStatsStart: (serverId, containerIds, channel) =>
      invoke<string>('container_stats_start', {
        serverId,
        containerIds,
        channel: bridgeTauriChannel(channel),
      }),
    containerStatsStop: (sessionId) => invoke<void>('container_stats_stop', { sessionId }),
    hostMetricsHistory: (serverId) =>
      invoke<HostMetricsFrame[]>('host_metrics_history', { serverId }),
    hostMetricsSample: (serverId) =>
      invoke<HostMetricsFrame>('host_metrics_sample', { serverId }),
    hostMetricsStart: (serverId, intervalSeconds, channel) =>
      invoke<string>('host_metrics_start', {
        serverId,
        intervalSeconds,
        channel: bridgeTauriChannel(channel),
      }),
    hostMetricsStop: (sessionId) => invoke<void>('host_metrics_stop', { sessionId }),
    dockerEventsHistory: (serverId) =>
      invoke<DockerEvent[]>('docker_events_history', { serverId: serverId ?? null }),
    dockerEventsStart: (serverId, channel) =>
      invoke<string>('docker_events_start', {
        serverId,
        channel: bridgeTauriChannel(channel),
      }),
    dockerEventsStop: (sessionId) => invoke<void>('docker_events_stop', { sessionId }),
    logsHistory: (serverId, containerId, limit) =>
      invoke<ContainerLogEntry[]>('logs_history', {
        serverId,
        containerId,
        limit: limit ?? null,
      }),
    logsStart: (request, channel) =>
      invoke<string>('logs_start', {
        request,
        channel: bridgeTauriChannel(channel),
      }),
    logsStop: (sessionId) => invoke<void>('logs_stop', { sessionId }),
    terminalOpen: (config, channel) =>
      invoke<string>('terminal_open', {
        config,
        channel: bridgeTauriChannel(channel, normalizeTerminalEvent),
      }),
    terminalWrite: (sessionId, data) =>
      invoke<void>('terminal_write', { sessionId, data: Array.from(data) }),
    terminalResize: (sessionId, dimensions) =>
      invoke<void>('terminal_resize', { sessionId, dimensions }),
    terminalClose: (sessionId) => invoke<void>('terminal_close', { sessionId }),
    preferencesGet: () => invoke<UserPreferences>('preferences_get'),
    preferencesSet: (prefs) => invoke<UserPreferences>('preferences_set', { prefs }),
    certificatesList: () => invoke<PinnedCertificate[]>('certificates_list'),
    storageSummary: () => invoke<StorageSummary>('storage_summary'),
    storageClearCache: () => invoke<StorageSummary>('storage_clear_cache'),
    storageClearHistory: (scope) => invoke<StorageSummary>('storage_clear_history', { scope }),
  };
}

export async function subscribeConnectionStatus(
  onStatus: (status: ConnectionStatus) => void,
): Promise<() => void> {
  if (typeof window === 'undefined' || !window.__TAURI_INTERNALS__) {
    return () => {};
  }
  return tauriListen<ConnectionStatus>('server:connection-status', (event) => {
    onStatus(event.payload);
  });
}

export async function subscribeHealthStatus(
  onHealth: (health: HealthStatus) => void,
): Promise<() => void> {
  if (typeof window === 'undefined' || !window.__TAURI_INTERNALS__) {
    return () => {};
  }
  return tauriListen<HealthStatus>('server:health-status', (event) => {
    onHealth(event.payload);
  });
}

let activeClient: HakoIpcClient | null = null;

export function getIpcClient(): HakoIpcClient {
  if (activeClient) return activeClient;
  if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
    activeClient = createTauriBridgeClient();
    return activeClient;
  }
  activeClient = createMockIpcAdapter();
  return activeClient;
}

export function setIpcClient(client: HakoIpcClient | null): void {
  activeClient = client;
}
