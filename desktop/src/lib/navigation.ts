import {
  Activity,
  Box,
  HardDrive,
  Layers,
  LayoutDashboard,
  Network,
  ScrollText,
  Server as ServerIcon,
  Settings,
  TerminalSquare,
} from 'lucide-vue-next';

export interface NavItem {
  id: string;
  label: string;
  to: string;
  icon: typeof LayoutDashboard;
  section: 'core' | 'resources' | 'telemetry' | 'system';
  keywords: string;
}

export const APP_NAV_ITEMS: readonly NavItem[] = [
  {
    id: 'overview',
    label: 'Overview',
    to: '/',
    icon: LayoutDashboard,
    section: 'core',
    keywords: 'dashboard home fleet health',
  },
  {
    id: 'servers',
    label: 'Servers',
    to: '/servers',
    icon: ServerIcon,
    section: 'core',
    keywords: 'hosts ssh mtls connections',
  },
  {
    id: 'containers',
    label: 'Containers',
    to: '/containers',
    icon: Box,
    section: 'core',
    keywords: 'docker compose stacks services',
  },
  {
    id: 'images',
    label: 'Images',
    to: '/images',
    icon: Layers,
    section: 'resources',
    keywords: 'pull tag prune registry layers',
  },
  {
    id: 'volumes',
    label: 'Volumes',
    to: '/volumes',
    icon: HardDrive,
    section: 'resources',
    keywords: 'storage mounts persistent disk',
  },
  {
    id: 'networks',
    label: 'Networks',
    to: '/networks',
    icon: Network,
    section: 'resources',
    keywords: 'bridge subnet gateway dns',
  },
  {
    id: 'monitoring',
    label: 'Monitoring',
    to: '/monitoring',
    icon: Activity,
    section: 'telemetry',
    keywords: 'cpu memory disk load telemetry charts',
  },
  {
    id: 'logs',
    label: 'Logs',
    to: '/logs',
    icon: ScrollText,
    section: 'telemetry',
    keywords: 'stdout stderr stream tail',
  },
  {
    id: 'terminal',
    label: 'Terminal',
    to: '/terminal',
    icon: TerminalSquare,
    section: 'telemetry',
    keywords: 'shell exec bash sh console',
  },
  {
    id: 'settings',
    label: 'Settings',
    to: '/settings',
    icon: Settings,
    section: 'system',
    keywords: 'theme preferences certificates',
  },
];
