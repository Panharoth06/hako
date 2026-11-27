import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import type { AppError, ConnectionState, HealthStatus } from '@/types/ipc';

export type ConnectionSeverity = 'success' | 'warning' | 'danger' | 'neutral';

export interface ConnectionDisplayMeta {
  state: ConnectionState;
  label: string;
  severity: ConnectionSeverity;
  agentReachable: boolean;
  dockerReachable: boolean;
}

const STATE_META: Record<ConnectionState, Omit<ConnectionDisplayMeta, 'state'>> = {
  CONNECTED: {
    label: 'Connected',
    severity: 'success',
    agentReachable: true,
    dockerReachable: true,
  },
  CONNECTING: {
    label: 'Connecting',
    severity: 'warning',
    agentReachable: false,
    dockerReachable: false,
  },
  AUTHENTICATING: {
    label: 'Authenticating',
    severity: 'warning',
    agentReachable: false,
    dockerReachable: false,
  },
  RECONNECTING: {
    label: 'Reconnecting',
    severity: 'warning',
    agentReachable: false,
    dockerReachable: false,
  },
  DEGRADED: {
    label: 'Degraded',
    severity: 'warning',
    agentReachable: true,
    dockerReachable: true,
  },
  DISCONNECTED: {
    label: 'Disconnected',
    severity: 'neutral',
    agentReachable: false,
    dockerReachable: false,
  },
  DOCKER_UNAVAILABLE: {
    label: 'Docker Unavailable',
    severity: 'warning',
    agentReachable: true,
    dockerReachable: false,
  },
  AGENT_UNAVAILABLE: {
    label: 'Agent Unavailable',
    severity: 'danger',
    agentReachable: false,
    dockerReachable: false,
  },
  CERTIFICATE_INVALID: {
    label: 'Certificate Mismatch',
    severity: 'danger',
    agentReachable: false,
    dockerReachable: false,
  },
  UNAUTHORIZED: {
    label: 'Unauthorized',
    severity: 'danger',
    agentReachable: true,
    dockerReachable: false,
  },
  CONNECTION_TIMEOUT: {
    label: 'Connection Timeout',
    severity: 'danger',
    agentReachable: false,
    dockerReachable: false,
  },
};

export function mapErrorCodeToConnectionState(error: AppError): ConnectionState {
  switch (error.code) {
    case 'CERTIFICATE_INVALID':
      return 'CERTIFICATE_INVALID';
    case 'AUTHENTICATION_FAILED':
    case 'PERMISSION_DENIED':
      return 'UNAUTHORIZED';
    case 'DOCKER_UNAVAILABLE':
      return 'DOCKER_UNAVAILABLE';
    case 'AGENT_UNAVAILABLE':
    case 'CONNECTION_FAILED':
      return 'AGENT_UNAVAILABLE';
    case 'OPERATION_TIMEOUT':
      return 'CONNECTION_TIMEOUT';
    default:
      return 'DEGRADED';
  }
}

export const useConnectionStore = defineStore('connection', () => {
  const statusByServer = ref<Record<string, ConnectionState>>({});
  const errorByServer = ref<Record<string, AppError | null>>({});
  const healthByServer = ref<Record<string, HealthStatus>>({});
  const reconnectAttempts = ref<Record<string, number>>({});

  function getState(serverId: string): ConnectionState {
    return statusByServer.value[serverId] ?? 'DISCONNECTED';
  }

  function getError(serverId: string): AppError | null {
    return errorByServer.value[serverId] ?? null;
  }

  function getDisplayMeta(serverId: string): ConnectionDisplayMeta {
    const state = getState(serverId);
    const meta = STATE_META[state];
    return { state, ...meta };
  }

  function isConnected(serverId: string): boolean {
    const state = getState(serverId);
    return state === 'CONNECTED' || state === 'DEGRADED';
  }

  function setStatus(serverId: string, state: ConnectionState, error: AppError | null = null) {
    statusByServer.value = {
      ...statusByServer.value,
      [serverId]: state,
    };
    errorByServer.value = {
      ...errorByServer.value,
      [serverId]: error,
    };
    if (state === 'CONNECTED') {
      reconnectAttempts.value = {
        ...reconnectAttempts.value,
        [serverId]: 0,
      };
    }
  }

  function setError(serverId: string, error: AppError) {
    const mappedState = mapErrorCodeToConnectionState(error);
    setStatus(serverId, mappedState, error);
  }

  function setHealth(serverId: string, health: HealthStatus) {
    healthByServer.value = {
      ...healthByServer.value,
      [serverId]: health,
    };
    const existingError = errorByServer.value[serverId] ?? null;
    const nextError =
      health.error !== undefined
        ? health.error
        : health.state === 'CONNECTED' || health.state === 'DISCONNECTED'
          ? null
          : existingError;
    setStatus(serverId, health.state, nextError);
  }

  function incrementReconnect(serverId: string) {
    const next = (reconnectAttempts.value[serverId] ?? 0) + 1;
    reconnectAttempts.value = {
      ...reconnectAttempts.value,
      [serverId]: next,
    };
    setStatus(serverId, 'RECONNECTING', errorByServer.value[serverId] ?? null);
  }

  function clearServer(serverId: string) {
    const nextStatuses = { ...statusByServer.value };
    const nextErrors = { ...errorByServer.value };
    const nextHealth = { ...healthByServer.value };
    const nextAttempts = { ...reconnectAttempts.value };
    delete nextStatuses[serverId];
    delete nextErrors[serverId];
    delete nextHealth[serverId];
    delete nextAttempts[serverId];
    statusByServer.value = nextStatuses;
    errorByServer.value = nextErrors;
    healthByServer.value = nextHealth;
    reconnectAttempts.value = nextAttempts;
  }

  const connectedServerIds = computed(() =>
    Object.entries(statusByServer.value)
      .filter(([, state]) => state === 'CONNECTED' || state === 'DEGRADED')
      .map(([id]) => id),
  );

  return {
    statusByServer,
    errorByServer,
    healthByServer,
    reconnectAttempts,
    connectedServerIds,
    getState,
    getError,
    getDisplayMeta,
    isConnected,
    setStatus,
    setError,
    setHealth,
    incrementReconnect,
    clearServer,
  };
});
