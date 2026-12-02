import type { ExtContext, GearExtension } from './ext.js';

/**
 * Fluorescent lamp gear (IEC 62386-201). Part 201 defines no application extended commands besides
 * QUERY EXTENDED VERSION NUMBER, so the gear behaves like plain 102 gear that reports device type 0.
 */
export const dt0: GearExtension = {
  deviceType: 0,

  command(op: number, _ctx: ExtContext): number | undefined {
    return op === 0xff ? 1 : undefined; // QUERY EXTENDED VERSION NUMBER
  }
};
