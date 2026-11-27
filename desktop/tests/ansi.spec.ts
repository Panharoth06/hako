import { describe, expect, it } from 'vitest';
import { getXtermThemePalette } from '@/lib/themeTokens';
import {
  isStyledAnsiSegment,
  parseAnsi,
  resolveAnsiSegmentStyle,
  stripAnsi,
} from '@/utils/ansi';

describe('ansi log parser utilities', () => {
  it('parses Traefik/zerolog SGR sequences without leaving raw escapes', () => {
    const line =
      '\u001b[90m2026-11-27T12:11:12Z\u001b[0m \u001b[33mWRN\u001b[0m \u001b[1maliasHeadersStrategy is not configured\u001b[0m';
    const segments = parseAnsi(line);

    expect(stripAnsi(line)).toBe(
      '2026-11-27T12:11:12Z WRN aliasHeadersStrategy is not configured',
    );
    expect(segments.map((s) => s.text).join('')).toBe(stripAnsi(line));
    expect(segments[0]).toMatchObject({
      text: '2026-11-27T12:11:12Z',
      fg: { kind: 'palette', key: 'brightBlack' },
    });
    expect(segments[1]).toMatchObject({ text: ' ' });
    expect(isStyledAnsiSegment(segments[1])).toBe(false);
    expect(segments[2]).toMatchObject({
      text: 'WRN',
      fg: { kind: 'palette', key: 'yellow' },
    });
    expect(segments[4]).toMatchObject({
      text: 'aliasHeadersStrategy is not configured',
      bold: true,
    });
  });

  it('supports combined attributes, 256-color, truecolor, inverse, and resets', () => {
    const line =
      '\u001b[1;31mERR\u001b[22;39m \u001b[38;5;196m256fg\u001b[0m \u001b[38;2;12;34;56;48;2;200;210;220mrgb\u001b[0m \u001b[7;32minv\u001b[0m';
    const segments = parseAnsi(line);
    const palette = getXtermThemePalette('dark', 'auto');

    expect(segments[0]).toMatchObject({
      text: 'ERR',
      bold: true,
      fg: { kind: 'palette', key: 'red' },
    });
    expect(resolveAnsiSegmentStyle(segments[0]!, palette)).toEqual({
      color: palette.red,
    });

    expect(segments[2]).toMatchObject({
      text: '256fg',
      fg: { kind: 'rgb', value: 'rgb(255, 0, 0)' },
    });

    expect(segments[4]).toMatchObject({
      text: 'rgb',
      fg: { kind: 'rgb', value: 'rgb(12, 34, 56)' },
      bg: { kind: 'rgb', value: 'rgb(200, 210, 220)' },
    });

    expect(segments[6]).toMatchObject({
      text: 'inv',
      inverse: true,
      fg: { kind: 'palette', key: 'green' },
    });
    expect(resolveAnsiSegmentStyle(segments[6]!, palette)).toEqual({
      color: palette.background,
      backgroundColor: palette.green,
    });
  });

  it('strips non-SGR CSI, OSC hyperlinks, and stray control chars cleanly', () => {
    const noisy =
      '\u001b[2K\u001b[1G\u001b]8;;https://example.com\u0007link\u001b]8;;\u0007\r\x00ok\t!';
    expect(stripAnsi(noisy)).toBe('linkok\t!');
    expect(parseAnsi(noisy)).toEqual([{ text: 'linkok\t!' }]);
  });
});
