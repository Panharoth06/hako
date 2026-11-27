<script setup lang="ts">
import { ref, watch } from 'vue';
import { KeyRound, RefreshCw, ShieldAlert, Terminal } from 'lucide-vue-next';
import Badge from '@/components/ui/Badge.vue';
import Button from '@/components/ui/Button.vue';
import Dialog from '@/components/ui/Dialog.vue';
import ErrorBanner from '@/components/ui/ErrorBanner.vue';
import InfoDisclosure from '@/components/ui/InfoDisclosure.vue';
import Input from '@/components/ui/Input.vue';
import Tabs from '@/components/ui/Tabs.vue';
import TabsContent from '@/components/ui/TabsContent.vue';
import TabsList from '@/components/ui/TabsList.vue';
import TabsTrigger from '@/components/ui/TabsTrigger.vue';
import { useServers } from '@/composables/useServers';
import { isAppError, toAppError } from '@/services/tauri/client';
import { useServerStore } from '@/stores/server';
import type { AppError, SshHostEntry } from '@/types/ipc';

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  added: [serverId: string];
}>();

const serverStore = useServerStore();
const { discoverSshHosts, addSshServer, enrollMtlsServer, discoveringSsh, submitting } =
  useServers();

const activeTab = ref<'ssh' | 'mtls'>('ssh');
const formError = ref<AppError | null>(null);
const fieldErrors = ref<Record<string, boolean>>({});

// SSH fields
const selectedAlias = ref<string>('');
const sshName = ref('');
const sshHost = ref('');
const sshPort = ref('22');
const sshUser = ref('root');

// mTLS fields
const mtlsName = ref('');
const mtlsHost = ref('');
const mtlsPort = ref('9443');
const mtlsToken = ref('');
const mtlsFingerprint = ref('');

const fieldLabelClass = 'text-3xs font-semibold uppercase tracking-widest text-fg-subtle';

watch(
  () => props.open,
  async (isOpen) => {
    if (isOpen) {
      formError.value = null;
      fieldErrors.value = {};
      await discoverSshHosts();
    } else {
      mtlsToken.value = '';
      formError.value = null;
      fieldErrors.value = {};
    }
  },
  { immediate: true },
);

function selectDiscoveredHost(host: SshHostEntry) {
  selectedAlias.value = host.alias;
  sshName.value = host.alias;
  sshHost.value = host.hostName;
  sshPort.value = String(host.port || 22);
  sshUser.value = host.user || 'root';
  formError.value = null;
  fieldErrors.value = {};
}

async function handleAddSsh() {
  formError.value = null;
  const nextErrors: Record<string, boolean> = {};
  if (!sshHost.value.trim()) nextErrors.sshHost = true;
  if (!sshUser.value.trim()) nextErrors.sshUser = true;
  const parsedPort = Number(sshPort.value || '22');
  if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
    nextErrors.sshPort = true;
  }
  fieldErrors.value = nextErrors;
  if (Object.keys(nextErrors).length > 0) {
    formError.value = {
      code: 'INVALID_REQUEST',
      message: 'SSH host, username, and a valid TCP port (1-65535) are required.',
      retryable: false,
    };
    return;
  }

  try {
    const server = await addSshServer({
      name: sshName.value.trim() || sshHost.value.trim(),
      host: sshHost.value.trim(),
      port: parsedPort,
      sshHostAlias: selectedAlias.value || undefined,
      sshUser: sshUser.value.trim(),
    });
    emit('added', server.id);
    emit('update:open', false);
  } catch (err) {
    formError.value = isAppError(err) ? err : toAppError(err);
  }
}

async function handleEnrollMtls() {
  formError.value = null;
  const nextErrors: Record<string, boolean> = {};
  if (!mtlsHost.value.trim()) nextErrors.mtlsHost = true;
  const parsedPort = Number(mtlsPort.value || '9443');
  if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
    nextErrors.mtlsPort = true;
  }
  if (!mtlsToken.value.trim()) nextErrors.mtlsToken = true;
  if (!mtlsFingerprint.value.trim()) nextErrors.mtlsFingerprint = true;
  fieldErrors.value = nextErrors;
  if (Object.keys(nextErrors).length > 0) {
    formError.value = {
      code: 'INVALID_REQUEST',
      message:
        'Host, valid daemon port (1-65535), enrollment token, and server SHA-256 fingerprint are required.',
      retryable: false,
    };
    return;
  }

  try {
    const server = await enrollMtlsServer({
      name: mtlsName.value.trim() || mtlsHost.value.trim(),
      host: mtlsHost.value.trim(),
      port: parsedPort,
      token: mtlsToken.value.trim(),
      expectedFingerprint: mtlsFingerprint.value.trim(),
    });
    emit('added', server.id);
    emit('update:open', false);
  } catch (err) {
    formError.value = isAppError(err) ? err : toAppError(err);
  }
}
</script>

<template>
  <Dialog
    :open="props.open"
    title="Add Server"
    description="Connect via ~/.ssh/config auto-bootstrap or direct mTLS enrollment."
    class="max-w-2xl"
    @update:open="emit('update:open', $event)"
  >
    <Tabs v-model="activeTab" class="w-full">
      <div class="flex items-center justify-between gap-2">
        <TabsList aria-label="Server connection mode" class="grid flex-1 grid-cols-2">
          <TabsTrigger value="ssh" class="flex-1">
            <Terminal class="h-3.5 w-3.5" aria-hidden="true" />
            SSH Host
            <Badge variant="outline" class="ml-0.5 font-normal">Recommended</Badge>
          </TabsTrigger>
          <TabsTrigger value="mtls" class="flex-1">
            <KeyRound class="h-3.5 w-3.5" aria-hidden="true" />
            Direct mTLS
          </TabsTrigger>
        </TabsList>
        <InfoDisclosure
          label="Compare SSH and Direct mTLS"
          short-text="SSH needs zero server setup; Direct mTLS uses a persistent systemd daemon on :9443."
          long-text="Use SSH Host when your VM is already reachable via ~/.ssh/config or ssh-agent—dockview streams the agent over stdio automatically. Choose Direct mTLS when SSH is restricted or you want pinned client/server TLS certificates."
        />
      </div>

      <TabsContent value="ssh" class="space-y-4">
        <div class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5">
              <span :class="fieldLabelClass">Discovered SSH Hosts</span>
              <InfoDisclosure
                label="About SSH host and key discovery"
                short-text="Reads ~/.ssh/config aliases, ProxyJump, and keys from your local ssh-agent."
                long-text="dockview reads ~/.ssh/config automatically and authenticates through your running ssh-agent or configured IdentityFile without storing passphrases in SQLite."
              />
            </div>
            <Button variant="ghost" size="xs" :disabled="discoveringSsh" @click="discoverSshHosts">
              <RefreshCw
                class="h-3 w-3"
                :class="{ 'animate-spin': discoveringSsh }"
                aria-hidden="true"
              />
              Refresh
            </Button>
          </div>

          <div
            v-if="serverStore.sshHosts.length === 0"
            class="rounded-control border border-border bg-surface-muted px-3 py-2.5 text-meta text-fg-muted"
          >
            No hosts found in ~/.ssh/config. Enter SSH details manually below.
          </div>

          <div v-else class="max-h-40 space-y-1.5 overflow-y-auto dv-scroll pr-1">
            <button
              v-for="entry in serverStore.sshHosts"
              :key="entry.alias"
              type="button"
              class="flex w-full items-center justify-between gap-3 rounded-control border px-3 py-2 text-left transition-colors cursor-pointer"
              :class="
                selectedAlias === entry.alias
                  ? 'border-accent bg-accent-soft/50'
                  : 'border-border bg-surface hover:border-border-strong hover:bg-surface-muted'
              "
              @click="selectDiscoveredHost(entry)"
            >
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="text-body font-medium text-fg">{{ entry.alias }}</span>
                  <Badge v-if="entry.proxyJump" variant="info">
                    ProxyJump: {{ entry.proxyJump }}
                  </Badge>
                </div>
                <p class="mt-0.5 font-mono text-2xs text-fg-muted">
                  {{ entry.user }}@{{ entry.hostName }}:{{ entry.port }}
                </p>
              </div>
              <span v-if="entry.identityFile" class="shrink-0 font-mono text-2xs text-fg-subtle">
                {{ entry.identityFile }}
              </span>
            </button>
          </div>
        </div>

        <form
          id="ssh-server-form"
          novalidate
          class="grid grid-cols-2 gap-3 border-t border-border pt-4"
          @submit.prevent="handleAddSsh"
        >
          <div class="col-span-2 space-y-1.5">
            <label for="ssh-name" :class="fieldLabelClass">Display Name</label>
            <Input id="ssh-name" v-model="sshName" placeholder="prod-eu-1" />
          </div>
          <div class="col-span-2 space-y-1.5">
            <label for="ssh-host" :class="fieldLabelClass">Host / IP</label>
            <Input
              id="ssh-host"
              v-model="sshHost"
              placeholder="10.24.10.14"
              :invalid="Boolean(fieldErrors.sshHost)"
            />
          </div>
          <div class="col-span-1 space-y-1.5">
            <label for="ssh-user" :class="fieldLabelClass">SSH User</label>
            <Input
              id="ssh-user"
              v-model="sshUser"
              placeholder="deploy"
              :invalid="Boolean(fieldErrors.sshUser)"
            />
          </div>
          <div class="col-span-1 space-y-1.5">
            <label for="ssh-port" :class="fieldLabelClass">Port</label>
            <Input
              id="ssh-port"
              v-model="sshPort"
              inputmode="numeric"
              placeholder="22"
              :invalid="Boolean(fieldErrors.sshPort)"
            />
          </div>
        </form>
      </TabsContent>

      <TabsContent value="mtls" class="space-y-4">
        <div
          class="flex items-start gap-2.5 rounded-control border border-warning-border bg-warning-soft px-3 py-2.5 text-meta text-warning"
        >
          <ShieldAlert class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p class="text-fg">
            Verify the server SHA-256 fingerprint out-of-band from
            <span class="font-mono">dockview-agent enroll</span> before trusting.
          </p>
        </div>

        <form
          id="mtls-server-form"
          novalidate
          class="grid grid-cols-2 gap-3"
          @submit.prevent="handleEnrollMtls"
        >
          <div class="col-span-2 space-y-1.5">
            <label for="mtls-name" :class="fieldLabelClass">Display Name</label>
            <Input id="mtls-name" v-model="mtlsName" placeholder="core-worker-02" />
          </div>
          <div class="col-span-2 space-y-1.5 sm:col-span-1">
            <label for="mtls-host" :class="fieldLabelClass">Host / IP</label>
            <Input
              id="mtls-host"
              v-model="mtlsHost"
              placeholder="10.24.18.92"
              :invalid="Boolean(fieldErrors.mtlsHost)"
            />
          </div>
          <div class="col-span-2 space-y-1.5 sm:col-span-1">
            <label for="mtls-port" :class="fieldLabelClass">Daemon Port</label>
            <Input
              id="mtls-port"
              v-model="mtlsPort"
              inputmode="numeric"
              placeholder="9443"
              :invalid="Boolean(fieldErrors.mtlsPort)"
            />
          </div>
          <div class="col-span-2 space-y-1.5">
            <label for="mtls-token" :class="fieldLabelClass">One-Time Enrollment Token</label>
            <Input
              id="mtls-token"
              v-model="mtlsToken"
              placeholder="Paste single-use token"
              :invalid="Boolean(fieldErrors.mtlsToken)"
            />
          </div>
          <div class="col-span-2 space-y-1.5">
            <div class="flex items-center gap-1.5">
              <label for="mtls-fingerprint" :class="fieldLabelClass">
                Expected Server SHA-256 Fingerprint
              </label>
              <InfoDisclosure
                label="About SHA-256 certificate pinning"
                short-text="dockview pins the agent server certificate fingerprint in your OS Keychain."
                long-text="Run 'dockview-agent enroll --role Administrator' on the target host and paste the printed SHA-256 hex digest. Mismatches fail closed to block MITM attacks."
              />
            </div>
            <Input
              id="mtls-fingerprint"
              v-model="mtlsFingerprint"
              placeholder="64-character SHA-256 hex fingerprint"
              class="font-mono text-meta"
              :invalid="Boolean(fieldErrors.mtlsFingerprint)"
            />
          </div>
        </form>
      </TabsContent>
    </Tabs>

    <ErrorBanner v-if="formError" :error="formError" class="mt-4" />

    <template #footer>
      <Button variant="outline" @click="emit('update:open', false)">Cancel</Button>
      <Button
        v-if="activeTab === 'ssh'"
        type="submit"
        form="ssh-server-form"
        :disabled="submitting"
      >
        {{ submitting ? 'Adding...' : 'Add SSH Server' }}
      </Button>
      <Button v-else type="submit" form="mtls-server-form" :disabled="submitting">
        {{ submitting ? 'Enrolling...' : 'Enroll & Pin Certificate' }}
      </Button>
    </template>
  </Dialog>
</template>
