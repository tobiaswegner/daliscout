import { describe, expect, it } from 'vitest';
import { Gear, Simulation, gearBrightness, parseSimState, type GearConfig } from '../src/index.js';

const MIN = 60_000;          // ms
const HOUR = 60 * MIN;

/** One DT1 gear with its own bus and simulation clocks. */
function bench(cfg: GearConfig = {}) {
  const g = new Gear(0, { shortAddress: 5, deviceTypes: [1], ...cfg });
  let bus = 0, sim = 0;
  const tx = (a: number, d: number, gap = 20) => {
    bus += gap * 1000;
    return g.process(Uint8Array.of(a, d), 16, { busUs: bus, simUs: sim });
  };
  const api = {
    g, s: g.s, d: g.s.dt1!, tx,
    /** Advance in 1 s steps (like the host tick, so mode changes resolve in order). */
    advance(ms: number) { const end = sim + ms * 1000; while (sim < end) { sim = Math.min(end, sim + 1_000_000); g.advance(sim); } },
    ext(op: number) { tx(0xc1, 1); return tx(0x0b, op); },
    twice(op: number) { api.ext(op); return api.ext(op); },
    dtr0(v: number) { tx(0xa3, v); },
    mains(failed: boolean) { g.setEmergencyInputs({ mainsFailure: failed }); g.advance(sim); }
  };
  return api;
}

const MODE = { rest: 1, normal: 2, emergency: 4, extended: 8, function: 16, duration: 32 };

describe('DT1 emergency gear', () => {
  it('identity and defaults', () => {
    const b = bench();
    expect(b.tx(0x0b, 0x99)).toBe(1);                 // QUERY DEVICE TYPE
    expect(b.ext(0xff)).toBe(1);                      // extended version
    expect(b.ext(0xfa)).toBe(MODE.normal);
    expect(b.ext(0xfb)).toBe(0b1001_1010);            // features
    expect(b.ext(0xf1)).toBe(254);                    // battery full
    expect(b.ext(0xf9)).toBe(30);                     // rated duration 60 min
    expect(b.ext(0xfc)).toBe(0);                      // failure status: none
  });

  it('mains failure lights the emergency level and drains the battery; mains return recharges', () => {
    const b = bench();
    b.g.forceLevel(0);
    b.mains(true);
    expect(b.ext(0xfa)).toBe(MODE.emergency);
    expect(gearBrightness(b.s)).toBe(1);              // emergency level 254
    b.advance(30 * MIN);
    expect(b.ext(0xf1)).toBeGreaterThanOrEqual(126);
    expect(b.ext(0xf1)).toBeLessThanOrEqual(127);
    b.advance(31 * MIN);
    expect(b.ext(0xf1)).toBe(0);
    expect(gearBrightness(b.s)).toBe(0);              // battery empty
    b.mains(false);
    expect(b.ext(0xfa)).toBe(MODE.normal);
    b.advance(1 * HOUR);
    expect(Math.abs(b.ext(0xf1)! - 127)).toBeLessThanOrEqual(1);
    expect(b.ext(0xf4)).toBe(1);                      // 1 h lamp emergency time
  });

  it('REST switches the lamp off in emergency; RE-LIGHT switches it on again', () => {
    const b = bench();
    b.mains(true);
    b.twice(0xe0);
    expect(b.ext(0xfa)).toBe(MODE.rest);
    expect(gearBrightness(b.s)).toBe(0);
    b.twice(0xe2);
    expect(b.ext(0xfa)).toBe(MODE.emergency);
  });

  it('INHIBIT: mains lost within 15 min gives rest mode; the inhibit expires', () => {
    const b = bench();
    b.twice(0xe1);
    expect(b.ext(0xfd)! & 1).toBe(1);
    b.mains(true);
    expect(b.ext(0xfa)).toBe(MODE.rest);
    b.mains(false);
    b.advance(16 * MIN);
    expect((b.ext(0xfd) ?? 0) & 1).toBe(0);
  });

  it('prolong time keeps extended emergency mode after mains returns', () => {
    const b = bench();
    b.dtr0(4); b.twice(0xef);                         // 4 x 30 s
    b.mains(true); b.advance(5000);
    b.mains(false);
    expect(b.ext(0xfa)).toBe(MODE.extended);
    b.advance(121_000);
    expect(b.ext(0xfa)).toBe(MODE.normal);
  });

  it('function test runs 10 s and sets the done flag; a lamp failure makes it fail', () => {
    const b = bench();
    b.twice(0xe3);
    expect(b.ext(0xfa)).toBe(MODE.function);
    b.advance(11_000);
    expect(b.ext(0xfa)).toBe(MODE.normal);
    expect(b.ext(0xfd)! & 2).toBe(2);                 // function test done
    expect(b.ext(0xfc)).toBe(0);
    b.twice(0xe6);                                    // reset done flag
    expect((b.ext(0xfd) ?? 0) & 2).toBe(0);
    b.g.setFault({ lampFailure: true });
    b.twice(0xe3); b.advance(11_000);
    expect(b.ext(0xfc)).toBe(0b0100_1000);            // function test failed + emergency lamp failure
  });

  it('duration test needs a full battery, runs the rated duration and reports the result', () => {
    const b = bench();
    b.mains(true); b.advance(10 * MIN); b.mains(false);
    b.twice(0xe4);
    expect(b.ext(0xfa)).toBe(MODE.normal);            // pending: battery not full
    expect(b.ext(0xfd)! & 32).toBe(32);
    b.advance(30 * MIN);
    expect(b.ext(0xfa)).toBe(MODE.duration);
    b.advance(61 * MIN);
    expect(b.ext(0xfa)).toBe(MODE.normal);
    expect(b.ext(0xf3)).toBe(30);                     // 60 min in 2 min units
    expect(b.ext(0xfd)! & 4).toBe(4);
    expect(b.ext(0xfc)).toBe(0);
  });

  it('a broken battery fails the duration test (battery duration failure)', () => {
    const b = bench();
    b.twice(0xe4); b.advance(1000);
    expect(b.ext(0xfa)).toBe(MODE.duration);
    b.g.setEmergencyInputs({ batteryFailure: true });
    b.advance(2000);
    expect(b.ext(0xfc)).toBe(0b1000_0110);            // duration failed, battery failure, battery duration failure
    expect(b.ext(0xf1)).toBe(0);
  });

  it('STOP TEST cancels running and pending tests', () => {
    const b = bench();
    b.twice(0xe3); b.twice(0xe4);
    b.twice(0xe5);
    expect(b.ext(0xfa)).toBe(MODE.normal);
    expect((b.ext(0xfd) ?? 0) & 0b11_0000).toBe(0);
  });

  it('a test that cannot start within the execution timeout is flagged', () => {
    const b = bench();
    b.mains(true);
    b.twice(0xe3);                                    // pending: on battery
    b.dtr0(0); b.twice(0xee);                         // timeout 0 = 15 min
    b.advance(16 * MIN);
    expect(b.ext(0xfc)! & 0b1_0000).toBe(0b1_0000);
    b.mains(false); b.advance(1000);
    expect(b.ext(0xfa)).toBe(MODE.function);          // starts once mains is back
  });

  it('configuration commands need two copies and are read back by QUERY TEST TIMING', () => {
    const b = bench();
    b.dtr0(3); b.ext(0xec);
    b.dtr0(4); expect(b.ext(0xf2)).toBe(7);           // single copy ignored
    b.dtr0(3); b.twice(0xec);
    b.dtr0(4); expect(b.ext(0xf2)).toBe(3);
    b.dtr0(13); b.twice(0xed);
    b.dtr0(5); expect(b.ext(0xf2)).toBe(13);
    b.dtr0(0); expect(b.ext(0xf2)).toBe(1);           // 3 days = 288 quarter hours: high byte 1 ...
    expect(b.s.dtr1).toBe(32);                        // ... low byte in DTR1
  });

  it('test delay schedules the next automatic function test; it runs when due', () => {
    const b = bench();
    b.dtr0(0); b.twice(0xea); b.dtr0(2); b.twice(0xeb);   // 2 quarter hours
    b.dtr0(1); expect(b.ext(0xf2)).toBe(2);
    b.advance(30 * MIN + 5000);
    expect(b.ext(0xfa)).toBe(MODE.function);
    b.dtr0(2); expect(b.ext(0xf2)).toBe(52 * 7 * 96 >> 8);   // duration test stays at its interval
  });

  it('emergency level is limited to min/max; factory reset restores it', () => {
    const b = bench({ physicalMin: 40 });
    b.dtr0(10); b.twice(0xe9);
    expect(b.ext(0xf6)).toBe(40);
    expect(b.ext(0xf7)).toBe(40);
    b.dtr0(0); b.twice(0xfe);
    expect(b.ext(0xf6)).toBe(254);
  });

  it('START IDENTIFICATION shows in the emergency status for 10 s', () => {
    const b = bench();
    b.twice(0xf0);
    expect(b.ext(0xfd)! & 64).toBe(64);
    b.advance(11_000);
    expect((b.ext(0xfd) ?? 0) & 64).toBe(0);
  });

  it('state survives save and restore', () => {
    const sim = new Simulation();
    const g = sim.addGear({ shortAddress: 1, deviceTypes: [1] });
    g.setEmergencyInputs({ mainsFailure: true });
    sim.advance(5_000_000);
    const b = new Simulation();
    b.importState(parseSimState(JSON.stringify(sim.exportState(5_000_000))), 5_000_000);
    expect(b.snapshot()).toEqual(sim.snapshot());
    expect(b.gear(g.id)!.s.dt1!.mode).toBe('emergency');
  });
});
