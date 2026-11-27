import type { TerminalThemePreference } from '@/types/ipc';

function readCssToken(name: string, fallback: string): string {
  if (typeof window === 'undefined' || typeof document === 'undefined') return fallback;
  const val = window.getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return val || fallback;
}

export interface ChartThemePalette {
  text: string;
  axis: string;
  grid: string;
  tooltipBg: string;
  tooltipBorder: string;
  tooltipText: string;
  accent: string;
  success: string;
  info: string;
  warning: string;
  danger: string;
  cpu: string;
  memory: string;
  ingress: string;
  egress: string;
}

export function getChartThemePalette(mode: 'light' | 'dark'): ChartThemePalette {
  const isDark = mode === 'dark';
  return {
    text: readCssToken('--dv-fg-subtle', isDark ? '#768091' : '#737373'),
    axis: readCssToken('--dv-fg-muted', isDark ? '#a1aab8' : '#525252'),
    grid: readCssToken('--dv-border', isDark ? '#2e343d' : '#e5e5e5'),
    tooltipBg: readCssToken('--dv-bg-surface-elevated', isDark ? '#22272e' : '#ffffff'),
    tooltipBorder: readCssToken('--dv-border', isDark ? '#2e343d' : '#e5e5e5'),
    tooltipText: readCssToken('--dv-fg-primary', isDark ? '#f3f5f8' : '#000000'),
    accent: readCssToken('--dv-accent', isDark ? '#f3f5f8' : '#000000'),
    success: readCssToken('--dv-success', isDark ? '#4ade80' : '#15803d'),
    info: readCssToken('--dv-info', isDark ? '#e5e5e5' : '#262626'),
    warning: readCssToken('--dv-warning', isDark ? '#fbbf24' : '#b45309'),
    danger: readCssToken('--dv-danger', isDark ? '#f87171' : '#b91c1c'),
    cpu: readCssToken('--dv-chart-cpu', isDark ? '#38bdf8' : '#0284c7'),
    memory: readCssToken('--dv-chart-memory', isDark ? '#818cf8' : '#4f46e5'),
    ingress: readCssToken('--dv-chart-ingress', isDark ? '#2dd4bf' : '#0d9488'),
    egress: readCssToken('--dv-chart-egress', isDark ? '#a78bfa' : '#7c3aed'),
  };
}

export interface XtermThemePalette {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent: string;
  selectionBackground: string;
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
}

const NAMED_XTERM_THEMES: Record<Exclude<TerminalThemePreference, 'auto'>, XtermThemePalette> = {
  'tokyo-night': {
    background: '#1a1b26',
    foreground: '#c0caf5',
    cursor: '#c0caf5',
    cursorAccent: '#1a1b26',
    selectionBackground: '#33467c',
    black: '#15161e',
    red: '#f7768e',
    green: '#9ece6a',
    yellow: '#e0af68',
    blue: '#7aa2f7',
    magenta: '#bb9af7',
    cyan: '#7dcfff',
    white: '#a9b1d6',
    brightBlack: '#565f89',
    brightRed: '#ff899d',
    brightGreen: '#9fe044',
    brightYellow: '#faba4a',
    brightBlue: '#8db0ff',
    brightMagenta: '#c7a9ff',
    brightCyan: '#a4daff',
    brightWhite: '#c0caf5',
  },
  nord: {
    background: '#2e3440',
    foreground: '#eceff4',
    cursor: '#d8dee9',
    cursorAccent: '#2e3440',
    selectionBackground: '#434c5e',
    black: '#3b4252',
    red: '#bf616a',
    green: '#a3be8c',
    yellow: '#ebcb8b',
    blue: '#81a1c1',
    magenta: '#b48ead',
    cyan: '#88c0d0',
    white: '#e5e9f0',
    brightBlack: '#4c566a',
    brightRed: '#d08770',
    brightGreen: '#b8d0a3',
    brightYellow: '#f2d9a2',
    brightBlue: '#8fb3d9',
    brightMagenta: '#c8a3c1',
    brightCyan: '#8fbcbb',
    brightWhite: '#eceff4',
  },
  'one-dark': {
    background: '#21252b',
    foreground: '#abb2bf',
    cursor: '#528bff',
    cursorAccent: '#21252b',
    selectionBackground: '#3e4451',
    black: '#282c34',
    red: '#e06c75',
    green: '#98c379',
    yellow: '#e5c07b',
    blue: '#61afef',
    magenta: '#c678dd',
    cyan: '#56b6c2',
    white: '#abb2bf',
    brightBlack: '#5c6370',
    brightRed: '#e88388',
    brightGreen: '#a8cc8c',
    brightYellow: '#ebd09c',
    brightBlue: '#79beff',
    brightMagenta: '#d291e4',
    brightCyan: '#70c5d0',
    brightWhite: '#ffffff',
  },
  'solarized-light': {
    background: '#fdf6e3',
    foreground: '#586e75',
    cursor: '#657b83',
    cursorAccent: '#fdf6e3',
    selectionBackground: '#eee8d5',
    black: '#073642',
    red: '#dc322f',
    green: '#859900',
    yellow: '#b58900',
    blue: '#268bd2',
    magenta: '#d33682',
    cyan: '#2aa198',
    white: '#eee8d5',
    brightBlack: '#586e75',
    brightRed: '#cb4b16',
    brightGreen: '#6d8200',
    brightYellow: '#9a7400',
    brightBlue: '#1d75b3',
    brightMagenta: '#6c71c4',
    brightCyan: '#218a82',
    brightWhite: '#fdf6e3',
  },
};

export function getXtermThemePalette(
  mode: 'light' | 'dark',
  terminalTheme: TerminalThemePreference = 'auto',
): XtermThemePalette {
  if (terminalTheme !== 'auto') {
    return NAMED_XTERM_THEMES[terminalTheme];
  }

  const isDark = mode === 'dark';
  const background = readCssToken('--dv-bg-console', isDark ? '#16191e' : '#fafafa');
  const foreground = readCssToken('--dv-console-fg', isDark ? '#f3f5f8' : '#000000');

  return {
    background,
    foreground,
    cursor: readCssToken('--dv-focus-ring', isDark ? '#f3f5f8' : '#000000'),
    cursorAccent: background,
    selectionBackground: readCssToken('--dv-accent-soft', isDark ? '#2a303a' : '#efefef'),
    black: readCssToken('--dv-bg-surface-muted', isDark ? '#252a31' : '#000000'),
    red: readCssToken('--dv-danger', isDark ? '#f87171' : '#b91c1c'),
    green: readCssToken('--dv-success', isDark ? '#4ade80' : '#15803d'),
    yellow: readCssToken('--dv-warning', isDark ? '#fbbf24' : '#b45309'),
    blue: isDark ? '#60a5fa' : '#1d4ed8',
    magenta: isDark ? '#a78bfa' : '#7c3aed',
    cyan: isDark ? '#22d3ee' : '#0891b2',
    white: foreground,
    brightBlack: isDark ? '#737373' : '#525252',
    brightRed: isDark ? '#fca5a5' : '#dc2626',
    brightGreen: isDark ? '#86efac' : '#16a34a',
    brightYellow: isDark ? '#fcd34d' : '#d97706',
    brightBlue: isDark ? '#93c5fd' : '#2563eb',
    brightMagenta: isDark ? '#c4b5fd' : '#8b5cf6',
    brightCyan: isDark ? '#67e8f9' : '#06b6d4',
    brightWhite: isDark ? '#ffffff' : '#171717',
  };
}
