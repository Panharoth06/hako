import type {
  ConnectionState,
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
  TerminalConfig,
  TerminalDimensions,
  TerminalStreamEvent,
  UserPreferences,
  VolumeCreateConfig,
  VolumePruneResult,
} from '@/types/ipc';
import type { IpcChannel } from './channel';
import { IpcClientError, type HakoIpcClient } from './client';

export const MOCK_DEFAULT_FINGERPRINT =
  '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08';

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createMockIpcAdapter(): HakoIpcClient {
  const sshHosts: SshHostEntry[] = [
    {
      alias: 'prod-eu-1',
      hostName: '10.24.10.14',
      user: 'deploy',
      port: 22,
      identityFile: '~/.ssh/id_ed25519',
    },
    {
      alias: 'staging-arm',
      hostName: 'staging.internal.example.net',
      user: 'ops',
      port: 2222,
      identityFile: '~/.ssh/id_ed25519_work',
      proxyJump: 'bastion.example.net',
    },
    {
      alias: 'edge-node-03',
      hostName: '192.168.42.30',
      user: 'root',
      port: 22,
    },
  ];

  const servers: Server[] = [
    {
      id: 'srv-prod-eu-1',
      name: 'prod-eu-1',
      transportMode: 'ssh',
      host: '10.24.10.14',
      port: 22,
      sshHostAlias: 'prod-eu-1',
      sshUser: 'deploy',
      enabled: true,
      createdAt: '2026-10-01T08:00:00.000Z',
      updatedAt: '2026-11-26T04:00:00.000Z',
    },
    {
      id: 'srv-core-mtls',
      name: 'core-worker-02',
      transportMode: 'mtls',
      host: '10.24.18.92',
      port: 9443,
      certificateId: 'cert-core-worker-02',
      enabled: true,
      createdAt: '2026-10-12T11:30:00.000Z',
      updatedAt: '2026-11-26T04:00:00.000Z',
    },
    {
      id: 'srv-edge-03',
      name: 'edge-node-03',
      transportMode: 'ssh',
      host: '192.168.42.30',
      port: 22,
      sshHostAlias: 'edge-node-03',
      sshUser: 'root',
      enabled: true,
      createdAt: '2026-11-05T15:10:00.000Z',
      updatedAt: '2026-11-26T04:00:00.000Z',
    },
  ];

  const serverStates = new Map<string, ConnectionState>([
    ['srv-prod-eu-1', 'CONNECTED'],
    ['srv-core-mtls', 'CONNECTED'],
    ['srv-edge-03', 'DISCONNECTED'],
  ]);

  const serverInfoMap = new Map<string, ServerInfo>([
    [
      'srv-prod-eu-1',
      {
        serverId: 'srv-prod-eu-1',
        hostname: 'prod-eu-1.internal',
        osName: 'Ubuntu 24.04.1 LTS',
        architecture: 'x86_64',
        dockerVersion: '27.3.1',
        agentVersion: '0.1.0',
        uptimeSeconds: 1483200,
        cpuCores: 8,
        memoryTotalBytes: 32 * 1024 * 1024 * 1024,
      },
    ],
    [
      'srv-core-mtls',
      {
        serverId: 'srv-core-mtls',
        hostname: 'core-worker-02.internal',
        osName: 'Debian GNU/Linux 12',
        architecture: 'aarch64',
        dockerVersion: '27.2.0',
        agentVersion: '0.1.0',
        uptimeSeconds: 612400,
        cpuCores: 16,
        memoryTotalBytes: 64 * 1024 * 1024 * 1024,
      },
    ],
    [
      'srv-edge-03',
      {
        serverId: 'srv-edge-03',
        hostname: 'edge-node-03.local',
        osName: 'Ubuntu 24.04 LTS',
        architecture: 'x86_64',
        dockerVersion: '26.1.4',
        agentVersion: '0.1.0',
        uptimeSeconds: 92400,
        cpuCores: 4,
        memoryTotalBytes: 8 * 1024 * 1024 * 1024,
      },
    ],
  ]);

  const containersByServer = new Map<string, Container[]>([
    [
      'srv-prod-eu-1',
      [
        {
          id: 'a1f92c84d110e8a2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6',
          name: 'traefik-ingress',
          image: 'traefik:v3.2',
          state: 'running',
          status: 'Up 14 days',
          cpuPercent: 4.2,
          memoryUsedBytes: 148 * 1024 * 1024,
          memoryLimitBytes: 512 * 1024 * 1024,
          ports: [
            { privatePort: 80, publicPort: 80, protocol: 'tcp', ip: '0.0.0.0' },
            { privatePort: 443, publicPort: 443, protocol: 'tcp', ip: '0.0.0.0' },
          ],
          createdAt: '2026-11-12T09:14:00.000Z',
        },
        {
          id: 'b2e83d95e221f9b3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7',
          name: 'api-gateway',
          image: 'ghcr.io/acme/api-gateway:1.18.4',
          state: 'running',
          status: 'Up 6 days',
          cpuPercent: 18.6,
          memoryUsedBytes: 642 * 1024 * 1024,
          memoryLimitBytes: 2048 * 1024 * 1024,
          ports: [{ privatePort: 8080, publicPort: 8080, protocol: 'tcp', ip: '127.0.0.1' }],
          createdAt: '2026-11-20T03:45:00.000Z',
          composeProject: 'acme-prod',
          composeService: 'api',
        },
        {
          id: 'c3d74e06f332a0c4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8',
          name: 'postgres-primary',
          image: 'postgres:16.4-alpine',
          state: 'running',
          status: 'Up 14 days (healthy)',
          cpuPercent: 11.4,
          memoryUsedBytes: 1420 * 1024 * 1024,
          memoryLimitBytes: 4096 * 1024 * 1024,
          ports: [{ privatePort: 5432, protocol: 'tcp' }],
          createdAt: '2026-11-12T09:10:00.000Z',
          composeProject: 'acme-prod',
          composeService: 'postgres',
        },
        {
          id: 'd4c65f17a443b1d5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9',
          name: 'billing-worker',
          image: 'ghcr.io/acme/billing-worker:2.4.0',
          state: 'exited',
          status: 'Exited (0) 3 hours ago',
          cpuPercent: 0,
          memoryUsedBytes: 0,
          memoryLimitBytes: 1024 * 1024 * 1024,
          ports: [],
          createdAt: '2026-11-18T14:22:00.000Z',
          composeProject: 'acme-prod',
          composeService: 'worker',
        },
      ],
    ],
    [
      'srv-core-mtls',
      [
        {
          id: 'e5b56a28b554c2e6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0',
          name: 'valkey-cache',
          image: 'valkey/valkey:8.0-alpine',
          state: 'running',
          status: 'Up 7 days',
          cpuPercent: 6.8,
          memoryUsedBytes: 312 * 1024 * 1024,
          memoryLimitBytes: 1024 * 1024 * 1024,
          ports: [{ privatePort: 6379, protocol: 'tcp' }],
          createdAt: '2026-11-19T12:00:00.000Z',
        },
        {
          id: 'f6a47b39c665d3f7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1',
          name: 'metrics-exporter',
          image: 'prom/node-exporter:v1.8.2',
          state: 'paused',
          status: 'Up 7 days (Paused)',
          cpuPercent: 0.1,
          memoryUsedBytes: 24 * 1024 * 1024,
          memoryLimitBytes: 256 * 1024 * 1024,
          ports: [{ privatePort: 9100, publicPort: 9100, protocol: 'tcp', ip: '127.0.0.1' }],
          createdAt: '2026-11-19T12:05:00.000Z',
        },
      ],
    ],
  ]);

  const certificates: PinnedCertificate[] = [
    {
      id: 'cert-core-worker-02',
      serverId: 'srv-core-mtls',
      serverName: 'core-worker-02',
      host: '10.24.18.92:9443',
      serverFingerprintSha256: MOCK_DEFAULT_FINGERPRINT,
      clientFingerprintSha256: '4a7d1ed414474e4033ac29ccb8653d9b6b5a9d7f3e4a2b8c1d0e9f8a7b6c5d4e',
      role: 'Administrator',
      enrolledAt: '2026-10-12T11:30:00.000Z',
    },
  ];

  function createBuiltInNetworks(prefix: string): DockerNetwork[] {
    return [
      {
        id: `${prefix}-net-bridge`,
        name: 'bridge',
        driver: 'bridge',
        scope: 'local',
        internal: false,
        isBuiltIn: true,
        subnet: '172.17.0.0/16',
        gateway: '172.17.0.1',
        createdAt: '2026-10-01T08:00:00.000Z',
        containers: [],
        labels: {},
      },
      {
        id: `${prefix}-net-host`,
        name: 'host',
        driver: 'host',
        scope: 'local',
        internal: false,
        isBuiltIn: true,
        createdAt: '2026-10-01T08:00:00.000Z',
        containers: [],
        labels: {},
      },
      {
        id: `${prefix}-net-none`,
        name: 'none',
        driver: 'null',
        scope: 'local',
        internal: true,
        isBuiltIn: true,
        createdAt: '2026-10-01T08:00:00.000Z',
        containers: [],
        labels: {},
      },
    ];
  }

  const imagesByServer = new Map<string, DockerImage[]>([
    [
      'srv-prod-eu-1',
      [
        {
          id: 'sha256:8e4f9a1c2d3b4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e01',
          repoTags: ['traefik:v3.2'],
          repoDigests: ['traefik@sha256:8e4f9a1c2d3b4e5f'],
          sizeBytes: 164 * 1024 * 1024,
          createdAt: '2026-11-10T06:15:00.000Z',
          containersCount: 1,
          containerNames: ['traefik-ingress'],
          dangling: false,
          architecture: 'amd64',
          os: 'linux',
          labels: { 'org.opencontainers.image.title': 'Traefik' },
        },
        {
          id: 'sha256:9b2c1d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b02',
          repoTags: ['ghcr.io/acme/api-gateway:1.18.4'],
          repoDigests: ['ghcr.io/acme/api-gateway@sha256:9b2c1d3e4f5a6b7c'],
          sizeBytes: 428 * 1024 * 1024,
          createdAt: '2026-11-20T03:30:00.000Z',
          containersCount: 1,
          containerNames: ['api-gateway'],
          dangling: false,
          architecture: 'amd64',
          os: 'linux',
          labels: { 'com.hako.service': 'api-gateway' },
        },
        {
          id: 'sha256:7a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a03',
          repoTags: ['postgres:16.4-alpine'],
          repoDigests: ['postgres@sha256:7a1b2c3d4e5f6a7b'],
          sizeBytes: 248 * 1024 * 1024,
          createdAt: '2026-11-08T12:00:00.000Z',
          containersCount: 1,
          containerNames: ['postgres-primary'],
          dangling: false,
          architecture: 'amd64',
          os: 'linux',
          labels: {},
        },
        {
          id: 'sha256:6f5e4d3c2b1a0f9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d9c8b7a6f04',
          repoTags: ['ghcr.io/acme/billing-worker:2.4.0'],
          repoDigests: ['ghcr.io/acme/billing-worker@sha256:6f5e4d3c2b1a0f9e'],
          sizeBytes: 312 * 1024 * 1024,
          createdAt: '2026-11-18T14:10:00.000Z',
          containersCount: 1,
          containerNames: ['billing-worker'],
          dangling: false,
          architecture: 'amd64',
          os: 'linux',
          labels: {},
        },
        {
          id: 'sha256:5d4c3b2a1f0e9d8c7b6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d05',
          repoTags: ['ghcr.io/acme/api-gateway:1.17.9'],
          repoDigests: ['ghcr.io/acme/api-gateway@sha256:5d4c3b2a1f0e9d8c'],
          sizeBytes: 412 * 1024 * 1024,
          createdAt: '2026-11-05T09:20:00.000Z',
          containersCount: 0,
          containerNames: [],
          dangling: false,
          architecture: 'amd64',
          os: 'linux',
          labels: {},
        },
        {
          id: 'sha256:4c3b2a1f0e9d8c7b6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c06',
          repoTags: ['busybox:1.36'],
          repoDigests: ['busybox@sha256:4c3b2a1f0e9d8c7b'],
          sizeBytes: 4 * 1024 * 1024,
          createdAt: '2026-10-22T18:45:00.000Z',
          containersCount: 0,
          containerNames: [],
          dangling: false,
          architecture: 'amd64',
          os: 'linux',
          labels: {},
        },
        {
          id: 'sha256:3b2a1f0e9d8c7b6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b07',
          repoTags: [],
          repoDigests: ['<none>@sha256:3b2a1f0e9d8c7b6a'],
          sizeBytes: 186 * 1024 * 1024,
          createdAt: '2026-11-19T22:10:00.000Z',
          containersCount: 0,
          containerNames: [],
          dangling: true,
          architecture: 'amd64',
          os: 'linux',
          labels: {},
        },
      ],
    ],
    [
      'srv-core-mtls',
      [
        {
          id: 'sha256:2a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a08',
          repoTags: ['valkey/valkey:8.0-alpine'],
          repoDigests: ['valkey/valkey@sha256:2a1b2c3d4e5f6a7b'],
          sizeBytes: 48 * 1024 * 1024,
          createdAt: '2026-11-18T11:00:00.000Z',
          containersCount: 1,
          containerNames: ['valkey-cache'],
          dangling: false,
          architecture: 'arm64',
          os: 'linux',
          labels: {},
        },
        {
          id: 'sha256:1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b09',
          repoTags: ['prom/node-exporter:v1.8.2'],
          repoDigests: ['prom/node-exporter@sha256:1b2c3d4e5f6a7b8c'],
          sizeBytes: 28 * 1024 * 1024,
          createdAt: '2026-11-15T10:30:00.000Z',
          containersCount: 1,
          containerNames: ['metrics-exporter'],
          dangling: false,
          architecture: 'arm64',
          os: 'linux',
          labels: {},
        },
        {
          id: 'sha256:0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c10',
          repoTags: [],
          repoDigests: ['<none>@sha256:0c1d2e3f4a5b6c7d'],
          sizeBytes: 94 * 1024 * 1024,
          createdAt: '2026-11-12T07:00:00.000Z',
          containersCount: 0,
          containerNames: [],
          dangling: true,
          architecture: 'arm64',
          os: 'linux',
          labels: {},
        },
      ],
    ],
    [
      'srv-edge-03',
      [
        {
          id: 'sha256:9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f0e9d8c7b6a5f4e3d2c1b0a9f11',
          repoTags: ['nginx:1.27-alpine'],
          repoDigests: ['nginx@sha256:9f8e7d6c5b4a3f2e'],
          sizeBytes: 44 * 1024 * 1024,
          createdAt: '2026-11-14T16:00:00.000Z',
          containersCount: 0,
          containerNames: [],
          dangling: false,
          architecture: 'amd64',
          os: 'linux',
          labels: {},
        },
      ],
    ],
  ]);

  const volumesByServer = new Map<string, DockerVolume[]>([
    [
      'srv-prod-eu-1',
      [
        {
          name: 'api-gateway-data',
          driver: 'local',
          mountpoint: '/var/lib/docker/volumes/api-gateway-data/_data',
          scope: 'local',
          createdAt: '2026-11-20T03:45:00.000Z',
          inUseBy: [
            {
              id: 'b2e83d95e221f9b3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7',
              name: 'api-gateway',
              destination: '/var/lib/data',
              rw: true,
            },
          ],
          sizeBytes: 128 * 1024 * 1024,
          labels: { 'com.hako.service': 'api-gateway' },
        },
        {
          name: 'postgres-primary-data',
          driver: 'local',
          mountpoint: '/var/lib/docker/volumes/postgres-primary-data/_data',
          scope: 'local',
          createdAt: '2026-11-12T09:10:00.000Z',
          inUseBy: [
            {
              id: 'c3d74e06f332a0c4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8',
              name: 'postgres-primary',
              destination: '/var/lib/data',
              rw: true,
            },
          ],
          sizeBytes: 2480 * 1024 * 1024,
          labels: { 'com.hako.backup': 'daily' },
        },
        {
          name: 'traefik-ingress-data',
          driver: 'local',
          mountpoint: '/var/lib/docker/volumes/traefik-ingress-data/_data',
          scope: 'local',
          createdAt: '2026-11-12T09:14:00.000Z',
          inUseBy: [
            {
              id: 'a1f92c84d110e8a2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6',
              name: 'traefik-ingress',
              destination: '/var/lib/data',
              rw: true,
            },
          ],
          sizeBytes: 12 * 1024 * 1024,
          labels: {},
        },
        {
          name: 'billing-worker-data',
          driver: 'local',
          mountpoint: '/var/lib/docker/volumes/billing-worker-data/_data',
          scope: 'local',
          createdAt: '2026-11-18T14:22:00.000Z',
          inUseBy: [
            {
              id: 'd4c65f17a443b1d5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9',
              name: 'billing-worker',
              destination: '/var/lib/data',
              rw: true,
            },
          ],
          sizeBytes: 64 * 1024 * 1024,
          labels: {},
        },
        {
          name: 'legacy-redis-dump',
          driver: 'local',
          mountpoint: '/var/lib/docker/volumes/legacy-redis-dump/_data',
          scope: 'local',
          createdAt: '2026-10-18T11:15:00.000Z',
          inUseBy: [],
          sizeBytes: 512 * 1024 * 1024,
          labels: {},
        },
      ],
    ],
    [
      'srv-core-mtls',
      [
        {
          name: 'valkey-cache-data',
          driver: 'local',
          mountpoint: '/var/lib/docker/volumes/valkey-cache-data/_data',
          scope: 'local',
          createdAt: '2026-11-19T12:00:00.000Z',
          inUseBy: [
            {
              id: 'e5b56a28b554c2e6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0',
              name: 'valkey-cache',
              destination: '/var/lib/data',
              rw: true,
            },
          ],
          sizeBytes: 96 * 1024 * 1024,
          labels: {},
        },
        {
          name: 'staging-scratch-vol',
          driver: 'local',
          mountpoint: '/var/lib/docker/volumes/staging-scratch-vol/_data',
          scope: 'local',
          createdAt: '2026-11-04T08:00:00.000Z',
          inUseBy: [],
          sizeBytes: 32 * 1024 * 1024,
          labels: {},
        },
      ],
    ],
    [
      'srv-edge-03',
      [
        {
          name: 'edge-cache-vol',
          driver: 'local',
          mountpoint: '/var/lib/docker/volumes/edge-cache-vol/_data',
          scope: 'local',
          createdAt: '2026-11-06T09:00:00.000Z',
          inUseBy: [],
          sizeBytes: 24 * 1024 * 1024,
          labels: {},
        },
      ],
    ],
  ]);

  const networksByServer = new Map<string, DockerNetwork[]>([
    [
      'srv-prod-eu-1',
      [
        ...createBuiltInNetworks('eu1'),
        {
          id: 'eu1-net-hako-backend',
          name: 'hako-backend',
          driver: 'bridge',
          scope: 'local',
          internal: false,
          isBuiltIn: false,
          subnet: '172.20.0.0/16',
          gateway: '172.20.0.1',
          createdAt: '2026-10-02T10:00:00.000Z',
          containers: [
            {
              containerId: 'a1f92c84d110e8a2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6',
              containerName: 'traefik-ingress',
              ipv4Address: '172.20.0.10',
              macAddress: '02:42:ac:14:00:0a',
            },
            {
              containerId: 'b2e83d95e221f9b3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7',
              containerName: 'api-gateway',
              ipv4Address: '172.20.0.14',
              macAddress: '02:42:ac:14:00:0e',
            },
            {
              containerId: 'c3d74e06f332a0c4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8',
              containerName: 'postgres-primary',
              ipv4Address: '172.20.0.18',
              macAddress: '02:42:ac:14:00:12',
            },
          ],
          labels: { 'com.hako.tier': 'backend' },
        },
        {
          id: 'eu1-net-billing-internal',
          name: 'billing-internal',
          driver: 'bridge',
          scope: 'local',
          internal: true,
          isBuiltIn: false,
          subnet: '172.24.0.0/16',
          gateway: '172.24.0.1',
          createdAt: '2026-10-15T14:20:00.000Z',
          containers: [
            {
              containerId: 'd4c65f17a443b1d5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9',
              containerName: 'billing-worker',
              ipv4Address: '172.24.0.5',
              macAddress: '02:42:ac:18:00:05',
            },
          ],
          labels: {},
        },
      ],
    ],
    [
      'srv-core-mtls',
      [
        ...createBuiltInNetworks('core'),
        {
          id: 'core-net-hako-backend',
          name: 'hako-backend',
          driver: 'bridge',
          scope: 'local',
          internal: false,
          isBuiltIn: false,
          subnet: '172.21.0.0/16',
          gateway: '172.21.0.1',
          createdAt: '2026-10-12T12:00:00.000Z',
          containers: [
            {
              containerId: 'e5b56a28b554c2e6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0',
              containerName: 'valkey-cache',
              ipv4Address: '172.21.0.12',
              macAddress: '02:42:ac:15:00:0c',
            },
          ],
          labels: {},
        },
      ],
    ],
    ['srv-edge-03', [...createBuiltInNetworks('edge')]],
  ]);

  let preferences: UserPreferences = {
    theme: 'system',
    accent: 'monochrome',
    uiFontScale: 100,
    density: 'default',
    reducedMotion: false,
    highContrast: false,
    terminalTheme: 'auto',
    metricsIntervalSeconds: 2,
    metricsTimelineMinutes: 1,
    logTailCap: 2000,
    terminalFontSize: 13,
    reconnectOnStartup: true,
    backgroundContainerStats: true,
    lastSelectedServerId: null,
    lastConnectedServerIds: [],
    eventsRetentionDays: 7,
    logsRetentionDays: 7,
  };

  const activeTimers = new Map<string, ReturnType<typeof setInterval>>();
  const seededHostMetricsServers = new Set<string>();
  const hostMetricsSeqByServer = new Map<string, number>();
  const hostMetricsHistoryByServer = new Map<string, HostMetricsFrame[]>();
  const containerStatsHistoryByKey = new Map<string, ContainerStatsFrame[]>();
  const containerLogsHistoryByKey = new Map<string, ContainerLogEntry[]>();
  const dockerEventsHistoryList: DockerEvent[] = [];
  const terminalSessions = new Map<
    string,
    {
      channel: IpcChannel<TerminalStreamEvent>;
      lineBuffer: string;
      cwd: string;
      closed: boolean;
    }
  >();

  function getServerOrThrow(serverId: string): Server {
    const found = servers.find((s) => s.id === serverId);
    if (!found) {
      throw new IpcClientError({
        code: 'RESOURCE_NOT_FOUND',
        message: `Server "${serverId}" was not found.`,
        serverId,
        retryable: false,
      });
    }
    return found;
  }

  function assertDockerReachable(serverId: string): void {
    getServerOrThrow(serverId);
    const state = serverStates.get(serverId) ?? 'DISCONNECTED';
    if (state === 'DISCONNECTED' || state === 'AGENT_UNAVAILABLE') {
      throw new IpcClientError({
        code: 'AGENT_UNAVAILABLE',
        message: 'Remote hako agent is disconnected.',
        serverId,
        retryable: true,
      });
    }
    if (state === 'DOCKER_UNAVAILABLE') {
      throw new IpcClientError({
        code: 'DOCKER_UNAVAILABLE',
        message: 'Agent is reachable, but /var/run/docker.sock is not responding.',
        serverId,
        retryable: true,
      });
    }
  }

  function buildHostMetricsFrame(serverId: string, tsMs: number, seq: number): HostMetricsFrame {
    const info = serverInfoMap.get(serverId);
    const totalMem = info?.memoryTotalBytes ?? 16 * 1024 * 1024 * 1024;
    const serverOffset = serverId.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0) % 17;

    // Multi-scale waves over minutes + seconds so 5m / 15m / 30m / 1h show distinct patterns
    const tMin = seq * (10 / 60);
    const macroWave = Math.sin((tMin + serverOffset) * 0.14) * 11;
    const midWave = Math.cos((tMin + serverOffset) * 0.42) * 5.5;
    const microWave = Math.sin(seq * 0.27) * 2.1;
    const cpu = Number(
      Math.max(6, Math.min(84, 28 + macroWave + midWave + microWave)).toFixed(1),
    );

    const memRatio = Math.max(
      0.32,
      Math.min(
        0.86,
        0.5 + Math.sin((tMin + serverOffset) * 0.08) * 0.055 + Math.cos(seq * 0.12) * 0.015,
      ),
    );

    const load1 = Number(
      Math.max(
        0.35,
        Math.min(
          3.2,
          1.18 + Math.sin((tMin + serverOffset) * 0.16) * 0.36 + Math.cos(seq * 0.18) * 0.06,
        ),
      ).toFixed(2),
    );
    const load5 = Number(
      Math.max(0.4, 1.12 + Math.sin((tMin + serverOffset - 2) * 0.12) * 0.22).toFixed(2),
    );
    const load15 = Number(
      Math.max(0.45, 1.02 + Math.sin((tMin + serverOffset - 6) * 0.07) * 0.12).toFixed(2),
    );

    const burst = Math.max(0, Math.sin((tMin + serverOffset) * 0.26 - 0.8)) * 180;
    const rxKiB = 190 + burst + Math.sin(seq * 0.31) * 38 + Math.cos(seq * 0.14) * 22;
    const txKiB = 110 + burst * 0.55 + Math.cos(seq * 0.25) * 24 + Math.sin(seq * 0.11) * 14;

    return {
      serverId,
      timestamp: new Date(tsMs).toISOString(),
      cpuPercent: cpu,
      loadAvg1: load1,
      loadAvg5: load5,
      loadAvg15: load15,
      memoryUsedBytes: Math.round(totalMem * memRatio),
      memoryTotalBytes: totalMem,
      swapUsedBytes: 256 * 1024 * 1024,
      swapTotalBytes: 2 * 1024 * 1024 * 1024,
      diskUsedBytes: 84 * 1024 * 1024 * 1024,
      diskTotalBytes: 200 * 1024 * 1024 * 1024,
      networkRxBytesPerSec: Math.round(Math.max(24, rxKiB) * 1024),
      networkTxBytesPerSec: Math.round(Math.max(12, txKiB) * 1024),
      agentRssBytes: Math.round((17.8 + Math.sin(seq * 0.21) * 1.4) * 1024 * 1024),
      agentCpuPercent: Number((0.35 + Math.abs(Math.sin(seq * 0.19)) * 0.45).toFixed(2)),
      agentMemoryLimitBytes: 36 * 1024 * 1024,
      agentGoroutines: 14 + (seq % 3),
    };
  }

  function cloneImage(img: DockerImage): DockerImage {
    return {
      ...img,
      repoTags: [...img.repoTags],
      repoDigests: [...img.repoDigests],
      containerNames: [...img.containerNames],
      labels: { ...img.labels },
    };
  }

  function cloneVolume(vol: DockerVolume): DockerVolume {
    return {
      ...vol,
      inUseBy: vol.inUseBy.map((ref) => ({ ...ref })),
      labels: { ...vol.labels },
    };
  }

  function cloneNetwork(net: DockerNetwork): DockerNetwork {
    return {
      ...net,
      containers: net.containers.map((ctr) => ({ ...ctr })),
      labels: { ...net.labels },
    };
  }

  function findContainer(serverId: string, containerId: string): Container {
    const list = containersByServer.get(serverId) ?? [];
    const found = list.find((c) => c.id === containerId || c.id.startsWith(containerId));
    if (!found) {
      throw new IpcClientError({
        code: 'RESOURCE_NOT_FOUND',
        message: `Container "${containerId}" was not found on server "${serverId}".`,
        serverId,
        retryable: false,
      });
    }
    return found;
  }

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  return {
    async sshHostsDiscover() {
      return [...sshHosts];
    },

    async serverAddSsh(config: SshServerConfig) {
      if (!config.host.trim() || !config.sshUser.trim()) {
        throw new IpcClientError({
          code: 'INVALID_REQUEST',
          message: 'SSH host and username are required.',
          retryable: false,
        });
      }
      const created: Server = {
        id: makeId('srv'),
        name: config.name.trim() || config.sshHostAlias || config.host,
        transportMode: 'ssh',
        host: config.host.trim(),
        port: config.port || 22,
        sshHostAlias: config.sshHostAlias?.trim() || undefined,
        sshUser: config.sshUser.trim(),
        enabled: true,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      servers.push(created);
      serverStates.set(created.id, 'CONNECTED');
      serverInfoMap.set(created.id, {
        serverId: created.id,
        hostname: created.host,
        osName: 'Ubuntu 24.04 LTS',
        architecture: 'x86_64',
        dockerVersion: '27.3.1',
        agentVersion: '0.1.0',
        uptimeSeconds: 12000,
        cpuCores: 4,
        memoryTotalBytes: 16 * 1024 * 1024 * 1024,
      });
      containersByServer.set(created.id, [
        {
          id: makeId('ctr') + '0000000000000000000000000000000000000000000000',
          name: `${created.name}-proxy`,
          image: 'nginx:1.27-alpine',
          state: 'running',
          status: 'Up 2 hours',
          cpuPercent: 1.4,
          memoryUsedBytes: 42 * 1024 * 1024,
          memoryLimitBytes: 256 * 1024 * 1024,
          ports: [{ privatePort: 80, publicPort: 80, protocol: 'tcp', ip: '0.0.0.0' }],
          createdAt: nowIso(),
        },
      ]);
      imagesByServer.set(created.id, []);
      volumesByServer.set(created.id, []);
      networksByServer.set(created.id, createBuiltInNetworks(created.id));
      return { ...created };
    },

    async serverEnroll(config: MtlsEnrollConfig) {
      if (!config.host.trim() || !config.token.trim() || !config.expectedFingerprint.trim()) {
        throw new IpcClientError({
          code: 'INVALID_REQUEST',
          message: 'Host, enrollment token, and expected server SHA-256 fingerprint are required.',
          retryable: false,
        });
      }
      const normalizedPin = config.expectedFingerprint
        .trim()
        .replace(/^sha256:/i, '')
        .toLowerCase();
      if (normalizedPin !== MOCK_DEFAULT_FINGERPRINT) {
        throw new IpcClientError({
          code: 'CERTIFICATE_INVALID',
          message: `Server certificate SHA-256 mismatch. Expected "${normalizedPin.slice(0, 16)}…" but remote presented "${MOCK_DEFAULT_FINGERPRINT.slice(0, 16)}…". Verify out-of-band before retrying.`,
          retryable: false,
          details: {
            expected: normalizedPin,
            presented: MOCK_DEFAULT_FINGERPRINT,
          },
        });
      }
      if (config.token.trim().toLowerCase() === 'invalid') {
        throw new IpcClientError({
          code: 'AUTHENTICATION_FAILED',
          message: 'One-time enrollment token is invalid or expired.',
          retryable: false,
        });
      }

      const certId = makeId('cert');
      const created: Server = {
        id: makeId('srv'),
        name: config.name.trim() || config.host.trim(),
        transportMode: 'mtls',
        host: config.host.trim(),
        port: config.port || 9443,
        certificateId: certId,
        enabled: true,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      servers.push(created);
      serverStates.set(created.id, 'CONNECTED');
      serverInfoMap.set(created.id, {
        serverId: created.id,
        hostname: created.host,
        osName: 'Debian GNU/Linux 12',
        architecture: 'x86_64',
        dockerVersion: '27.3.1',
        agentVersion: '0.1.0',
        uptimeSeconds: 45200,
        cpuCores: 8,
        memoryTotalBytes: 32 * 1024 * 1024 * 1024,
      });
      certificates.push({
        id: certId,
        serverId: created.id,
        serverName: created.name,
        host: `${created.host}:${created.port}`,
        serverFingerprintSha256: MOCK_DEFAULT_FINGERPRINT,
        clientFingerprintSha256: '8c1f2e3d4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d',
        role: 'Administrator',
        enrolledAt: nowIso(),
      });
      containersByServer.set(created.id, []);
      imagesByServer.set(created.id, []);
      volumesByServer.set(created.id, []);
      networksByServer.set(created.id, createBuiltInNetworks(created.id));
      return { ...created };
    },

    async serverAdd(config: ServerConfig) {
      const created: Server = {
        id: makeId('srv'),
        name: config.name,
        transportMode: config.transportMode,
        host: config.host,
        port: config.port,
        sshHostAlias: config.sshHostAlias,
        sshUser: config.sshUser,
        enabled: true,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      servers.push(created);
      serverStates.set(created.id, 'DISCONNECTED');
      imagesByServer.set(created.id, []);
      volumesByServer.set(created.id, []);
      networksByServer.set(created.id, createBuiltInNetworks(created.id));
      return { ...created };
    },

    async serverRemove(serverId: string) {
      const idx = servers.findIndex((s) => s.id === serverId);
      if (idx === -1) {
        throw new IpcClientError({
          code: 'RESOURCE_NOT_FOUND',
          message: `Server "${serverId}" does not exist.`,
          serverId,
          retryable: false,
        });
      }
      servers.splice(idx, 1);
      serverStates.delete(serverId);
      containersByServer.delete(serverId);
      imagesByServer.delete(serverId);
      volumesByServer.delete(serverId);
      networksByServer.delete(serverId);
    },

    async serverConnect(serverId: string): Promise<ConnectionStatus> {
      getServerOrThrow(serverId);
      serverStates.set(serverId, 'CONNECTED');
      return { serverId, state: 'CONNECTED' };
    },

    async serverDisconnect(serverId: string) {
      getServerOrThrow(serverId);
      serverStates.set(serverId, 'DISCONNECTED');
    },

    async serverList() {
      return servers.map((s) => ({ ...s }));
    },

    async serverHealth(serverId: string): Promise<HealthStatus> {
      getServerOrThrow(serverId);
      const state = serverStates.get(serverId) ?? 'DISCONNECTED';
      const agentReachable =
        state === 'CONNECTED' || state === 'DEGRADED' || state === 'DOCKER_UNAVAILABLE';
      const dockerReachable = state === 'CONNECTED' || state === 'DEGRADED';
      return {
        serverId,
        state,
        agentReachable,
        dockerReachable,
        latencyMs: agentReachable ? 14 : undefined,
        agentMetrics: agentReachable
          ? {
              rssBytes: 18_400_000,
              cpuPercent: 0.3,
              memoryLimitBytes: 36 * 1024 * 1024,
              goroutines: 14,
            }
          : undefined,
        checkedAt: nowIso(),
      };
    },

    async serverInfo(serverId: string): Promise<ServerInfo> {
      getServerOrThrow(serverId);
      const info = serverInfoMap.get(serverId);
      if (!info) {
        throw new IpcClientError({
          code: 'AGENT_UNAVAILABLE',
          message: 'Agent is not reachable for this server.',
          serverId,
          retryable: true,
        });
      }
      return { ...info };
    },

    async containerList(serverId: string, filters?: ContainerFilters) {
      assertDockerReachable(serverId);
      let items = [...(containersByServer.get(serverId) ?? [])];
      if (filters?.state === 'running') {
        items = items.filter((c) => c.state === 'running');
      } else if (filters?.state === 'stopped') {
        items = items.filter((c) => c.state !== 'running');
      }
      if (filters?.search) {
        const q = filters.search.toLowerCase();
        items = items.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.image.toLowerCase().includes(q) ||
            c.id.toLowerCase().includes(q),
        );
      }
      return items.map((c) => ({ ...c, ports: [...c.ports] }));
    },

    async containerInspect(serverId: string, containerId: string): Promise<ContainerDetails> {
      const container = findContainer(serverId, containerId);
      const attachedNetworks = (networksByServer.get(serverId) ?? [])
        .filter((net) => net.containers.some((c) => c.containerId === container.id))
        .map((net) => {
          const entry = net.containers.find((c) => c.containerId === container.id)!;
          return {
            networkName: net.name,
            ipAddress: entry.ipv4Address,
            gateway: net.gateway ?? '',
            macAddress: entry.macAddress,
          };
        });

      return {
        id: container.id,
        name: container.name,
        image: container.image,
        state: container.state,
        status: container.status,
        createdAt: container.createdAt,
        startedAt: container.state === 'running' ? container.createdAt : undefined,
        command: ['/entrypoint.sh', '--config', '/etc/service/config.yaml'],
        entrypoint: ['/sbin/tini', '--'],
        workingDir: '/app',
        restartPolicy: 'unless-stopped',
        ports: [...container.ports],
        mounts: [
          {
            type: 'volume',
            source: `${container.name}-data`,
            destination: '/var/lib/data',
            mode: 'rw',
            rw: true,
          },
          {
            type: 'bind',
            source: `/etc/hako/services/${container.name}.yaml`,
            destination: '/etc/service/config.yaml',
            mode: 'ro',
            rw: false,
          },
        ],
        networks:
          attachedNetworks.length > 0
            ? attachedNetworks
            : [
                {
                  networkName: 'hako-backend',
                  ipAddress: '172.20.0.14',
                  gateway: '172.20.0.1',
                  macAddress: '02:42:ac:14:00:0e',
                },
              ],
        env: [
          { key: 'NODE_ENV', value: 'production', sensitive: false },
          { key: 'LOG_LEVEL', value: 'info', sensitive: false },
          { key: 'POSTGRES_PASSWORD', value: 'dv_prod_98a7f1c2e4b3', sensitive: true },
          { key: 'JWT_SIGNING_SECRET', value: 'sk_live_mock_51f9c28a7e0b', sensitive: true },
          { key: 'METRICS_PORT', value: '9090', sensitive: false },
        ],
        labels: {
          'com.hako.managed': 'true',
          'org.opencontainers.image.title': container.name,
        },
      };
    },

    async containerAction(
      serverId: string,
      containerId: string,
      action: ContainerActionType,
    ): Promise<void> {
      const list = containersByServer.get(serverId) ?? [];
      const idx = list.findIndex((c) => c.id === containerId || c.id.startsWith(containerId));
      if (idx === -1) {
        throw new IpcClientError({
          code: 'RESOURCE_NOT_FOUND',
          message: `Container "${containerId}" was not found.`,
          serverId,
          retryable: false,
        });
      }
      const target = list[idx]!;
      switch (action) {
        case 'start':
        case 'unpause':
          target.state = 'running';
          target.status = 'Up less than a minute';
          target.cpuPercent = 3.5;
          target.memoryUsedBytes = 128 * 1024 * 1024;
          break;
        case 'stop':
          target.state = 'exited';
          target.status = 'Exited (0) just now';
          target.cpuPercent = 0;
          target.memoryUsedBytes = 0;
          break;
        case 'restart':
          target.state = 'running';
          target.status = 'Up 1 second';
          break;
        case 'pause':
          target.state = 'paused';
          target.status = 'Up (Paused)';
          break;
        case 'remove':
          list.splice(idx, 1);
          break;
      }
    },

    async containerStatsHistory(serverId: string, containerId: string) {
      const key = `${serverId}:${containerId}`;
      return [...(containerStatsHistoryByKey.get(key) ?? [])];
    },

    async containerStatsStart(
      serverId: string,
      containerIds: string[],
      channel: IpcChannel<ContainerStatsFrame>,
    ) {
      const sessionId = makeId('stats');
      let tick = 0;
      const emitBatch = () => {
        if (channel.isClosed) return;
        tick += 1;
        for (const cid of containerIds) {
          const baseCpu = 6 + ((tick * 3 + cid.length) % 24);
          const frame: ContainerStatsFrame = {
            containerId: cid,
            timestamp: nowIso(),
            cpuPercent: Number((baseCpu + Math.sin(tick / 2) * 2.5).toFixed(1)),
            memoryUsedBytes: (180 + ((tick * 7) % 90)) * 1024 * 1024,
            memoryLimitBytes: 1024 * 1024 * 1024,
            networkRxBytesPerSec: (12 + (tick % 18)) * 1024,
            networkTxBytesPerSec: (8 + (tick % 11)) * 1024,
            blockReadBytesPerSec: (4 + (tick % 7)) * 1024,
            blockWriteBytesPerSec: (2 + (tick % 5)) * 1024,
          };
          const key = `${serverId}:${cid}`;
          const prev = containerStatsHistoryByKey.get(key) ?? [];
          prev.push(frame);
          if (prev.length > 3600) prev.shift();
          containerStatsHistoryByKey.set(key, prev);
          channel.emit(frame);
        }
      };
      emitBatch();
      const timer = setInterval(emitBatch, 1500);
      activeTimers.set(sessionId, timer);
      return sessionId;
    },

    async containerStatsStop(sessionId: string) {
      const timer = activeTimers.get(sessionId);
      if (timer) {
        clearInterval(timer);
        activeTimers.delete(sessionId);
      }
    },

    async hostMetricsHistory(serverId: string) {
      const cutoff = Date.now() - 60 * 60 * 1000;
      const list = hostMetricsHistoryByServer.get(serverId) ?? [];
      return list.filter((frame) => {
        const ts = Date.parse(frame.timestamp);
        return !Number.isFinite(ts) || ts >= cutoff;
      });
    },

    async hostMetricsSample(serverId: string) {
      assertDockerReachable(serverId);
      const seq = (hostMetricsSeqByServer.get(serverId) ?? 0) + 1;
      hostMetricsSeqByServer.set(serverId, seq);
      return buildHostMetricsFrame(serverId, Date.now(), seq);
    },

    async hostMetricsStart(
      serverId: string,
      intervalSeconds: number,
      channel: IpcChannel<HostMetricsFrame>,
    ) {
      const sessionId = makeId('host-metrics');

      const nowMs = Date.now();
      let seq = hostMetricsSeqByServer.get(serverId) ?? 0;

      const recordAndEmit = (frame: HostMetricsFrame) => {
        const prev = hostMetricsHistoryByServer.get(serverId) ?? [];
        const cutoff = Date.now() - 60 * 60 * 1000;
        const retained = prev.filter((item) => {
          const ts = Date.parse(item.timestamp);
          return !Number.isFinite(ts) || ts >= cutoff;
        });
        retained.push(frame);
        hostMetricsHistoryByServer.set(serverId, retained.slice(-3600));
        channel.emit(frame);
      };

      if (!seededHostMetricsServers.has(serverId)) {
        seededHostMetricsServers.add(serverId);
        const historyStepMs = 10_000;
        const totalHistoryPoints = 360; // 60m rolling history at 10s resolution
        for (let i = totalHistoryPoints; i >= 1; i -= 1) {
          if (channel.isClosed) break;
          seq += 1;
          recordAndEmit(buildHostMetricsFrame(serverId, nowMs - i * historyStepMs, seq));
        }
      }

      const emitFrame = () => {
        if (channel.isClosed) return;
        seq += 1;
        hostMetricsSeqByServer.set(serverId, seq);
        recordAndEmit(buildHostMetricsFrame(serverId, Date.now(), seq));
      };
      emitFrame();
      const timer = setInterval(emitFrame, Math.max(500, intervalSeconds * 1000));
      activeTimers.set(sessionId, timer);
      return sessionId;
    },

    async hostMetricsStop(sessionId: string) {
      const timer = activeTimers.get(sessionId);
      if (timer) {
        clearInterval(timer);
        activeTimers.delete(sessionId);
      }
    },

    async dockerEventsHistory(serverId?: string) {
      return dockerEventsHistoryList
        .filter((event) => !serverId || event.serverId === serverId)
        .slice(0, 50);
    },

    async dockerEventsStart(serverId: string, channel: IpcChannel<DockerEvent>) {
      const sessionId = makeId('events');
      const server = servers.find((s) => s.id === serverId);
      const list = containersByServer.get(serverId) ?? [];
      const sampleName = list[0]?.name ?? 'api-gateway';
      const sampleId = list[0]?.id ?? 'a1f92c84d110';
      const event: DockerEvent = {
        id: makeId('evt'),
        serverId,
        serverName: server?.name ?? serverId,
        type: 'container',
        action: 'health_status: healthy',
        actorName: sampleName,
        actorId: sampleId,
        timestamp: nowIso(),
      };
      dockerEventsHistoryList.unshift(event);
      if (dockerEventsHistoryList.length > 100) {
        dockerEventsHistoryList.length = 100;
      }
      channel.emit(event);
      const timer = setInterval(() => {
        if (channel.isClosed) return;
        channel.emit({
          id: makeId('evt'),
          serverId,
          serverName: server?.name ?? serverId,
          type: 'container',
          action: 'exec_start',
          actorName: sampleName,
          actorId: sampleId,
          timestamp: nowIso(),
        });
      }, 12000);
      activeTimers.set(sessionId, timer);
      return sessionId;
    },

    async dockerEventsStop(sessionId: string) {
      const timer = activeTimers.get(sessionId);
      if (timer) {
        clearInterval(timer);
        activeTimers.delete(sessionId);
      }
    },

    async logsHistory(serverId: string, containerId: string, limit = 2000) {
      const key = `${serverId}:${containerId}`;
      const list = containerLogsHistoryByKey.get(key) ?? [];
      return list.slice(Math.max(0, list.length - limit));
    },

    async logsStart(request: LogRequest, channel: IpcChannel<ContainerLogBatch>) {
      const sessionId = makeId('logs');
      const key = `${request.serverId}:${request.containerId}`;
      const appendMockLogs = (batchEntries: ContainerLogEntry[]) => {
        const prev = containerLogsHistoryByKey.get(key) ?? [];
        prev.push(...batchEntries);
        if (prev.length > 5000) prev.splice(0, prev.length - 5000);
        containerLogsHistoryByKey.set(key, prev);
      };
      const initialLines = [
        { stream: 'stdout' as const, message: 'Starting service worker pool (workers=4)' },
        { stream: 'stdout' as const, message: 'Listening on tcp://0.0.0.0:8080' },
        { stream: 'stdout' as const, message: 'Connected to upstream database pool' },
        { stream: 'stderr' as const, message: 'WARN: slow query detected (142ms) on idx_sessions' },
        { stream: 'stdout' as const, message: 'GET /healthz 200 1.2ms' },
      ];
      const mappedInitial: ContainerLogEntry[] = initialLines.map((l) => ({
        timestamp: nowIso(),
        stream: l.stream,
        message: l.message,
      }));
      appendMockLogs(mappedInitial);
      channel.emit({
        sessionId,
        entries: mappedInitial,
        droppedCount: 0,
      });

      if (request.follow !== false) {
        let seq = 1;
        const timer = setInterval(() => {
          if (channel.isClosed) return;
          seq += 1;
          const entry: ContainerLogEntry = {
            timestamp: nowIso(),
            stream: seq % 7 === 0 ? 'stderr' : 'stdout',
            message:
              seq % 7 === 0
                ? `WARN: request retry #${seq} succeeded in 19ms`
                : `INFO: processed batch seq=${seq} status=ok`,
          };
          appendMockLogs([entry]);
          channel.emit({
            sessionId,
            entries: [entry],
            droppedCount: 0,
          });
        }, 1200);
        activeTimers.set(sessionId, timer);
      }
      return sessionId;
    },

    async logsStop(sessionId: string) {
      const timer = activeTimers.get(sessionId);
      if (timer) {
        clearInterval(timer);
        activeTimers.delete(sessionId);
      }
    },

    async terminalOpen(
      config: TerminalConfig,
      channel: IpcChannel<TerminalStreamEvent>,
    ): Promise<string> {
      const sessionId = makeId('term');
      const session = {
        channel,
        lineBuffer: '',
        cwd: '/app',
        closed: false,
      };
      terminalSessions.set(sessionId, session);

      const container = (containersByServer.get(config.serverId) ?? []).find(
        (c) => c.id === config.containerId || c.id.startsWith(config.containerId),
      );
      const label = container?.name ?? config.containerId.slice(0, 12);
      const prompt = `\x1b[32mroot\x1b[0m:\x1b[34m${session.cwd}\x1b[0m # `;
      const welcome = `\x1b[36mConnected to ${label}\x1b[0m \x1b[90m(${config.cols}x${config.rows})\x1b[0m\r\n${prompt}`;
      channel.emit({ type: 'output', data: encoder.encode(welcome) });
      return sessionId;
    },

    async terminalWrite(sessionId: string, data: Uint8Array): Promise<void> {
      const session = terminalSessions.get(sessionId);
      if (!session || session.closed) return;
      const text = decoder.decode(data);
      for (const ch of text) {
        if (ch === '\r' || ch === '\n') {
          const cmd = session.lineBuffer.trim();
          session.lineBuffer = '';
          session.channel.emit({ type: 'output', data: encoder.encode('\r\n') });
          if (cmd === 'exit') {
            session.closed = true;
            session.channel.emit({ type: 'exit', exitCode: 0 });
            session.channel.emit({ type: 'closed' });
            return;
          }
          if (cmd === 'pwd') {
            session.channel.emit({
              type: 'output',
              data: encoder.encode(`\x1b[36m${session.cwd}\x1b[0m\r\n`),
            });
          } else if (cmd === 'whoami') {
            session.channel.emit({
              type: 'output',
              data: encoder.encode('\x1b[32mroot\x1b[0m\r\n'),
            });
          } else if (cmd === 'ls') {
            session.channel.emit({
              type: 'output',
              data: encoder.encode(
                '\x1b[1;34mbin\x1b[0m  config.yaml  \x1b[1;32mentrypoint.sh\x1b[0m  \x1b[1;34mlogs\x1b[0m\r\n',
              ),
            });
          } else if (cmd.length > 0) {
            session.channel.emit({
              type: 'output',
              data: encoder.encode(`${cmd}\r\n`),
            });
          }
          session.channel.emit({
            type: 'output',
            data: encoder.encode(`\x1b[32mroot\x1b[0m:\x1b[34m${session.cwd}\x1b[0m # `),
          });
        } else if (ch === '\u007f') {
          if (session.lineBuffer.length > 0) {
            session.lineBuffer = session.lineBuffer.slice(0, -1);
            session.channel.emit({ type: 'output', data: encoder.encode('\b \b') });
          }
        } else {
          session.lineBuffer += ch;
          session.channel.emit({ type: 'output', data: encoder.encode(ch) });
        }
      }
    },

    async terminalResize(_sessionId: string, _dimensions: TerminalDimensions): Promise<void> {
      // No-op in mock adapter
    },

    async terminalClose(sessionId: string): Promise<void> {
      const session = terminalSessions.get(sessionId);
      if (session) {
        session.closed = true;
        terminalSessions.delete(sessionId);
      }
    },

    async imageList(serverId: string): Promise<DockerImage[]> {
      assertDockerReachable(serverId);
      const list = imagesByServer.get(serverId) ?? [];
      return list.map(cloneImage);
    },

    async imagePull(
      serverId: string,
      reference: string,
      channel: IpcChannel<ImagePullProgress>,
    ): Promise<string> {
      assertDockerReachable(serverId);
      const trimmed = reference.trim();
      if (!trimmed) {
        throw new IpcClientError({
          code: 'INVALID_REQUEST',
          message: 'Image reference is required (e.g. redis:7-alpine).',
          serverId,
          retryable: false,
        });
      }
      const lastSlash = trimmed.lastIndexOf('/');
      const lastColon = trimmed.lastIndexOf(':');
      const hasTag = lastColon > lastSlash;
      const normalizedRef = hasTag ? trimmed : `${trimmed}:latest`;
      const repoPart = hasTag ? normalizedRef.slice(0, lastColon) : trimmed;
      const sessionId = makeId('pull');
      const totalBytes = 14 * 1024 * 1024;
      const layerId = '4f4fb700ef54';
      const steps: ImagePullProgress[] = [
        { status: `Pulling from ${normalizedRef}`, id: normalizedRef, done: false },
        {
          status: 'Downloading',
          id: layerId,
          progressDetail: { current: 4 * 1024 * 1024, total: totalBytes },
          done: false,
        },
        {
          status: 'Downloading',
          id: layerId,
          progressDetail: { current: 10 * 1024 * 1024, total: totalBytes },
          done: false,
        },
        {
          status: 'Extracting',
          id: layerId,
          progressDetail: { current: totalBytes, total: totalBytes },
          done: false,
        },
        {
          status: `Downloaded newer image for ${normalizedRef}`,
          id: normalizedRef,
          progressDetail: { current: totalBytes, total: totalBytes },
          done: true,
        },
      ];

      let stepIdx = 0;
      const emitNext = () => {
        if (channel.isClosed) {
          const timer = activeTimers.get(sessionId);
          if (timer) {
            clearInterval(timer);
            activeTimers.delete(sessionId);
          }
          return;
        }
        const frame = steps[stepIdx];
        if (!frame) return;
        stepIdx += 1;
        if (frame.done) {
          const list = imagesByServer.get(serverId) ?? [];
          const existing = list.find((img) => img.repoTags.includes(normalizedRef));
          if (!existing) {
            const hex =
              `${Math.random().toString(16).slice(2)}${Math.random().toString(16).slice(2)}`
                .padEnd(64, '0')
                .slice(0, 64);
            list.unshift({
              id: `sha256:${hex}`,
              repoTags: [normalizedRef],
              repoDigests: [`${repoPart}@sha256:${hex.slice(0, 16)}`],
              sizeBytes: totalBytes,
              createdAt: nowIso(),
              containersCount: 0,
              containerNames: [],
              dangling: false,
              architecture:
                serverInfoMap.get(serverId)?.architecture === 'aarch64' ? 'arm64' : 'amd64',
              os: 'linux',
              labels: {},
            });
            imagesByServer.set(serverId, list);
          }
          const timer = activeTimers.get(sessionId);
          if (timer) {
            clearInterval(timer);
            activeTimers.delete(sessionId);
          }
        }
        channel.emit(frame);
      };

      emitNext();
      const timer = setInterval(emitNext, 15);
      activeTimers.set(sessionId, timer);
      return sessionId;
    },

    async imagePullCancel(sessionId: string): Promise<void> {
      const timer = activeTimers.get(sessionId);
      if (timer) {
        clearInterval(timer);
        activeTimers.delete(sessionId);
      }
    },

    async imageTag(serverId: string, imageId: string, repo: string, tag: string): Promise<void> {
      assertDockerReachable(serverId);
      const cleanRepo = repo.trim();
      const cleanTag = tag.trim() || 'latest';
      if (!cleanRepo) {
        throw new IpcClientError({
          code: 'INVALID_REQUEST',
          message: 'Repository name is required.',
          serverId,
          retryable: false,
        });
      }
      const list = imagesByServer.get(serverId) ?? [];
      const target = list.find((img) => img.id === imageId || img.id.startsWith(imageId));
      if (!target) {
        throw new IpcClientError({
          code: 'RESOURCE_NOT_FOUND',
          message: `Image "${imageId}" was not found.`,
          serverId,
          retryable: false,
        });
      }
      const combined = `${cleanRepo}:${cleanTag}`;
      if (!target.repoTags.includes(combined)) {
        target.repoTags.push(combined);
      }
      target.dangling = false;
    },

    async imageRemove(serverId: string, imageId: string, force = false): Promise<void> {
      assertDockerReachable(serverId);
      const list = imagesByServer.get(serverId) ?? [];
      const idx = list.findIndex((img) => img.id === imageId || img.id.startsWith(imageId));
      if (idx === -1) {
        throw new IpcClientError({
          code: 'RESOURCE_NOT_FOUND',
          message: `Image "${imageId}" was not found.`,
          serverId,
          retryable: false,
        });
      }
      const target = list[idx]!;
      if (target.containersCount > 0 && !force) {
        throw new IpcClientError({
          code: 'OPERATION_FAILED',
          message: `Conflict: image is referenced by container(s) (${target.containerNames.join(', ')}). Enable force remove to untag.`,
          serverId,
          retryable: false,
        });
      }
      list.splice(idx, 1);
    },

    async imagePrune(serverId: string, allUnused: boolean): Promise<ImagePruneResult> {
      assertDockerReachable(serverId);
      const list = imagesByServer.get(serverId) ?? [];
      const deletedIds: string[] = [];
      let reclaimedBytes = 0;
      const kept: DockerImage[] = [];
      for (const img of list) {
        const isEligible = img.containersCount === 0 && (allUnused || img.dangling);
        if (isEligible) {
          deletedIds.push(img.id);
          reclaimedBytes += img.sizeBytes;
        } else {
          kept.push(img);
        }
      }
      imagesByServer.set(serverId, kept);
      return { deletedIds, reclaimedBytes };
    },

    async volumeList(serverId: string): Promise<DockerVolume[]> {
      assertDockerReachable(serverId);
      const list = volumesByServer.get(serverId) ?? [];
      return list.map(cloneVolume);
    },

    async volumeCreate(serverId: string, config: VolumeCreateConfig): Promise<DockerVolume> {
      assertDockerReachable(serverId);
      const name = config.name.trim();
      if (!name || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name)) {
        throw new IpcClientError({
          code: 'INVALID_REQUEST',
          message:
            'Volume name must start with an alphanumeric character and contain only letters, numbers, ".", "_", or "-".',
          serverId,
          retryable: false,
        });
      }
      const list = volumesByServer.get(serverId) ?? [];
      if (list.some((v) => v.name === name)) {
        throw new IpcClientError({
          code: 'OPERATION_FAILED',
          message: `Volume "${name}" already exists on this host.`,
          serverId,
          retryable: false,
        });
      }
      const created: DockerVolume = {
        name,
        driver: config.driver.trim() || 'local',
        mountpoint: `/var/lib/docker/volumes/${name}/_data`,
        scope: 'local',
        createdAt: nowIso(),
        inUseBy: [],
        sizeBytes: 0,
        labels: config.labels ? { ...config.labels } : {},
      };
      list.unshift(created);
      volumesByServer.set(serverId, list);
      return cloneVolume(created);
    },

    async volumeRemove(serverId: string, name: string, force = false): Promise<void> {
      assertDockerReachable(serverId);
      const list = volumesByServer.get(serverId) ?? [];
      const idx = list.findIndex((v) => v.name === name);
      if (idx === -1) {
        throw new IpcClientError({
          code: 'RESOURCE_NOT_FOUND',
          message: `Volume "${name}" was not found.`,
          serverId,
          retryable: false,
        });
      }
      const target = list[idx]!;
      if (target.inUseBy.length > 0 && !force) {
        throw new IpcClientError({
          code: 'OPERATION_FAILED',
          message: `Volume "${name}" is in use by container(s): ${target.inUseBy.map((c) => c.name).join(', ')}.`,
          serverId,
          retryable: false,
        });
      }
      list.splice(idx, 1);
    },

    async volumePrune(serverId: string): Promise<VolumePruneResult> {
      assertDockerReachable(serverId);
      const list = volumesByServer.get(serverId) ?? [];
      const deletedNames: string[] = [];
      let reclaimedBytes = 0;
      const kept: DockerVolume[] = [];
      for (const vol of list) {
        if (vol.inUseBy.length === 0) {
          deletedNames.push(vol.name);
          reclaimedBytes += vol.sizeBytes ?? 0;
        } else {
          kept.push(vol);
        }
      }
      volumesByServer.set(serverId, kept);
      return { deletedNames, reclaimedBytes };
    },

    async networkList(serverId: string): Promise<DockerNetwork[]> {
      assertDockerReachable(serverId);
      const list = networksByServer.get(serverId) ?? createBuiltInNetworks(serverId);
      return list.map(cloneNetwork);
    },

    async networkCreate(serverId: string, config: NetworkCreateConfig): Promise<DockerNetwork> {
      assertDockerReachable(serverId);
      const name = config.name.trim();
      if (!name || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name)) {
        throw new IpcClientError({
          code: 'INVALID_REQUEST',
          message:
            'Network name must start with an alphanumeric character and contain only letters, numbers, ".", "_", or "-".',
          serverId,
          retryable: false,
        });
      }
      const list = networksByServer.get(serverId) ?? createBuiltInNetworks(serverId);
      if (list.some((n) => n.name === name)) {
        throw new IpcClientError({
          code: 'OPERATION_FAILED',
          message: `Network "${name}" already exists on this host.`,
          serverId,
          retryable: false,
        });
      }
      const subnetOctet = 25 + (list.length % 200);
      const subnet = config.subnet?.trim() || `172.${subnetOctet}.0.0/16`;
      const subnetPrefix = config.subnet?.trim().split('/')[0]?.split('.').slice(0, 3).join('.');
      const gateway =
        config.gateway?.trim() || (subnetPrefix ? `${subnetPrefix}.1` : `172.${subnetOctet}.0.1`);
      const created: DockerNetwork = {
        id: makeId('net'),
        name,
        driver: config.driver,
        scope: config.driver === 'overlay' ? 'swarm' : 'local',
        internal: Boolean(config.internal),
        isBuiltIn: false,
        subnet,
        gateway,
        createdAt: nowIso(),
        containers: [],
        labels: {},
      };
      list.push(created);
      networksByServer.set(serverId, list);
      return cloneNetwork(created);
    },

    async networkRemove(serverId: string, networkId: string): Promise<void> {
      assertDockerReachable(serverId);
      const list = networksByServer.get(serverId) ?? [];
      const idx = list.findIndex((n) => n.id === networkId || n.name === networkId);
      if (idx === -1) {
        throw new IpcClientError({
          code: 'RESOURCE_NOT_FOUND',
          message: `Network "${networkId}" was not found.`,
          serverId,
          retryable: false,
        });
      }
      const target = list[idx]!;
      if (target.isBuiltIn) {
        throw new IpcClientError({
          code: 'INVALID_REQUEST',
          message: `Built-in network "${target.name}" cannot be removed.`,
          serverId,
          retryable: false,
        });
      }
      if (target.containers.length > 0) {
        throw new IpcClientError({
          code: 'OPERATION_FAILED',
          message: `Network "${target.name}" has active container endpoints (${target.containers.map((c) => c.containerName).join(', ')}). Disconnect them first.`,
          serverId,
          retryable: false,
        });
      }
      list.splice(idx, 1);
    },

    async networkConnect(serverId: string, networkId: string, containerId: string): Promise<void> {
      assertDockerReachable(serverId);
      const list = networksByServer.get(serverId) ?? [];
      const net = list.find((n) => n.id === networkId || n.name === networkId);
      if (!net) {
        throw new IpcClientError({
          code: 'RESOURCE_NOT_FOUND',
          message: `Network "${networkId}" was not found.`,
          serverId,
          retryable: false,
        });
      }
      const container = findContainer(serverId, containerId);
      if (net.containers.some((c) => c.containerId === container.id)) {
        return;
      }
      const usedHostOctets = new Set(
        net.containers
          .map((c) => Number(c.ipv4Address.split('.').pop()))
          .filter((n) => Number.isInteger(n)),
      );
      let hostIdx = 20;
      while (usedHostOctets.has(hostIdx)) {
        hostIdx += 1;
      }
      const prefix = net.subnet
        ? net.subnet.split('/')[0]!.split('.').slice(0, 3).join('.')
        : '172.25.0';
      const hexHost = hostIdx.toString(16).padStart(2, '0');
      net.containers.push({
        containerId: container.id,
        containerName: container.name,
        ipv4Address: `${prefix}.${hostIdx}`,
        macAddress: `02:42:ac:19:00:${hexHost}`,
      });
    },

    async networkDisconnect(
      serverId: string,
      networkId: string,
      containerId: string,
    ): Promise<void> {
      assertDockerReachable(serverId);
      const list = networksByServer.get(serverId) ?? [];
      const net = list.find((n) => n.id === networkId || n.name === networkId);
      if (!net) {
        throw new IpcClientError({
          code: 'RESOURCE_NOT_FOUND',
          message: `Network "${networkId}" was not found.`,
          serverId,
          retryable: false,
        });
      }
      net.containers = net.containers.filter((c) => c.containerId !== containerId);
    },

    async preferencesGet() {
      return { ...preferences };
    },

    async preferencesSet(prefs: Partial<UserPreferences>) {
      preferences = { ...preferences, ...prefs };
      return { ...preferences };
    },

    async certificatesList() {
      return certificates.map((c) => ({ ...c }));
    },

    async storageSummary() {
      let metricsCount = 0;
      for (const frames of hostMetricsHistoryByServer.values()) {
        metricsCount += frames.length;
      }
      let statsCount = 0;
      for (const frames of containerStatsHistoryByKey.values()) {
        statsCount += frames.length;
      }
      let logsCount = 0;
      let logsBytes = 0;
      for (const rows of containerLogsHistoryByKey.values()) {
        logsCount += rows.length;
        for (const r of rows) {
          logsBytes += r.timestamp.length + r.stream.length + r.message.length + 24;
        }
      }
      const eventsCount = dockerEventsHistoryList.length;
      const eventsBytes = eventsCount * 160;
      const metricsBytes = metricsCount * 128;
      const statsBytes = statsCount * 96;
      const dbBytes = 65536 + logsBytes + eventsBytes + metricsBytes + statsBytes;
      return {
        dbPath: '~/Library/Application Support/io.hako.desktop/hako.sqlite',
        dbBytes,
        cacheBytes: 0,
        totalBytes: dbBytes,
        eventsCount,
        eventsBytes,
        logsCount,
        logsBytes,
        metricsCount,
        metricsBytes,
        statsCount,
        statsBytes,
        historyCount: 0,
        historyBytes: 0,
      };
    },

    async storageClearCache() {
      hostMetricsHistoryByServer.clear();
      containerStatsHistoryByKey.clear();
      return this.storageSummary();
    },

    async storageClearHistory(scope: 'events' | 'logs' | 'all') {
      if (scope === 'events' || scope === 'all') {
        dockerEventsHistoryList.length = 0;
      }
      if (scope === 'logs' || scope === 'all') {
        containerLogsHistoryByKey.clear();
      }
      return this.storageSummary();
    },
  };
}
