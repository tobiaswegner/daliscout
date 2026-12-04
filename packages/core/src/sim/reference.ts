import type { ReferenceState } from './types.js';

/** How long a simulated REFERENCE SYSTEM POWER measurement runs (real gear: up to 15 min). */
export const REFERENCE_RUN_US = 15 * 1_000_000;

export function createReferenceState(): ReferenceState {
  return { referenceUntilUs: 0, referencePowerDone: false };
}

/** REFERENCE SYSTEM POWER: (re)start the measurement. */
export function startReference(d: ReferenceState, simUs: number): void {
  d.referenceUntilUs = simUs + REFERENCE_RUN_US;
  d.referencePowerDone = false;
}

/** Finish a running measurement once its time is up; true when it just finished. */
export function advanceReference(d: ReferenceState | undefined, simUs: number): boolean {
  if (!d?.referenceUntilUs || simUs < d.referenceUntilUs) return false;
  d.referenceUntilUs = 0;
  d.referencePowerDone = true;
  return true;
}
