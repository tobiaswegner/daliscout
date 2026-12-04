import { YES, type Dt3State } from './types.js';
import type { ExtContext, GearExtension } from './ext.js';
import { advanceReference, createReferenceState, startReference } from './reference.js';

/** REFERENCE SYSTEM POWER, ENABLE/DISABLE CURRENT PROTECTOR */
const TWICE = new Set([0xe0, 0xe1, 0xe2]);
/** QUERY FEATURES: open circuit detection (the lamp failure fault), current protector. */
export const DT3_FEATURES = 0b0001_0010;
/** QUERY FAILURE STATUS bit 1: open circuit. */
const FAIL_OPEN = 0b0000_0010;

const yesIf = (b: boolean) => (b ? YES : undefined);

export function createDt3State(): Dt3State {
  return { currentProtector: true, ...createReferenceState() };
}

/**
 * Low-voltage halogen gear (IEC 62386-204): current protector, reference measurement and failure
 * queries. The lamp failure fault is reported as an open circuit; nothing else ever fails.
 */
export const dt3: GearExtension = {
  deviceType: 3,

  command(op: number, ctx: ExtContext): number | undefined {
    const d = ctx.s.dt3;
    if (!d) return undefined;
    if (TWICE.has(op) && !ctx.twice()) return undefined;
    const open = ctx.s.faults.lampFailure;
    switch (op) {
      case 0xe0: startReference(d, ctx.t.simUs); break;   // REFERENCE SYSTEM POWER
      case 0xe1: d.currentProtector = true; break;          // ENABLE CURRENT PROTECTOR
      case 0xe2: d.currentProtector = false; break;         // DISABLE CURRENT PROTECTOR
      case 0xf0: return DT3_FEATURES;                       // QUERY FEATURES
      case 0xf1: return open ? FAIL_OPEN : 0;               // QUERY FAILURE STATUS
      case 0xf3: return yesIf(open);                        // QUERY OPEN CIRCUIT
      case 0xf9: return yesIf(d.referenceUntilUs !== 0);    // QUERY REFERENCE RUNNING
      case 0xfb: return yesIf(d.currentProtector);          // QUERY CURRENT PROTECTOR ENABLED
      case 0xff: return 1;                                  // QUERY EXTENDED VERSION NUMBER
      // short circuit, load decrease/increase, current protector active, thermal, reference failed: never (= NO)
      default: return undefined;
    }
    ctx.s.resetState = false;
    ctx.changed();
    return undefined;
  },

  advance(simUs, s) { return advanceReference(s.dt3, simUs); },

  reset(s) {
    if (s.dt3) s.dt3.currentProtector = true;
  }
};
