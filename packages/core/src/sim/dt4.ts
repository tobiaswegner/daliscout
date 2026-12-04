import { levelToPercent } from '../level.js';
import { YES, type Dt4State, type GearState } from './types.js';
import type { ExtContext, GearExtension } from './ext.js';
import { advanceReference, createReferenceState, startReference } from './reference.js';

/** REFERENCE SYSTEM POWER, SELECT DIMMING CURVE */
const TWICE = new Set([0xe0, 0xe1]);

/** The simulated load: one 100 W incandescent lamp on 230 V / 50 Hz, dimmer rated 0.45 A. */
export const DT4_LAMP_W = 100;
export const DT4_SUPPLY_V = 230;
const SUPPLY_HZ = 50;
const RATING_A = 0.45;

/** QUERY FEATURES byte 1: open circuit detection (the lamp failure fault). */
const FEATURES_1 = 0b0000_0010;
/** Byte 2 (into DTR0): temperature, supply voltage, frequency, load voltage, load current, real power, load rating. */
const FEATURES_2 = 0b0111_1111;
/** Byte 3 (into DTR1): bits 0-1 dimming method 2 = trailing edge only; bit 3 non-logarithmic dimming curve selectable. */
const FEATURES_3 = 0b0000_1010;
/** QUERY DIMMER STATUS bit 1: trailing edge mode running. */
const STATUS_TRAILING = 0b0000_0010;

const yesIf = (b: boolean) => (b ? YES : undefined);
const byte = (v: number) => Math.max(0, Math.min(254, Math.round(v)));

export function createDt4State(): Dt4State {
  return { dimmingCurve: 0, ...createReferenceState() };
}

/** Electrical values of the simulated load at the gear's current level. */
export function dt4Load(s: GearState): { loadV: number; currentA: number; powerW: number; temperatureC: number } {
  const curve = s.dt4?.dimmingCurve ?? 0;
  const p = s.actualLevel <= 0 ? 0 : curve === 1 ? s.actualLevel / 254 : levelToPercent(s.actualLevel) / 100;
  const loadV = DT4_SUPPLY_V * Math.sqrt(p);            // phase cut: power ∝ V² for a resistive lamp
  const powerW = s.faults.lampFailure ? 0 : DT4_LAMP_W * p;
  const currentA = loadV > 0 ? powerW / loadV : 0;
  return { loadV, currentA, powerW, temperatureC: 30 + 10 * (powerW / DT4_LAMP_W) };
}

/**
 * Incandescent lamp dimmer (IEC 62386-205): dimming curve, reference measurement, dimmer status and
 * the measured values of a simulated 100 W lamp. The lamp failure fault is reported as an open circuit.
 */
export const dt4: GearExtension = {
  deviceType: 4,

  command(op: number, ctx: ExtContext): number | undefined {
    const s = ctx.s;
    const d = s.dt4;
    if (!d) return undefined;
    if (TWICE.has(op) && !ctx.twice()) return undefined;
    const load = dt4Load(s);
    switch (op) {
      case 0xe0: startReference(d, ctx.t.simUs); break;                  // REFERENCE SYSTEM POWER
      case 0xe1: if (s.dtr0 > 1) return undefined; d.dimmingCurve = s.dtr0 as 0 | 1; break; // SELECT DIMMING CURVE
      case 0xee: return d.dimmingCurve;                                    // QUERY DIMMING CURVE
      case 0xef:                                                           // QUERY DIMMER STATUS
        return STATUS_TRAILING | (d.referenceUntilUs ? 0b100 : 0) | (d.dimmingCurve === 1 ? 0b1_0000 : 0);
      case 0xf0: s.dtr0 = FEATURES_2; s.dtr1 = FEATURES_3; ctx.changed(); return FEATURES_1; // QUERY FEATURES
      case 0xf1: s.dtr1 = 0; ctx.changed(); return s.faults.lampFailure ? 0b10 : 0;          // QUERY FAILURE STATUS
      case 0xf2: return byte(load.temperatureC + 40);                      // QUERY DIMMER TEMPERATURE (-40 °C offset)
      case 0xf3: return byte(DT4_SUPPLY_V / 2);                            // QUERY RMS SUPPLY VOLTAGE (2 V)
      case 0xf4: return byte(SUPPLY_HZ * 2);                               // QUERY SUPPLY FREQUENCY (0.5 Hz)
      case 0xf5: return byte(load.loadV / 2);                              // QUERY RMS LOAD VOLTAGE (2 V)
      case 0xf6: return byte((load.currentA / RATING_A) * 200);            // QUERY RMS LOAD CURRENT (0.5 % of rating)
      case 0xf7: {                                                         // QUERY REAL LOAD POWER (0.25 W, low byte to DTR0)
        const q = Math.min(65534, Math.round(load.powerW * 4));
        s.dtr0 = q & 0xff; ctx.changed();
        return q >> 8;
      }
      case 0xf8: return byte(RATING_A / 0.15);                             // QUERY LOAD RATING (0.15 A)
      case 0xf9: return yesIf(d.referenceUntilUs !== 0);                   // QUERY REFERENCE RUNNING
      case 0xff: return 1;                                                 // QUERY EXTENDED VERSION NUMBER
      // 0xFA reference measurement failed: never (= NO)
      default: return undefined;
    }
    s.resetState = false;
    ctx.changed();
    return undefined;
  },

  advance(simUs, s) { return advanceReference(s.dt4, simUs); }
};
