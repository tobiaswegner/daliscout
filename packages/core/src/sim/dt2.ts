import type { ExtContext, GearExtension } from './ext.js';

/**
 * Discharge lamp (HID) gear (IEC 62386-203). No application extended commands of part 203 are
 * simulated besides QUERY EXTENDED VERSION NUMBER, so the gear behaves like plain 102 gear that
 * reports device type 2.
 */
export const dt2: GearExtension = {
  deviceType: 2,

  command(op: number, _ctx: ExtContext): number | undefined {
    return op === 0xff ? 1 : undefined; // QUERY EXTENDED VERSION NUMBER
  }
};
