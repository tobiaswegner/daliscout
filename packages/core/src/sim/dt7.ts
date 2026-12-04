import { YES, type Dt7State, type Dt7Threshold, type GearState } from './types.js';
import type { ExtContext, GearExtension } from './ext.js';
import { advanceReference, createReferenceState, startReference } from './reference.js';

const MASK = 255;
/** Factory (and reset) thresholds: up switch-on 1, up switch-off MASK, down switch-on MASK, down switch-off 0. */
const FACTORY: Dt7State['thresholds'] = [1, MASK, MASK, 0];
/** QUERY FEATURES bit 3: thresholds can be changed. */
export const DT7_FEATURES = 0b0000_1000;
/** QUERY GEAR TYPE bit 1: the output is a relay with make contact. */
export const DT7_GEAR_TYPE = 0b0000_0010;

const yesIf = (b: boolean) => (b ? YES : undefined);

export function createDt7State(): Dt7State {
  // the gear powers up at level 254, which is above the up switch-on threshold
  return { thresholds: [...FACTORY], errorHoldOffTime: 0, output: true, lastThreshold: 0, lastLevel: 254, ...createReferenceState() };
}

/**
 * Switch the output when the virtual output value (the 102 level) has passed a threshold since the
 * last evaluation: rising past up switch-on/off, falling past down switch-on/off. True on a change.
 */
export function dt7Evaluate(s: GearState): boolean {
  const d = s.dt7;
  if (!d) return false;
  const level = s.actualLevel;
  const prev = d.lastLevel;
  if (level === prev) return false;
  d.lastLevel = level;
  const before = d.output;
  const rising = level > prev;
  const crossed = (rising ? [0, 1] : [2, 3])
    .map((i) => i as Dt7Threshold)
    .filter((i) => d.thresholds[i] !== MASK && (rising
      ? d.thresholds[i] > prev && d.thresholds[i] <= level
      : d.thresholds[i] < prev && d.thresholds[i] >= level))
    // in the order the virtual value passes them
    .sort((a, b) => rising ? d.thresholds[a] - d.thresholds[b] : d.thresholds[b] - d.thresholds[a]);
  for (const i of crossed) {
    d.output = i === 0 || i === 2;
    d.lastThreshold = i;
  }
  return crossed.length > 0 || d.output !== before;
}

/**
 * Switching gear, e.g. a relay (IEC 62386-208). The 102 level is a virtual output value; four
 * thresholds decide when the output switches on and off. QUERY ACTUAL LEVEL answers 254 while the
 * output is on and 0 while it is off.
 */
export const dt7: GearExtension = {
  deviceType: 7,

  command(op: number, ctx: ExtContext): number | undefined {
    const s = ctx.s;
    const d = s.dt7;
    if (!d) return undefined;
    if (op >= 0xe0 && op <= 0xef && !ctx.twice()) return undefined;
    dt7Evaluate(s);
    switch (op) {
      case 0xe0: startReference(d, ctx.t.simUs); break;     // REFERENCE SYSTEM POWER
      case 0xe1: case 0xe2: case 0xe3: case 0xe4: {           // STORE DTR AS UP/DOWN SWITCH-ON/OFF THRESHOLD
        const i = op - 0xe1;
        d.thresholds[i] = i < 2 && s.dtr0 === 0 ? 1 : s.dtr0; // the up thresholds cannot be 0
        break;
      }
      case 0xe5: d.errorHoldOffTime = s.dtr0; break;          // STORE DTR AS ERROR HOLD-OFF TIME
      case 0xf0: return DT7_FEATURES;                         // QUERY FEATURES
      case 0xf1: return d.lastThreshold << 2;                 // QUERY SWITCH STATUS
      case 0xf2: case 0xf3: case 0xf4: case 0xf5: return d.thresholds[op - 0xf2]; // QUERY ... THRESHOLD
      case 0xf6: return d.errorHoldOffTime;                   // QUERY ERROR HOLD-OFF TIME
      case 0xf7: return DT7_GEAR_TYPE;                        // QUERY GEAR TYPE
      case 0xf9: return yesIf(d.referenceUntilUs !== 0);      // QUERY REFERENCE RUNNING
      case 0xff: return 1;                                    // QUERY EXTENDED VERSION NUMBER
      // 0xFA reference measurement failed: never (= NO); 0xE6-0xEF reserved
      default: return undefined;
    }
    s.resetState = false;
    ctx.changed();
    return undefined;
  },

  advance(simUs, s) {
    const a = advanceReference(s.dt7, simUs);
    return dt7Evaluate(s) || a;
  },

  actualLevel(s) {
    dt7Evaluate(s);
    return s.dt7 ? (s.dt7.output ? 254 : 0) : undefined;
  },

  reset(s) {
    if (s.dt7) s.dt7.thresholds = [...FACTORY];
  }
};
