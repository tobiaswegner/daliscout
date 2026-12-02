import { levelToPercent } from '../level.js';
import { renderColour } from './dt8.js';
import { dt1EmergencyLit } from './dt1.js';
import type { GearState } from './types.js';
import type { Rgb } from './color.js';

/** Perceived light output 0..1: lamp failure = 0, DT6 linear dimming curve = level/254, else the log curve. */
export function gearBrightness(s: GearState): number {
  // DT1 on battery (emergency, prolong, tests) lights at the emergency level, in rest not at all
  if (s.dt1 && s.dt1.mode !== 'normal') return dt1EmergencyLit(s) ? levelToPercent(s.dt1.emergencyLevel) / 100 : 0;
  if (s.faults.lampFailure || s.actualLevel <= 0) return 0;
  if (s.dt6?.dimmingCurve === 1) return s.actualLevel / 254;
  return levelToPercent(s.actualLevel) / 100;
}

/** Colour of the emitted light at full brightness: DT8 colour state, neutral white for LED, cool white for fluorescent, else warm white. */
export function gearColour(s: GearState): Rgb {
  if (s.dt8) return renderColour(s.dt8);
  if (s.dt6) return [255, 244, 229];
  return s.deviceTypes.includes(0) ? [236, 244, 255] : [255, 214, 140];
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
