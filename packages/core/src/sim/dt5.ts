import { levelToPercent } from '../level.js';
import type { Dt5State, GearState } from './types.js';
import type { ExtContext, GearExtension } from './ext.js';

/** All configuration commands 0xE0-0xE6 are send-twice. */
const TWICE_LAST = 0xe6;
/** QUERY CONVERTER FEATURES: 0-10 V selectable, pull-up selectable, mains relay, output level queryable, non-log curve. */
export const DT5_FEATURES = 0b0011_1011;

export function createDt5State(): Dt5State {
  return { range0to10: false, pullUp: false, dimmingCurve: 0 };
}

/** Control voltage at the output for the gear's current level (off = bottom of the range; the mains relay switches the load). */
export function dt5OutputVolts(s: GearState): number {
  const d = s.dt5;
  if (!d) return 0;
  const lo = d.range0to10 ? 0 : 1;
  if (s.actualLevel <= 0) return lo;
  // the control voltage follows the arc power: linear curve = level/254, else the log curve
  const p = d.dimmingCurve === 1 ? s.actualLevel / 254 : levelToPercent(s.actualLevel) / 100;
  return lo + (10 - lo) * Math.min(1, p);
}

/**
 * Converter from DALI to a 1-10 V / 0-10 V control voltage (IEC 62386-206): output range, pull-up,
 * physical minimum, dimming curve and the output voltage. The lamp failure fault is reported as an
 * output fault.
 */
export const dt5: GearExtension = {
  deviceType: 5,

  command(op: number, ctx: ExtContext): number | undefined {
    const s = ctx.s;
    const d = s.dt5;
    if (!d) return undefined;
    if (op >= 0xe0 && op <= TWICE_LAST && !ctx.twice()) return undefined;
    switch (op) {
      case 0xe0: d.range0to10 = false; break;                 // SET OUTPUT RANGE 1-10 V
      case 0xe1: d.range0to10 = true; break;                  // SET OUTPUT RANGE 0-10 V
      case 0xe2: d.pullUp = true; break;                      // SWITCH ON INTERNAL PULL-UP
      case 0xe3: d.pullUp = false; break;                     // SWITCH OFF INTERNAL PULL-UP
      case 0xe4: {                                            // STORE DTR AS PHYSICAL MINIMUM
        if (s.dtr0 < 1 || s.dtr0 > 254) return undefined;
        s.physicalMin = s.dtr0;
        s.minLevel = Math.max(s.minLevel, s.physicalMin);
        s.maxLevel = Math.max(s.maxLevel, s.minLevel);
        break;
      }
      case 0xe5: if (s.dtr0 > 1) return undefined; d.dimmingCurve = s.dtr0 as 0 | 1; break; // SELECT DIMMING CURVE
      case 0xe6: Object.assign(d, createDt5State()); break;   // RESET CONVERTER SETTINGS
      case 0xee: return d.dimmingCurve;                       // QUERY DIMMING CURVE
      case 0xef: return Math.min(254, Math.round(dt5OutputVolts(s) / 0.04)); // QUERY OUTPUT LEVEL (0.04 V)
      case 0xf0: return DT5_FEATURES;                         // QUERY CONVERTER FEATURES
      case 0xf1: return s.faults.lampFailure ? 1 : 0;         // QUERY FAILURE STATUS: output fault
      case 0xf2:                                              // QUERY CONVERTER STATUS
        return (d.range0to10 ? 1 : 0) | (d.pullUp ? 2 : 0) | (d.dimmingCurve === 1 ? 4 : 0);
      case 0xff: return 1;                                    // QUERY EXTENDED VERSION NUMBER
      default: return undefined;
    }
    s.resetState = false;
    ctx.changed();
    return undefined;
  }
};
