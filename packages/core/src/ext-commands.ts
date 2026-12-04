import table from '../data/commands-ext.json';
import type { AnswerKind } from './commands.js';
import { formatLevel } from './level.js';

export interface ExtCommandDef {
  code: number;
  name: string;
  sendTwice?: boolean;
  answer?: AnswerKind;
  /** Name of the parameter formatter, see describeExtParams. */
  fmt?: string;
  /** Bit names (bit 0 first) for answer kind 'bits'. */
  bits?: string[];
  /** Answer kind 'scaled' and fmt 'dtr0Scaled': value × scale + offset, in unit. */
  scale?: number;
  offset?: number;
  unit?: string;
  /** Meaning of the value 0 (fmt 'dtr0Scaled') or 255 (answer kind 'scaled'). */
  at0?: string;
  at255?: string;
  /** Shown after the answer, e.g. where further answer bytes went. */
  note?: string;
}

const byType = new Map<number, Map<number, ExtCommandDef>>();
for (const [k, defs] of Object.entries(table)) {
  if (k.startsWith('_')) continue;
  byType.set(Number(k), new Map((defs as ExtCommandDef[]).map((d) => [d.code, d])));
}

/** 0xFF is QUERY EXTENDED VERSION NUMBER for every device type (IEC 62386-2xx). */
const EXTENDED_VERSION: ExtCommandDef = { code: 0xff, name: 'QUERY EXTENDED VERSION NUMBER', answer: 'byte' };

export function lookupExtended(deviceType: number, op: number): ExtCommandDef | undefined {
  return byType.get(deviceType)?.get(op) ?? (op === 0xff ? EXTENDED_VERSION : undefined);
}

export function hasExtendedTable(deviceType: number): boolean {
  return byType.has(deviceType);
}

export interface DtrValues { dtr0?: number; dtr1?: number; dtr2?: number }

const hex16 = (v: number) => '0x' + v.toString(16).padStart(4, '0').toUpperCase();

const COLOUR_NAMES = ['X', 'Y', 'Tc', 'primary 0', 'primary 1', 'primary 2', 'primary 3', 'primary 4', 'primary 5',
  'R', 'G', 'B', 'W', 'A', 'F', 'RGBWAF control', 'colour type'];

function selectorName(sel: number): string {
  if (sel <= 15) return `actual ${COLOUR_NAMES[sel]}`;
  if (sel >= 64 && sel <= 81) return `primary ${Math.floor((sel - 64) / 3)} ${['x', 'y', 'Ty'][(sel - 64) % 3]}`;
  if (sel === 82) return 'number of primaries';
  if (sel >= 128 && sel <= 131) return ['Tc coolest', 'Tc physical coolest', 'Tc warmest', 'Tc physical warmest'][sel - 128]!;
  if (sel >= 192 && sel <= 208) return `temporary ${COLOUR_NAMES[sel - 192]}`;
  if (sel >= 224 && sel <= 240) return `report ${COLOUR_NAMES[sel - 224]}`;
  return `unknown selector ${sel}`;
}

/** DT1 QUERY TEST TIMING: what the answer means for each DTR0 selector. */
const TEST_TIMING = [
  'next function test, high byte (× 64 h)', 'next function test, low byte (× 15 min)',
  'next duration test, high byte (× 64 h)', 'next duration test, low byte (× 15 min)',
  'function test interval (days)', 'duration test interval (weeks)', 'test execution timeout (days)', 'prolong time (× 30 s)'
];

/** An answer byte that counts `scale` units, e.g. QUERY RATED DURATION in 2 min steps. */
export function formatScaled(b: number, def: Pick<ExtCommandDef, 'scale' | 'offset' | 'unit' | 'at255'>): string {
  if (b === 255 && def.at255) return `${def.at255} (255)`;
  const v = Math.round((b * (def.scale ?? 1) + (def.offset ?? 0)) * 1000) / 1000;
  return `${v} ${def.unit ?? ''}`.trim() + ` (${b})`;
}

const THRESHOLDS = ['up switch-on', 'up switch-off', 'down switch-on', 'down switch-off'];

/** DT7 QUERY SWITCH STATUS: bits 2-3 name the last threshold reached. */
export function formatSwitchStatus(b: number): string {
  const rest = b & ~0b1100;
  return `0x${b.toString(16).padStart(2, '0').toUpperCase()} (last threshold: ${THRESHOLDS[(b >> 2) & 3]}`
    + (rest ? `, other bits 0x${rest.toString(16).padStart(2, '0').toUpperCase()}` : '') + ')';
}

/** Human-readable parameters of an extended command, using the tracked DTR contents. */
export function describeExtParams(def: ExtCommandDef, r: DtrValues): string[] {
  const { dtr0: d0, dtr1: d1, dtr2: d2 } = r;
  const w = d0 !== undefined && d1 !== undefined ? (d1 << 8) | d0 : undefined;
  const unknown = ['DTR=?'];
  switch (def.fmt) {
    case 'x': case 'y':
      return w === undefined ? unknown : w === 0xffff ? ['MASK'] : [`${def.fmt}=${(w / 65536).toFixed(4)} (${hex16(w)})`];
    case 'tc':
      return w === undefined ? unknown : w === 0xffff ? ['MASK'] : [`${w} mirek = ${Math.round(1e6 / Math.max(w, 1))} K`];
    case 'primary':
      return w === undefined || d2 === undefined ? unknown
        : [`primary ${d2 === 255 ? 'ALL' : d2}`, w === 0xffff ? 'MASK' : `${((w / 65534) * 100).toFixed(1)} %`];
    case 'rgb':
      return d0 === undefined || d1 === undefined || d2 === undefined ? unknown : [`R=${d0}`, `G=${d1}`, `B=${d2}`];
    case 'waf':
      return d0 === undefined || d1 === undefined || d2 === undefined ? unknown : [`W=${d0}`, `A=${d1}`, `F=${d2}`];
    case 'control':
      return d0 === undefined ? unknown : [`control=${d0.toString(2).padStart(8, '0')}b`];
    case 'primaryTy': case 'primaryN':
      return d2 === undefined ? unknown : [`primary ${d2}`];
    case 'tcLimit':
      return w === undefined || d2 === undefined ? unknown
        : [d2 === 0 ? 'coolest' : d2 === 1 ? 'warmest' : `limit ${d2}`, `${w} mirek = ${Math.round(1e6 / Math.max(w, 1))} K`];
    case 'assign':
      return d0 === undefined || d2 === undefined ? unknown : [`channel ${d2}`, `colour ${d0}`];
    case 'colourSelector':
      return d0 === undefined ? unknown : [selectorName(d0)];
    case 'curve':
      return d0 === undefined ? unknown : [d0 === 0 ? 'standard (logarithmic)' : d0 === 1 ? 'linear' : `invalid ${d0}`];
    case 'level':
      return d0 === undefined ? unknown : [`level ${formatLevel(d0)}`];
    case 'threshold':
      return d0 === undefined ? unknown : [d0 === 255 ? 'MASK (disabled)' : `level ${d0}`];
    case 'dtr0Scaled':
      return d0 === undefined ? unknown : [d0 === 0 && def.at0 ? def.at0 : `${d0 * (def.scale ?? 1)} ${def.unit ?? ''}`.trim()];
    case 'testTiming':
      return d0 === undefined ? unknown : [TEST_TIMING[d0] ?? `invalid selector ${d0}`];
    case 'dtrFunction':
      return d0 === undefined ? unknown : [d0 === 0 ? 'restore factory default settings' : `function ${d0}`];
    case 'fast':
      return d0 === undefined ? unknown : [d0 === 0 ? 'off' : `${d0 * 25} ms`];
    default:
      return [];
  }
}

/** An answer byte as the names of its set bits, e.g. `0x12 (open circuit detection, current protector)`. */
export function formatBits(b: number, names: readonly string[]): string {
  const set: string[] = [];
  for (let i = 0; i < 8; i++) if (b & (1 << i)) set.push(names[i] ?? `bit ${i}`);
  return `0x${b.toString(16).padStart(2, '0').toUpperCase()} (${set.join(', ') || 'none'})`;
}

export function formatColourStatus(b: number): string {
  const bits: [number, string][] = [
    [1, 'xy out of range'], [2, 'Tc out of range'], [4, 'auto calibration running'], [8, 'auto calibration successful'],
    [16, 'xy active'], [32, 'Tc active'], [64, 'primary N active'], [128, 'RGBWAF active']
  ];
  const set = bits.filter(([m]) => b & m).map(([, n]) => n);
  return `0x${b.toString(16).padStart(2, '0').toUpperCase()} (${set.join(', ') || 'none'})`;
}

export function formatColourFeatures(b: number): string {
  const parts: string[] = [];
  if (b & 1) parts.push('xy');
  if (b & 2) parts.push('Tc');
  if ((b >> 2) & 7) parts.push(`${(b >> 2) & 7} primaries`);
  if ((b >> 5) & 7) parts.push(`${(b >> 5) & 7} RGBWAF channels`);
  return parts.join(', ') || 'none';
}
