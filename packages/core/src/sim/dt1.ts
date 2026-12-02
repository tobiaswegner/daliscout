import { NO_VALUE, type Dt1Mode, type Dt1State, type GearState } from './types.js';
import type { ExtContext, GearExtension } from './ext.js';

const S = 1_000_000;
const MIN = 60 * S;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const QUARTER_HOUR = 15 * MIN;

/** Rated duration: a full battery lights the lamp this long (QUERY RATED DURATION answers 30 = 60 min). */
export const DT1_RATED_US = HOUR;
/** Time to charge an empty battery (real gear: ~24 h; shortened so it can be watched). */
export const DT1_CHARGE_US = 2 * HOUR;
/** Length of a function test. */
export const DT1_FUNCTION_TEST_US = 10 * S;
const INHIBIT_US = 15 * MIN;
const IDENTIFY_US = 10 * S;
const FULL = 254;

/** QUERY FEATURES: maintained, auto test capability, adjustable emergency level, re-light in rest mode. */
export const DT1_FEATURES = 0b1001_1010;

/** Failure status bits kept in Dt1State.failed (the others are live: battery failure, lamp failure). */
const F_DURATION_SHORT = 1 << 1;
const F_FUNCTION_DELAY = 1 << 4;
const F_DURATION_DELAY = 1 << 5;
const F_FUNCTION_FAILED = 1 << 6;
const F_DURATION_FAILED = 1 << 7;

/** Control commands 0xE0-0xF0 and PERFORM DTR SELECTED FUNCTION are send-twice. */
const isTwice = (op: number) => (op >= 0xe0 && op <= 0xf0) || op === 0xfe;

export function createDt1State(physicalMin = 1): Dt1State {
  return {
    mainsFailure: false, batteryFailure: false, lastMains: false,
    mode: 'normal', rest: false, inhibitUntilUs: 0, prolongUntilUs: 0,
    test: null, testStartUs: 0,
    functionPending: false, durationPending: false, functionPendingSinceUs: 0, durationPendingSinceUs: 0,
    functionDone: false, durationDone: false, failed: 0,
    battery: FULL, durationResult: 0, lampEmergencyS: 0, lampTotalS: 0,
    ...dt1Defaults(physicalMin),
    nextFunctionUs: 0, nextDurationUs: 0, lastUs: 0
  };
}

/** Configuration restored by PERFORM DTR SELECTED FUNCTION with DTR0 = 0. */
function dt1Defaults(physicalMin: number) {
  return {
    emergencyLevel: 254, emergencyMinLevel: physicalMin, emergencyMaxLevel: 254,
    testDelay: 0, functionTestInterval: 7, durationTestInterval: 52, testExecutionTimeout: 7, prolongTime: 0
  };
}

// ---- derived values (also used by the UI) ---------------------------------------------------

/** True while the emergency lamp is lit from the battery (emergency, prolong or a test). */
export function dt1EmergencyLit(s: GearState): boolean {
  const d = s.dt1;
  if (!d || d.mode === 'normal' || d.mode === 'rest') return false;
  return d.battery > 0 && !d.batteryFailure && !s.faults.lampFailure;
}

/** QUERY EMERGENCY MODE. */
export function dt1ModeByte(d: Dt1State): number {
  const bit: Record<Dt1Mode, number> = { rest: 0, normal: 1, emergency: 2, extended: 3, function: 4, duration: 5 };
  return 1 << bit[d.mode];
}

/** QUERY EMERGENCY STATUS. */
export function dt1StatusByte(s: GearState): number {
  const d = s.dt1!;
  return (d.inhibitUntilUs ? 1 : 0) | (d.functionDone ? 2 : 0) | (d.durationDone ? 4 : 0) |
    (d.battery >= FULL ? 8 : 0) | (d.functionPending ? 16 : 0) | (d.durationPending ? 32 : 0) |
    (s.identifyUntilUs ? 64 : 0);
}

/** QUERY FAILURE STATUS. */
export function dt1FailureByte(s: GearState): number {
  const d = s.dt1!;
  return d.failed | (d.batteryFailure ? 4 : 0) | (s.faults.lampFailure ? 8 : 0);
}

/** QUERY BATTERY CHARGE. */
export const dt1BatteryByte = (d: Dt1State) => Math.max(0, Math.min(FULL, Math.floor(d.battery)));

/** Time until the next automatic test, in quarter hours (0 = none scheduled). */
export function dt1QuarterHoursUntil(nextUs: number, nowUs: number): number {
  return nextUs ? Math.min(0xffff, Math.max(0, Math.ceil((nextUs - nowUs) / QUARTER_HOUR))) : 0;
}

// ---- state machine --------------------------------------------------------------------------

function resolveMode(d: Dt1State): Dt1Mode {
  if (d.test) return d.test;
  if (d.mainsFailure) return d.rest ? 'rest' : 'emergency';
  if (d.prolongUntilUs) return d.rest ? 'rest' : 'extended';
  return 'normal';
}

function startTest(d: Dt1State, kind: 'function' | 'duration', now: number): void {
  d.test = kind; d.testStartUs = now;
  if (kind === 'function') { d.functionPending = false; d.failed &= ~F_FUNCTION_DELAY; }
  else { d.durationPending = false; d.failed &= ~F_DURATION_DELAY; }
}

function finishTest(s: GearState, now: number, abortedByBattery = false): void {
  const d = s.dt1!;
  if (d.test === 'function') {
    const ok = !d.batteryFailure && !s.faults.lampFailure && d.battery > 0;
    d.failed = ok ? d.failed & ~F_FUNCTION_FAILED : d.failed | F_FUNCTION_FAILED;
    d.functionDone = true;
  } else if (d.test === 'duration') {
    const elapsed = now - d.testStartUs;
    const ok = !abortedByBattery && !s.faults.lampFailure && elapsed >= DT1_RATED_US;
    d.durationResult = Math.min(255, Math.floor(elapsed / (2 * MIN)));
    d.failed = ok ? d.failed & ~(F_DURATION_FAILED | F_DURATION_SHORT) : d.failed | F_DURATION_FAILED | F_DURATION_SHORT;
    d.durationDone = true;
  }
  d.test = null; d.testStartUs = 0;
}

function schedule(d: Dt1State, now: number): void {
  if (d.functionTestInterval === 0) d.nextFunctionUs = 0;
  else if (!d.nextFunctionUs) d.nextFunctionUs = now + d.functionTestInterval * DAY;
  if (d.durationTestInterval === 0) d.nextDurationUs = 0;
  else if (!d.nextDurationUs) d.nextDurationUs = now + d.durationTestInterval * 7 * DAY;
}

/** Run the emergency gear from `d.lastUs` to `now`. */
function step(s: GearState, now: number): void {
  const d = s.dt1!;
  const dt = Math.max(0, now - d.lastUs);
  d.lastUs = now;

  // mains and prolong
  if (d.mainsFailure && !d.lastMains) {           // mains lost
    if (d.inhibitUntilUs) d.rest = true;           // inhibited: go to rest instead of lighting
    d.prolongUntilUs = 0;
    if (d.test) {                                  // an interrupted test stays pending
      if (d.test === 'function') { d.functionPending = true; d.functionPendingSinceUs = now; }
      else { d.durationPending = true; d.durationPendingSinceUs = now; }
      d.test = null; d.testStartUs = 0;
    }
  } else if (!d.mainsFailure && d.lastMains) {    // mains returned: prolong, then normal
    d.prolongUntilUs = d.prolongTime ? now + d.prolongTime * 30 * S : 0;
    if (!d.prolongUntilUs) d.rest = false;
  }
  if (d.prolongUntilUs && now >= d.prolongUntilUs) { d.prolongUntilUs = 0; d.rest = false; }
  if (d.inhibitUntilUs && now >= d.inhibitUntilUs) d.inhibitUntilUs = 0;
  d.lastMains = d.mainsFailure;

  // battery and lamp times
  if (d.batteryFailure) d.battery = 0;
  d.mode = resolveMode(d);
  const lit = dt1EmergencyLit(s);
  if (lit) {
    d.battery = Math.max(0, d.battery - (FULL * dt) / DT1_RATED_US);
    d.lampEmergencyS += dt / S;
  } else if (!d.mainsFailure && !d.batteryFailure && d.mode !== 'extended') {
    d.battery = Math.min(FULL, d.battery + (FULL * dt) / DT1_CHARGE_US);
  }
  if (lit || (d.mode === 'normal' && s.actualLevel > 0 && !s.faults.lampFailure)) d.lampTotalS += dt / S;

  // running tests
  if (d.test === 'function' && now - d.testStartUs >= DT1_FUNCTION_TEST_US) finishTest(s, now);
  else if (d.test === 'duration') {
    if (now - d.testStartUs >= DT1_RATED_US) finishTest(s, now);
    else if (d.battery <= 0 || d.batteryFailure || s.faults.lampFailure) finishTest(s, now, true);
  }

  // automatic tests
  schedule(d, now);
  if (d.nextFunctionUs && now >= d.nextFunctionUs) {
    if (!d.functionPending) { d.functionPending = true; d.functionPendingSinceUs = now; }
    d.nextFunctionUs = now + d.functionTestInterval * DAY;
  }
  if (d.nextDurationUs && now >= d.nextDurationUs) {
    if (!d.durationPending) { d.durationPending = true; d.durationPendingSinceUs = now; }
    d.nextDurationUs = now + d.durationTestInterval * 7 * DAY;
  }

  // pending tests start in normal mode; the duration test needs a full battery
  if (!d.test && !d.mainsFailure && !d.prolongUntilUs) {
    if (d.functionPending) startTest(d, 'function', now);
    else if (d.durationPending && d.battery >= FULL) startTest(d, 'duration', now);
  }
  const timeout = d.testExecutionTimeout ? d.testExecutionTimeout * DAY : 15 * MIN;
  if (d.functionPending && now - d.functionPendingSinceUs >= timeout) d.failed |= F_FUNCTION_DELAY;
  if (d.durationPending && now - d.durationPendingSinceUs >= timeout) d.failed |= F_DURATION_DELAY;

  d.mode = resolveMode(d);
}

/** What the UI shows; advance() reports a change only when this changes. */
function signature(s: GearState): string {
  const d = s.dt1!;
  return [d.mode, dt1StatusByte(s), dt1FailureByte(s), dt1BatteryByte(d), d.durationResult,
    Math.floor(d.lampEmergencyS / 60), Math.floor(d.lampTotalS / 60)].join();
}

/** Emergency lighting control gear (IEC 62386-202, self-contained, maintained). */
export const dt1: GearExtension = {
  deviceType: 1,

  command(op: number, ctx: ExtContext): number | undefined {
    const s = ctx.s;
    const d = s.dt1;
    if (!d) return undefined;
    if (isTwice(op) && !ctx.twice()) return undefined;
    const now = ctx.t.simUs;
    step(s, now);
    const dtr0 = s.dtr0;
    // the test delay time moves the next automatic function test (unverified: whether it also moves the duration test)
    const delayChanged = () => {
      if (d.testDelay && d.functionTestInterval) d.nextFunctionUs = now + d.testDelay * QUARTER_HOUR;
    };
    let answer: number | undefined;
    switch (op) {
      case 0xe0: if (d.mode === 'emergency' || d.mode === 'extended') d.rest = true; break;           // REST
      case 0xe1: if (d.mode === 'normal') d.inhibitUntilUs = now + INHIBIT_US; break;                 // INHIBIT
      case 0xe2: d.inhibitUntilUs = 0; d.rest = false; break;                                          // RE-LIGHT/RESET INHIBIT
      case 0xe3: if (d.test !== 'function') { d.functionPending = true; d.functionPendingSinceUs = now; } break; // START FUNCTION TEST
      case 0xe4: if (d.test !== 'duration') { d.durationPending = true; d.durationPendingSinceUs = now; } break; // START DURATION TEST
      case 0xe5: // STOP TEST
        d.test = null; d.testStartUs = 0; d.functionPending = false; d.durationPending = false;
        d.failed &= ~(F_FUNCTION_DELAY | F_DURATION_DELAY);
        break;
      case 0xe6: d.functionDone = false; break;                                                        // RESET FUNCTION TEST DONE FLAG
      case 0xe7: d.durationDone = false; break;                                                        // RESET DURATION TEST DONE FLAG
      case 0xe8: d.lampEmergencyS = 0; d.lampTotalS = 0; break;                                        // RESET LAMP TIME
      case 0xe9: // STORE DTR AS EMERGENCY LEVEL
        if (dtr0 !== NO_VALUE) d.emergencyLevel = Math.max(d.emergencyMinLevel, Math.min(d.emergencyMaxLevel, dtr0));
        break;
      case 0xea: d.testDelay = (dtr0 << 8) | (d.testDelay & 0xff); delayChanged(); break;              // TEST DELAY TIME HIGH BYTE
      case 0xeb: d.testDelay = (d.testDelay & 0xff00) | dtr0; delayChanged(); break;                   // TEST DELAY TIME LOW BYTE
      case 0xec: d.functionTestInterval = dtr0; d.nextFunctionUs = 0; schedule(d, now); break;          // FUNCTION TEST INTERVAL (days)
      case 0xed: d.durationTestInterval = Math.min(97, dtr0); d.nextDurationUs = 0; schedule(d, now); break; // DURATION TEST INTERVAL (weeks)
      case 0xee: d.testExecutionTimeout = dtr0; break;                                                 // TEST EXECUTION TIMEOUT (days)
      case 0xef: d.prolongTime = dtr0; break;                                                          // PROLONG TIME (30 s)
      case 0xf0: s.identifyUntilUs = now + IDENTIFY_US; break;                                         // START IDENTIFICATION
      case 0xf1: answer = dt1BatteryByte(d); break;                                                    // QUERY BATTERY CHARGE
      case 0xf2: { // QUERY TEST TIMING
        const fq = dt1QuarterHoursUntil(d.nextFunctionUs, now);
        const dq = dt1QuarterHoursUntil(d.nextDurationUs, now);
        switch (dtr0) {
          case 0: answer = fq >> 8; s.dtr1 = fq & 0xff; break;
          case 1: answer = fq & 0xff; break;
          case 2: answer = dq >> 8; s.dtr1 = dq & 0xff; break;
          case 3: answer = dq & 0xff; break;
          case 4: answer = d.functionTestInterval; break;
          case 5: answer = d.durationTestInterval; break;
          case 6: answer = d.testExecutionTimeout; break;
          case 7: answer = d.prolongTime; break;
        }
        break;
      }
      case 0xf3: answer = d.durationResult; break;                                                     // QUERY DURATION TEST RESULT (2 min)
      case 0xf4: answer = Math.min(255, Math.floor(d.lampEmergencyS / 3600)); break;                   // QUERY LAMP EMERGENCY TIME (h)
      case 0xf5: answer = Math.min(255, Math.floor(d.lampTotalS / (4 * 3600))); break;                 // QUERY LAMP TOTAL OPERATION TIME (4 h)
      case 0xf6: answer = d.emergencyLevel; break;
      case 0xf7: answer = d.emergencyMinLevel; break;
      case 0xf8: answer = d.emergencyMaxLevel; break;
      case 0xf9: answer = Math.round(DT1_RATED_US / (2 * MIN)); break;                                 // QUERY RATED DURATION (2 min)
      case 0xfa: answer = dt1ModeByte(d); break;
      case 0xfb: answer = DT1_FEATURES; break;
      case 0xfc: answer = dt1FailureByte(s); break;
      case 0xfd: answer = dt1StatusByte(s); break;
      case 0xfe: if (dtr0 === 0) Object.assign(d, dt1Defaults(s.physicalMin)); break;                 // PERFORM DTR SELECTED FUNCTION
      case 0xff: answer = 1; break;                                                                    // QUERY EXTENDED VERSION NUMBER
      default: return undefined;
    }
    step(s, now);
    if (answer === undefined) ctx.changed();
    return answer;
  },

  advance(simUs: number, s: GearState): boolean {
    if (!s.dt1) return false;
    const before = signature(s);
    step(s, simUs);
    return signature(s) !== before;
  }
};
