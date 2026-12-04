import { YES, type Dt6State, type GearState } from './types.js';
import type { ExtContext, GearExtension } from './ext.js';
import { advanceReference, startReference } from './reference.js';

/** REFERENCE SYSTEM POWER, ENABLE/DISABLE CURRENT PROTECTOR, SELECT DIMMING CURVE, STORE DTR AS / SET FAST FADE TIME */
const TWICE = new Set([0xe0, 0xe1, 0xe2, 0xe3, 0xe4]);
/** Commands of ed.1 that ed.2 dropped (current protector, short and open circuit): ed.2 gear ignores them. */
const ED1_ONLY = new Set([0xe1, 0xe2, 0xf2, 0xf3, 0xf6, 0xfb]);

/** QUERY GEAR TYPE (ed.1): LED power supply integrated, AC supply possible. Ed.2 gear reports none of the bits. */
const GEAR_TYPE = 0b0000_0101;
/** QUERY POSSIBLE OPERATING MODES / QUERY OPERATING MODE bit 0: PWM. */
const MODE_PWM = 0b0000_0001;
/** QUERY OPERATING MODE bit 4: non-logarithmic dimming curve active. */
const MODE_LINEAR = 0b0001_0000;
/** QUERY FEATURES (ed.1): open circuit detection (shown as the lamp failure fault), current protector. Ed.2 has neither. */
const FEATURES = 0b0001_0010;
/** QUERY FAILURE STATUS bit 1: open circuit. */
const FAIL_OPEN = 0b0000_0010;

const yesIf = (b: boolean) => (b ? YES : undefined);

/** Shortest fast fade time in 25 ms steps: 25 ms (ed.1), 100 ms (ed.2). */
const minFastFade = (edition: 1 | 2) => (edition === 1 ? 1 : 4);

export function createDt6State(edition: 1 | 2 = 2): Dt6State {
  return {
    edition, dimmingCurve: 0, currentProtector: true, fastFadeTime: 0, minFastFadeTime: minFastFade(edition),
    referenceUntilUs: 0, referencePowerDone: false
  };
}

/**
 * LED gear (IEC 62386-207): dimming curve, fast fade time, reference measurement and failure queries.
 * Ed.1 gear also has the current protector and reports the simulator's "lamp failure" fault as an
 * open circuit; ed.2 dropped those, so ed.2 gear reports a lamp failure only through part 102. The
 * other failure conditions never occur.
 */
export const dt6: GearExtension = {
  deviceType: 6,

  command(op: number, ctx: ExtContext): number | undefined {
    const d = ctx.s.dt6;
    if (!d) return undefined;
    const ed1 = d.edition === 1;
    if (!ed1 && ED1_ONLY.has(op)) return undefined;
    if (TWICE.has(op) && !ctx.twice()) return undefined;
    const dtr0 = ctx.s.dtr0;
    const open = ed1 && ctx.s.faults.lampFailure;
    switch (op) {
      case 0xe0: startReference(d, ctx.t.simUs); break;         // REFERENCE SYSTEM POWER
      case 0xe1: d.currentProtector = true; break;               // ENABLE CURRENT PROTECTOR
      case 0xe2: d.currentProtector = false; break;              // DISABLE CURRENT PROTECTOR
      case 0xe3: if (dtr0 <= 1) d.dimmingCurve = dtr0 as 0 | 1; break; // SELECT DIMMING CURVE
      case 0xe4: d.fastFadeTime = dtr0 === 0 ? 0 : Math.max(d.minFastFadeTime, Math.min(27, dtr0)); break; // STORE DTR AS / SET FAST FADE TIME
      case 0xed: return ed1 ? GEAR_TYPE : 0;                     // QUERY (CONTROL) GEAR TYPE
      case 0xee: return d.dimmingCurve;                          // QUERY DIMMING CURVE
      case 0xef: return MODE_PWM;                                // QUERY POSSIBLE OPERATING MODES
      case 0xf0: return ed1 ? FEATURES : 0;                      // QUERY FEATURES
      case 0xf1: return open ? FAIL_OPEN : 0;                    // QUERY FAILURE STATUS
      case 0xf3: return yesIf(open);                             // QUERY OPEN CIRCUIT
      case 0xf9: return yesIf(d.referenceUntilUs !== 0);         // QUERY REFERENCE RUNNING
      case 0xfb: return yesIf(d.currentProtector);               // QUERY CURRENT PROTECTOR ENABLED
      case 0xfc: return MODE_PWM | (d.dimmingCurve === 1 ? MODE_LINEAR : 0); // QUERY OPERATING MODE
      case 0xfd: return d.fastFadeTime;                          // QUERY FAST FADE TIME
      case 0xfe: return d.minFastFadeTime;                       // QUERY MIN FAST FADE TIME
      case 0xff: return d.edition;                               // QUERY EXTENDED VERSION NUMBER
      // 0xF2 short circuit, 0xF4/0xF5 load decrease/increase, 0xF6 current protector active,
      // 0xF7/0xF8 thermal, 0xFA reference failed: never true, so no answer (= NO)
      default: return undefined;
    }
    if (op < 0xe5) { ctx.s.resetState = false; ctx.changed(); }
    return undefined;
  },

  advance(simUs: number, s: GearState): boolean {
    return advanceReference(s.dt6, simUs);
  },

  reset(s: GearState): void {
    if (!s.dt6) return;
    s.dt6 = { ...createDt6State(s.dt6.edition), referencePowerDone: s.dt6.referencePowerDone };
  }
};
