export type TransportMode = 'ssh' | 'mtls';

export type ConnectionState =
  | 'DISCONNECTED'
  | 'CONNECTING'
  | 'AUTHENTICATING'
  | 'CONNECTED'
  | 'DEGRADED'
  | 'RECONNECTING'
  | 'CERTIFICATE_INVALID'
  | 'UNAUTHORIZED'
  | 'AGENT_UNAVAILABLE'
  | 'DOCKER_UNAVAILABLE'
  | 'CONNECTION_TIMEOUT';

export type AppErrorCode =
  | 'CONNECTION_FAILED'
  | 'AUTHENTICATION_FAILED'
  | 'CERTIFICATE_INVALID'
  | 'PERMISSION_DENIED'
  | 'DOCKER_UNAVAILABLE'
  | 'AGENT_UNAVAILABLE'
  | 'RESOURCE_NOT_FOUND'
  | 'OPERATION_FAILED'
  | 'OPERATION_TIMEOUT'
  | 'STREAM_INTERRUPTED'
  | 'INVALID_REQUEST';

export interface AppError {
  code: AppErrorCode;
  message: string;
  serverId?: string;
  retryable: boolean;
  details?: Record<string, string | number | boolean>;
}

export interface SshHostEntry {
  alias: string;
  hostName: string;
  user: string;
  port: number;
  identityFile?: string;
  proxyJump?: string;
}

export interface SshServerConfig {
  name: string;
  host: string;
  port: number;
  sshHostAlias?: string;
  sshUser: string;
}

export interface MtlsEnrollConfig {
  name: string;
  host: string;
  port: number;
  token: string;
  expectedFingerprint: string;
}

export interface ServerConfig {
  name: string;
  transportMode: TransportMode;
  host: string;
  port: number;
  sshHostAlias?: string;
  sshUser?: string;
}

export interface Server {
  id: string;
  name: string;
  transportMode: TransportMode;
  host: string;
  port: number;
  sshHostAlias?: string;
  sshUser?: string;
  certificateId?: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ServerInfo {
  serverId: string;
  hostname: string;
  osName: string;
  architecture: string;
  dockerVersion: string;
  agentVersion: string;
  uptimeSeconds: number;
  cpuCores: number;
  memoryTotalBytes: number;
}

export interface AgentProcessMetrics {
  rssBytes: number;
  cpuPercent: number;
  memoryLimitBytes: number;
  goroutines: number;
}

export interface HealthStatus {
  serverId: string;
  state: ConnectionState;
  agentReachable: boolean;
  dockerReachable: boolean;
  latencyMs?: number;
  agentMetrics?: AgentProcessMetrics;
  error?: AppError;
  checkedAt: string;
}

export interface ConnectionStatus {
  serverId: string;
  state: ConnectionState;
  error?: AppError;
}

export type ContainerState = 'running' | 'paused' | 'exited' | 'created' | 'restarting' | 'dead';

export interface ContainerPort {
  privatePort: number;
  publicPort?: number;
  protocol: 'tcp' | 'udp';
  ip?: string;
}

export interface Container {
  id: string;
  name: string;
  image: string;
  state: ContainerState;
  status: string;
  cpuPercent: number;
  memoryUsedBytes: number;
  memoryLimitBytes: number;
  ports: ContainerPort[];
  createdAt: string;
  composeProject?: string;
  composeService?: string;
}

export interface ContainerFilters {
  state?: 'all' | 'running' | 'stopped';
  search?: string;
}

export interface ContainerMount {
  type: 'bind' | 'volume' | 'tmpfs';
  source: string;
  destination: string;
  mode: string;
  rw: boolean;
}

export interface ContainerNetworkAttachment {
  networkName: string;
  ipAddress: string;
  gateway: string;
  macAddress: string;
}

export interface ContainerEnvVar {
  key: string;
  value: string;
  sensitive: boolean;
}

export interface ContainerDetails {
  id: string;
  name: string;
  image: string;
  state: ContainerState;
  status: string;
  createdAt: string;
  startedAt?: string;
  command: string[];
  entrypoint: string[];
  workingDir: string;
  restartPolicy: string;
  ports: ContainerPort[];
  mounts: ContainerMount[];
  networks: ContainerNetworkAttachment[];
  env: ContainerEnvVar[];
  labels: Record<string, string>;
}

export type ContainerActionType = 'start' | 'stop' | 'restart' | 'pause' | 'unpause' | 'remove';

export interface DockerImage {
  id: string;
  repoTags: string[];
  repoDigests: string[];
  sizeBytes: number;
  createdAt: string;
  containersCount: number;
  containerNames: string[];
  dangling: boolean;
  architecture?: string;
  os?: string;
  labels: Record<string, string>;
}

export interface ImagePullProgress {
  status: string;
  id?: string;
  progressDetail?: { current: number; total: number };
  done: boolean;
  error?: AppError;
}

export interface ImagePruneResult {
  deletedIds: string[];
  reclaimedBytes: number;
}

export interface DockerVolumeContainerRef {
  id: string;
  name: string;
  destination: string;
  rw: boolean;
}

export interface DockerVolume {
  name: string;
  driver: string;
  mountpoint: string;
  scope: string;
  createdAt: string;
  inUseBy: DockerVolumeContainerRef[];
  sizeBytes?: number;
  labels: Record<string, string>;
}

export interface VolumeCreateConfig {
  name: string;
  driver: string;
  labels?: Record<string, string>;
}

export interface VolumePruneResult {
  deletedNames: string[];
  reclaimedBytes: number;
}

export interface DockerNetworkContainer {
  containerId: string;
  containerName: string;
  ipv4Address: string;
  macAddress: string;
}

export interface DockerNetwork {
  id: string;
  name: string;
  driver: string;
  scope: string;
  internal: boolean;
  isBuiltIn: boolean;
  subnet?: string;
  gateway?: string;
  createdAt: string;
  containers: DockerNetworkContainer[];
  labels: Record<string, string>;
}

export interface NetworkCreateConfig {
  name: string;
  driver: 'bridge' | 'overlay' | 'macvlan';
  subnet?: string;
  gateway?: string;
  internal?: boolean;
}

export interface ContainerStatsFrame {
  containerId: string;
  timestamp: string;
  cpuPercent: number;
  memoryUsedBytes: number;
  memoryLimitBytes: number;
  networkRxBytesPerSec: number;
  networkTxBytesPerSec: number;
  blockReadBytesPerSec: number;
  blockWriteBytesPerSec: number;
}

export interface HostMetricsFrame {
  serverId: string;
  timestamp: string;
  cpuPercent: number;
  loadAvg1: number;
  loadAvg5: number;
  loadAvg15: number;
  memoryUsedBytes: number;
  memoryTotalBytes: number;
  swapUsedBytes: number;
  swapTotalBytes: number;
  diskUsedBytes: number;
  diskTotalBytes: number;
  networkRxBytesPerSec: number;
  networkTxBytesPerSec: number;
  agentRssBytes?: number;
  agentCpuPercent?: number;
  agentMemoryLimitBytes?: number;
  agentGoroutines?: number;
}

export interface DockerEvent {
  id: string;
  serverId: string;
  serverName: string;
  type: 'container' | 'image' | 'volume' | 'network';
  action: string;
  actorName: string;
  actorId: string;
  timestamp: string;
}

export interface LogRequest {
  serverId: string;
  containerId: string;
  tail?: number;
  follow?: boolean;
  timestamps?: boolean;
}

export interface ContainerLogEntry {
  timestamp: string;
  stream: 'stdout' | 'stderr';
  message: string;
}

export interface ContainerLogBatch {
  sessionId: string;
  entries: ContainerLogEntry[];
  droppedCount: number;
}

export interface TerminalConfig {
  serverId: string;
  containerId: string;
  command?: string[];
  user?: string;
  cols: number;
  rows: number;
}

export interface TerminalDimensions {
  cols: number;
  rows: number;
}

export type TerminalStreamEvent =
  | { type: 'output'; data: Uint8Array }
  | { type: 'exit'; exitCode: number }
  | { type: 'error'; error: AppError }
  | { type: 'closed' };

export type ThemePreference = 'light' | 'dark' | 'system';

export type AccentPreference = 'monochrome' | 'steel' | 'teal' | 'amber';

export type DensityPreference = 'compact' | 'default' | 'comfortable';

export type TerminalThemePreference =
  'auto' | 'tokyo-night' | 'nord' | 'one-dark' | 'solarized-light';

export type MonitoringTimelineMinutes = 1 | 5 | 15 | 30 | 60;

export type RetentionDays = 1 | 3 | 7 | 14 | 30;

export type StorageClearScope = 'events' | 'logs' | 'all';

export interface StorageSummary {
  dbPath: string;
  dbBytes: number;
  cacheBytes: number;
  totalBytes: number;
  eventsCount: number;
  eventsBytes: number;
  logsCount: number;
  logsBytes: number;
  metricsCount: number;
  metricsBytes: number;
  statsCount: number;
  statsBytes: number;
  historyCount: number;
  historyBytes: number;
}

export interface UserPreferences {
  theme: ThemePreference;
  accent: AccentPreference;
  uiFontScale: number;
  density: DensityPreference;
  reducedMotion: boolean;
  highContrast: boolean;
  terminalTheme: TerminalThemePreference;
  metricsIntervalSeconds: number;
  metricsTimelineMinutes: number;
  logTailCap: number;
  terminalFontSize: number;
  reconnectOnStartup: boolean;
  backgroundContainerStats?: boolean;
  lastSelectedServerId?: string | null;
  lastConnectedServerIds: string[];
  eventsRetentionDays: number;
  logsRetentionDays: number;
}

export interface PinnedCertificate {
  id: string;
  serverId: string;
  serverName: string;
  host: string;
  serverFingerprintSha256: string;
  clientFingerprintSha256: string;
  role: string;
  enrolledAt: string;
}
