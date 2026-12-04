import { levelToPercent } from '../level.js';
import { renderColour } from './dt8.js';
import { dt1EmergencyLit } from './dt1.js';
import type { GearState } from './types.js';
import type { Rgb } from './color.js';

/** Perceived light output 0..1: lamp failure = 0, DT6 linear dimming curve = level/254, else the log curve. */
export function gearBrightness(s: GearState): number {
  // DT1 on battery (emergency, prolong, tests) lights at the emergency level, in rest not at all
  if (s.dt1 && s.dt1.mode !== 'normal') return dt1EmergencyLit(s) ? levelToPercent(s.dt1.emergencyLevel) / 100 : 0;
  if (s.faults.lampFailure) return 0;
  // DT7 switches its load fully on or off
  if (s.dt7) return s.dt7.output ? 1 : 0;
  if (s.actualLevel <= 0) return 0;
  if (s.dt6?.dimmingCurve === 1 || s.dt4?.dimmingCurve === 1 || s.dt5?.dimmingCurve === 1) return s.actualLevel / 254;
  return levelToPercent(s.actualLevel) / 100;
}

/**
 * Colour of the emitted light at full brightness: DT8 colour state, neutral white for LED, cool white
 * for fluorescent and discharge lamps, warmer for halogen and incandescent, else warm white.
 */
export function gearColour(s: GearState): Rgb {
  if (s.dt8) return renderColour(s.dt8);
  if (s.dt6) return [255, 244, 229];
  const t = s.deviceTypes;
  if (t.includes(0)) return [236, 244, 255];
  if (t.includes(2)) return [245, 248, 255];
  if (t.includes(3)) return [255, 224, 170];
  if (t.includes(4)) return [255, 197, 120];
  return [255, 214, 140];
}

/** Short label of a DT8 gear's capabilities, e.g. "RGB+CT". */
export function colourLabel(s: GearState): string | null {
  const c = s.dt8?.cfg;
  if (!c) return null;
  if (c.tc && c.xy) return 'RGB+CT';
  if (c.tc) return 'CT';
  if (c.primaries >= 4 || c.rgbwaf >= 4) return 'RGBW';
  if (c.primaries === 3) return c.xy && !c.rgbwaf ? 'xy' : 'RGB';
  return 'colour';
}
