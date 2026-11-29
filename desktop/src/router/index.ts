import {
  createMemoryHistory,
  createRouter,
  createWebHashHistory,
  type RouteRecordRaw,
} from 'vue-router';
import ContainerDetailView from '@/features/containers/ContainerDetailView.vue';
import ContainersView from '@/features/containers/ContainersView.vue';
import OverviewView from '@/features/dashboard/OverviewView.vue';
import ImagesView from '@/features/images/ImagesView.vue';
import LogsView from '@/features/logs/LogsView.vue';
import MonitoringView from '@/features/monitoring/MonitoringView.vue';
import NetworksView from '@/features/networks/NetworksView.vue';
import ServersView from '@/features/servers/ServersView.vue';
import SettingsView from '@/features/settings/SettingsView.vue';
import TerminalView from '@/features/terminal/TerminalView.vue';
import VolumesView from '@/features/volumes/VolumesView.vue';

export const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'overview',
    component: OverviewView,
    meta: { title: 'Overview', fullHeight: 'lg' },
  },
  {
    path: '/servers',
    name: 'servers',
    component: ServersView,
    meta: { title: 'Servers' },
  },
  {
    path: '/containers',
    name: 'containers',
    component: ContainersView,
    meta: { title: 'Containers', fullHeight: true },
  },
  {
    path: '/containers/:serverId/:containerId',
    name: 'container-detail',
    component: ContainerDetailView,
    meta: { title: 'Container Detail', fullHeight: true },
  },
  {
    path: '/images',
    name: 'images',
    component: ImagesView,
    meta: { title: 'Images' },
  },
  {
    path: '/volumes',
    name: 'volumes',
    component: VolumesView,
    meta: { title: 'Volumes' },
  },
  {
    path: '/networks',
    name: 'networks',
    component: NetworksView,
    meta: { title: 'Networks' },
  },
  {
    path: '/monitoring',
    name: 'monitoring',
    component: MonitoringView,
    meta: { title: 'Monitoring' },
  },
  {
    path: '/logs',
    name: 'logs',
    component: LogsView,
    meta: { title: 'Logs', fullHeight: true },
  },
  {
    path: '/terminal',
    name: 'terminal',
    component: TerminalView,
    meta: { title: 'Terminal', fullHeight: true },
  },
  {
    path: '/settings',
    name: 'settings',
    component: SettingsView,
    meta: { title: 'Settings' },
  },
];

export function createAppRouter(memory = false) {
  const router = createRouter({
    history: memory ? createMemoryHistory() : createWebHashHistory(),
    routes,
  });

  router.afterEach((to) => {
    if (typeof document !== 'undefined') {
      const pageTitle = typeof to.meta.title === 'string' ? to.meta.title : 'Hako';
      document.title = `${pageTitle} | Hako`;
    }
  });

  return router;
}

const router = createAppRouter(false);
export default router;
