import type { XtermThemePalette } from '@/lib/themeTokens';

export type AnsiPaletteKey =
  | 'black'
  | 'red'
  | 'green'
  | 'yellow'
  | 'blue'
  | 'magenta'
  | 'cyan'
  | 'white'
  | 'brightBlack'
  | 'brightRed'
  | 'brightGreen'
  | 'brightYellow'
  | 'brightBlue'
  | 'brightMagenta'
  | 'brightCyan'
  | 'brightWhite';

export type AnsiColor =
  | { kind: 'palette'; key: AnsiPaletteKey }
  | { kind: 'rgb'; value: string };

export interface AnsiSegment {
  text: string;
  fg?: AnsiColor;
  bg?: AnsiColor;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  inverse?: boolean;
  strikethrough?: boolean;
}

interface SgrState {
  fg?: AnsiColor;
  bg?: AnsiColor;
  bold: boolean;
  dim: boolean;
  italic: boolean;
  underline: boolean;
  inverse: boolean;
  strikethrough: boolean;
}

const STANDARD_KEYS: readonly AnsiPaletteKey[] = [
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
];

const BRIGHT_KEYS: readonly AnsiPaletteKey[] = [
  'brightBlack',
  'brightRed',
  'brightGreen',
  'brightYellow',
  'brightBlue',
  'brightMagenta',
  'brightCyan',
  'brightWhite',
];

const ALL_PALETTE_KEYS: readonly AnsiPaletteKey[] = [...STANDARD_KEYS, ...BRIGHT_KEYS];

function emptyState(): SgrState {
  return {
    fg: undefined,
    bg: undefined,
    bold: false,
    dim: false,
    italic: false,
    underline: false,
    inverse: false,
    strikethrough: false,
  };
}

function clampByte(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(255, Math.round(n)));
}

function color256(index: number): AnsiColor | undefined {
  if (!Number.isFinite(index) || index < 0 || index > 255) return undefined;
  if (index < 16) {
    return { kind: 'palette', key: ALL_PALETTE_KEYS[index]! };
  }
  if (index < 232) {
    const offset = index - 16;
    const r = Math.floor(offset / 36);
    const g = Math.floor((offset % 36) / 6);
    const b = offset % 6;
    const scale = (v: number) => (v === 0 ? 0 : 55 + v * 40);
    return { kind: 'rgb', value: `rgb(${scale(r)}, ${scale(g)}, ${scale(b)})` };
  }
  const gray = 8 + (index - 232) * 10;
  return { kind: 'rgb', value: `rgb(${gray}, ${gray}, ${gray})` };
}

function isControlByteToStrip(code: number): boolean {
  return (code >= 0x00 && code <= 0x08) || (code >= 0x0b && code <= 0x1f) || code === 0x7f;
}

function hasControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    if (isControlByteToStrip(text.charCodeAt(i))) return true;
  }
  return false;
}

function stripDisallowedControls(text: string): string {
  if (!hasControlChars(text)) return text;
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    if (!isControlByteToStrip(text.charCodeAt(i))) {
      out += text[i];
    }
  }
  return out;
}

function findSequenceEnd(
  input: string,
  escIndex: number,
): { nextIndex: number; kind: 'csi' | 'osc' | 'other'; finalChar: string; body: string } {
  const next = input[escIndex + 1];
  if (next === '[') {
    let j = escIndex + 2;
    while (j < input.length) {
      const code = input.charCodeAt(j);
      if (code >= 0x40 && code <= 0x7e) {
        return {
          nextIndex: j + 1,
          kind: 'csi',
          finalChar: input[j]!,
          body: input.slice(escIndex + 2, j),
        };
      }
      j += 1;
    }
    return { nextIndex: input.length, kind: 'csi', finalChar: '', body: '' };
  }

  if (next === ']') {
    let j = escIndex + 2;
    while (j < input.length) {
      const ch = input[j];
      if (ch === '\u0007') {
        return { nextIndex: j + 1, kind: 'osc', finalChar: ch, body: '' };
      }
      if (ch === '\u001b' && input[j + 1] === '\\') {
        return { nextIndex: j + 2, kind: 'osc', finalChar: '\\', body: '' };
      }
      j += 1;
    }
    return { nextIndex: input.length, kind: 'osc', finalChar: '', body: '' };
  }

  return {
    nextIndex: Math.min(input.length, escIndex + (next ? 2 : 1)),
    kind: 'other',
    finalChar: '',
    body: '',
  };
}

function parseExtendedColor(parts: string[], startIndex: number): { color?: AnsiColor; consumed: number } {
  const mode = Number.parseInt(parts[startIndex + 1] ?? '', 10);
  if (mode === 5) {
    const idx = Number.parseInt(parts[startIndex + 2] ?? '', 10);
    return { color: color256(idx), consumed: 3 };
  }
  if (mode === 2) {
    // Handles both `38;2;r;g;b` / `38:2:r:g:b` and `38:2:colorspace:r:g:b`
    const remaining = parts.length - (startIndex + 2);
    const hasColorSpace = remaining >= 4 && (parts[startIndex + 2] === '' || remaining === 4);
    const offset = hasColorSpace ? startIndex + 3 : startIndex + 2;
    const r = Number.parseInt(parts[offset] ?? '', 10);
    const g = Number.parseInt(parts[offset + 1] ?? '', 10);
    const b = Number.parseInt(parts[offset + 2] ?? '', 10);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return {
        color: { kind: 'rgb', value: `rgb(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)})` },
        consumed: hasColorSpace ? 6 : 5,
      };
    }
    return { consumed: remaining + 2 };
  }
  return { consumed: 1 };
}

function applySgrBody(state: SgrState, body: string): void {
  if (body.length === 0) {
    Object.assign(state, emptyState());
    return;
  }

  const semiTokens = body.split(';');
  for (let i = 0; i < semiTokens.length; i += 1) {
    const raw = semiTokens[i] ?? '';
    if (raw.includes(':')) {
      const subParts = raw.split(':');
      const lead = Number.parseInt(subParts[0] ?? '', 10);
      if (lead === 38 || lead === 48) {
        const parsed = parseExtendedColor(subParts, 0);
        if (parsed.color) {
          if (lead === 38) state.fg = parsed.color;
          else state.bg = parsed.color;
        }
        continue;
      }
      // Fall back to treating colon-separated SGR codes sequentially
      for (const part of subParts) {
        applySingleSgrCode(state, part === '' ? 0 : Number.parseInt(part, 10));
      }
      continue;
    }

    const code = raw === '' ? 0 : Number.parseInt(raw, 10);
    if (code === 38 || code === 48) {
      const parsed = parseExtendedColor(semiTokens, i);
      if (parsed.color) {
        if (code === 38) state.fg = parsed.color;
        else state.bg = parsed.color;
      }
      i += Math.max(0, parsed.consumed - 1);
      continue;
    }
    applySingleSgrCode(state, code);
  }
}

function applySingleSgrCode(state: SgrState, code: number): void {
  if (!Number.isFinite(code)) return;
  if (code === 0) {
    Object.assign(state, emptyState());
  } else if (code === 1) {
    state.bold = true;
  } else if (code === 2) {
    state.dim = true;
  } else if (code === 3) {
    state.italic = true;
  } else if (code === 4) {
    state.underline = true;
  } else if (code === 7) {
    state.inverse = true;
  } else if (code === 9) {
    state.strikethrough = true;
  } else if (code === 22) {
    state.bold = false;
    state.dim = false;
  } else if (code === 23) {
    state.italic = false;
  } else if (code === 24) {
    state.underline = false;
  } else if (code === 27) {
    state.inverse = false;
  } else if (code === 29) {
    state.strikethrough = false;
  } else if (code >= 30 && code <= 37) {
    state.fg = { kind: 'palette', key: STANDARD_KEYS[code - 30]! };
  } else if (code === 39) {
    state.fg = undefined;
  } else if (code >= 40 && code <= 47) {
    state.bg = { kind: 'palette', key: STANDARD_KEYS[code - 40]! };
  } else if (code === 49) {
    state.bg = undefined;
  } else if (code >= 90 && code <= 97) {
    state.fg = { kind: 'palette', key: BRIGHT_KEYS[code - 90]! };
  } else if (code >= 100 && code <= 107) {
    state.bg = { kind: 'palette', key: BRIGHT_KEYS[code - 100]! };
  }
}

function sameColor(a?: AnsiColor, b?: AnsiColor): boolean {
  if (!a && !b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  return a.kind === 'palette' ? a.key === (b as { kind: 'palette'; key: AnsiPaletteKey }).key : a.value === (b as { kind: 'rgb'; value: string }).value;
}

export function isStyledAnsiSegment(seg: AnsiSegment | undefined): boolean {
  if (!seg) return false;
  return Boolean(
    seg.fg ||
      seg.bg ||
      seg.bold ||
      seg.dim ||
      seg.italic ||
      seg.underline ||
      seg.inverse ||
      seg.strikethrough,
  );
}

/** Strips ANSI CSI/OSC sequences and disallowed C0 control bytes, returning clean plain text. */
export function stripAnsi(input: string): string {
  if (!input.includes('\u001b')) {
    return stripDisallowedControls(input);
  }
  let out = '';
  let pos = 0;
  while (pos < input.length) {
    const esc = input.indexOf('\u001b', pos);
    if (esc === -1) {
      out += stripDisallowedControls(input.slice(pos));
      break;
    }
    if (esc > pos) {
      out += stripDisallowedControls(input.slice(pos, esc));
    }
    pos = findSequenceEnd(input, esc).nextIndex;
  }
  return out;
}

/** Parses a log line containing ANSI SGR sequences into styled text segments without HTML interpolation. */
export function parseAnsi(input: string): AnsiSegment[] {
  if (!input) return [];
  if (!input.includes('\u001b')) {
    const clean = stripDisallowedControls(input);
    return clean ? [{ text: clean }] : [];
  }

  const segments: AnsiSegment[] = [];
  const state = emptyState();
  let pos = 0;

  const pushText = (rawChunk: string) => {
    const text = stripDisallowedControls(rawChunk);
    if (!text) return;
    const prev = segments[segments.length - 1];
    if (
      prev &&
      sameColor(prev.fg, state.fg) &&
      sameColor(prev.bg, state.bg) &&
      Boolean(prev.bold) === state.bold &&
      Boolean(prev.dim) === state.dim &&
      Boolean(prev.italic) === state.italic &&
      Boolean(prev.underline) === state.underline &&
      Boolean(prev.inverse) === state.inverse &&
      Boolean(prev.strikethrough) === state.strikethrough
    ) {
      prev.text += text;
      return;
    }
    const seg: AnsiSegment = { text };
    if (state.fg) seg.fg = state.fg;
    if (state.bg) seg.bg = state.bg;
    if (state.bold) seg.bold = true;
    if (state.dim) seg.dim = true;
    if (state.italic) seg.italic = true;
    if (state.underline) seg.underline = true;
    if (state.inverse) seg.inverse = true;
    if (state.strikethrough) seg.strikethrough = true;
    segments.push(seg);
  };

  while (pos < input.length) {
    const esc = input.indexOf('\u001b', pos);
    if (esc === -1) {
      pushText(input.slice(pos));
      break;
    }
    if (esc > pos) {
      pushText(input.slice(pos, esc));
    }
    const seq = findSequenceEnd(input, esc);
    if (seq.kind === 'csi' && seq.finalChar === 'm') {
      applySgrBody(state, seq.body);
    }
    pos = seq.nextIndex;
  }

  return segments;
}

function resolveColor(color: AnsiColor | undefined, palette: XtermThemePalette): string | undefined {
  if (!color) return undefined;
  return color.kind === 'palette' ? palette[color.key] : color.value;
}

/** Converts an AnsiSegment into inline CSS styles backed by the active theme palette. */
export function resolveAnsiSegmentStyle(
  seg: AnsiSegment,
  palette: XtermThemePalette,
): Record<string, string> {
  const styles: Record<string, string> = {};
  const fg = resolveColor(seg.fg, palette);
  const bg = resolveColor(seg.bg, palette);

  if (seg.inverse) {
    styles.color = bg ?? palette.background;
    styles.backgroundColor = fg ?? palette.foreground;
  } else {
    if (fg) styles.color = fg;
    if (bg) styles.backgroundColor = bg;
  }

  return styles;
}
