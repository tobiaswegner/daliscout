import { describe, expect, it } from 'vitest';
import {
  Decoder, Gear, createGearState, dt4Load, dt5OutputVolts, gearBrightness, makeFrame, rebaseGearTimes, validateGearState,
  type Decoded, type GearConfig
} from '../src/index.js';

function bench(cfg: GearConfig) {
  const g = new Gear(0, { shortAddress: 5, ...cfg });
  let bus = 0, sim = 0;
  const tx = (a: number, d: number, gap = 20) => {
    bus += gap * 1000;
    return g.process(Uint8Array.of(a, d), 16, { busUs: bus, simUs: sim });
  };
  const api = {
    g, s: g.s, tx,
    advance(ms: number) { sim += ms * 1000; g.advance(sim); },
    ext(dt: number, op: number) { tx(0xc1, dt); return tx(0x0b, op); },
    extTwice(dt: number, op: number) { api.ext(dt, op); return api.ext(dt, op); },
    /** DTR0 = v, then the extended configuration command twice. */
    store(dt: number, op: number, v: number) { tx(0xa3, v); return api.extTwice(dt, op); },
    level(l: number) { tx(0x0a, l); }
  };
  return api;
}

function run(frames: string[]): Decoded[] {
  const d = new Decoder();
  return frames.map((h, i) => d.decode(makeFrame(h, { ts: i * 20_000 }), i));
}

describe('decoding DT3, DT4, DT5, DT7 and DT6 ed.2', () => {
  it('DT6 uses the ed.2 names and marks ed.1-only commands', () => {
    const r = run(['A3 08', 'C1 06', '0B E4', 'C1 06', '0B ED', 'C1 06', '0B E1', 'C1 06', '0B F3']);
    expect(r[2]!.command).toBe('DT6 SET FAST FADE TIME');
    expect(r[2]!.params).toEqual(['200 ms']);
    expect(r[4]!.command).toBe('DT6 QUERY CONTROL GEAR TYPE');
    expect(r[6]!.command).toBe('DT6 ENABLE CURRENT PROTECTOR (ed.1)');
    expect(r[8]!.command).toBe('DT6 QUERY OPEN CIRCUIT (ed.1)');
  });
  it('DT3 current protector and failure status', () => {
    const r = run(['C1 03', 'FF E1', 'C1 03', '0B F1', '02']);
    expect(r[1]!.command).toBe('DT3 ENABLE CURRENT PROTECTOR');
    expect(r[1]!.sendTwice).toBe(true);
    expect(r[3]!.command).toBe('DT3 QUERY FAILURE STATUS');
    expect(r[4]!.summary).toBe('→ 0x02 (open circuit)');
  });
  it('DT4 measured values in their units', () => {
    const r = run(['C1 04', '0B F2', '4B', 'C1 04', '0B F3', '73', 'C1 04', '0B F4', '64', 'C1 04', '0B F8', '03',
      'C1 04', '0B F7', '01', 'C1 04', '0B F0', '02']);
    expect(r[1]!.command).toBe('DT4 QUERY DIMMER TEMPERATURE');
    expect(r[2]!.summary).toBe('→ 35 °C (75)');
    expect(r[5]!.summary).toBe('→ 230 V (115)');
    expect(r[8]!.summary).toBe('→ 50 Hz (100)');
    expect(r[11]!.summary).toBe('→ 0.45 A (3)');
    expect(r[14]!.summary).toBe('→ 64 W (1) (high byte; low byte (× 0.25 W) goes to DTR0)');
    expect(r[17]!.summary).toBe('→ 0x02 (open circuit detection) (bytes 2 and 3 go to DTR0 and DTR1)');
  });
  it('DT4 unknown values', () => {
    const r = run(['C1 04', '0B F5', 'FF']);
    expect(r[1]!.command).toBe('DT4 QUERY RMS LOAD VOLTAGE');
    expect(r[2]!.summary).toBe('→ unknown (255)');
  });
  it('DT5 converter commands and output level', () => {
    const r = run(['C1 05', 'FF E1', 'A3 28', 'C1 05', 'FF E4', 'C1 05', '0B EF', 'FA', 'C1 05', '0B F2', '05']);
    expect(r[1]!.command).toBe('DT5 SET OUTPUT RANGE 0-10 V');
    expect(r[4]!.command).toBe('DT5 STORE DTR AS PHYSICAL MINIMUM');
    expect(r[4]!.params[0]).toMatch(/^level 40/);
    expect(r[7]!.summary).toBe('→ 10 V (250)');
    expect(r[10]!.summary).toBe('→ 0x05 (0-10 V operation, non-logarithmic dimming curve active)');
  });
  it('DT7 thresholds and switch status', () => {
    const r = run(['A3 FF', 'C1 07', 'FF E2', 'A3 64', 'C1 07', 'FF E1', 'C1 07', '0B F1', '08', 'C1 07', '0B F3', 'FF', 'C1 07', '0B F7', '02']);
    expect(r[2]!.command).toBe('DT7 STORE DTR AS UP SWITCH-OFF THRESHOLD');
    expect(r[2]!.params).toEqual(['MASK (disabled)']);
    expect(r[5]!.params).toEqual(['level 100']);
    expect(r[8]!.summary).toBe('→ 0x08 (last threshold: down switch-on)');
    expect(r[11]!.summary).toBe('→ MASK');
    expect(r[14]!.summary).toBe('→ 0x02 (relay, make contact)');
  });
  it('DT2 has no table but QUERY EXTENDED VERSION NUMBER', () => {
    const r = run(['C1 02', '0B FF', '01', 'C1 02', '0B F0']);
    expect(r[1]!.command).toBe('DT2 QUERY EXTENDED VERSION NUMBER');
    expect(r[4]!.command).toBe('DT2 EXTENDED COMMAND');
  });
});

describe('DT6 ed.2', () => {
  const dt6 = () => bench({ deviceTypes: [6] });
  it('is the default edition and reports version 2', () => {
    const b = dt6();
    expect(b.s.dt6!.edition).toBe(2);
    expect(b.ext(6, 0xff)).toBe(2);
    expect(b.ext(6, 0xed)).toBe(0);           // control gear type: no bits
    expect(b.ext(6, 0xf0)).toBe(0);           // features: none of the ed.2 detections
    expect(b.ext(6, 0xfe)).toBe(4);           // min fast fade time 100 ms
  });
  it('fast fade time between the minimum and 27', () => {
    const b = dt6();
    b.store(6, 0xe4, 2);
    expect(b.ext(6, 0xfd)).toBe(4);
    b.store(6, 0xe4, 0);
    expect(b.ext(6, 0xfd)).toBe(0);
  });
  it('ignores the ed.1-only commands', () => {
    const b = dt6();
    expect(b.ext(6, 0xfb)).toBeUndefined();
    b.extTwice(6, 0xe2);
    expect(b.s.dt6!.currentProtector).toBe(true);
    b.g.setFault({ lampFailure: true });
    expect(b.ext(6, 0xf3)).toBeUndefined();   // no open circuit query
    expect(b.ext(6, 0xf1)).toBe(0);
    expect(b.tx(0x0b, 0x92)).toBe(255);       // lamp failure through part 102
  });
  it('a RESET keeps the edition', () => {
    const b = dt6();
    b.tx(0x0b, 0x20); b.tx(0x0b, 0x20);
    expect(b.s.dt6!.edition).toBe(2);
    expect(b.s.dt6!.minFastFadeTime).toBe(4);
  });
});

describe('DT2 discharge lamps', () => {
  it('reports device type 2 and extended version 1 only', () => {
    const b = bench({ deviceTypes: [2] });
    expect(b.tx(0x0b, 0x99)).toBe(2);
    expect(b.ext(2, 0xff)).toBe(1);
    expect(b.ext(2, 0xf0)).toBeUndefined();
  });
});

describe('DT3 low-voltage halogen', () => {
  it('current protector, features and open circuit', () => {
    const b = bench({ deviceTypes: [3] });
    expect(b.ext(3, 0xf0)).toBe(0b0001_0010);
    expect(b.ext(3, 0xfb)).toBe(255);
    b.extTwice(3, 0xe2);
    expect(b.ext(3, 0xfb)).toBeUndefined();
    b.g.setFault({ lampFailure: true });
    expect(b.ext(3, 0xf1)).toBe(0b10);
    expect(b.ext(3, 0xf3)).toBe(255);
    b.tx(0x0b, 0x20); b.tx(0x0b, 0x20);       // RESET
    expect(b.ext(3, 0xfb)).toBe(255);
  });
  it('reference measurement', () => {
    const b = bench({ deviceTypes: [3] });
    b.extTwice(3, 0xe0);
    expect(b.ext(3, 0xf9)).toBe(255);
    b.advance(16_000);
    expect(b.ext(3, 0xf9)).toBeUndefined();
    expect(b.s.dt3!.referencePowerDone).toBe(true);
  });
});

describe('DT4 incandescent dimmer', () => {
  it('features in three bytes, failure status in two', () => {
    const b = bench({ deviceTypes: [4] });
    expect(b.ext(4, 0xf0)).toBe(0b10);
    expect(b.s.dtr0).toBe(0x7f);
    expect(b.s.dtr1).toBe(0x0a);
    b.g.setFault({ lampFailure: true });
    expect(b.ext(4, 0xf1)).toBe(0b10);
    expect(b.s.dtr1).toBe(0);
  });
  it('measured values follow the level', () => {
    const b = bench({ deviceTypes: [4] });
    expect(b.ext(4, 0xf3)).toBe(115);          // 230 V supply
    expect(b.ext(4, 0xf4)).toBe(100);          // 50 Hz
    expect(b.ext(4, 0xf5)).toBe(115);          // full load voltage at level 254
    expect(b.ext(4, 0xf7)).toBe(1);            // 100 W = 400 × 0.25 W: high byte 1 ...
    expect(b.s.dtr0).toBe(144);                // ... low byte 144
    expect(b.ext(4, 0xf8)).toBe(3);            // 0.45 A rating
    b.level(0);
    expect(b.ext(4, 0xf5)).toBe(0);
    expect(b.ext(4, 0xf7)).toBe(0);
    expect(dt4Load(b.s).powerW).toBe(0);
  });
  it('dimming curve (twice) and dimmer status', () => {
    const b = bench({ deviceTypes: [4] });
    expect(b.ext(4, 0xef)).toBe(0b10);         // trailing edge
    b.store(4, 0xe1, 1);
    expect(b.ext(4, 0xee)).toBe(1);
    expect(b.ext(4, 0xef)).toBe(0b1_0010);
    b.store(4, 0xe1, 7);                       // invalid: unchanged
    expect(b.ext(4, 0xee)).toBe(1);
  });
});

describe('DT5 1-10 V converter', () => {
  it('output level follows the range and the level', () => {
    const b = bench({ deviceTypes: [5] });
    expect(b.ext(5, 0xef)).toBe(250);           // 10 V at level 254
    b.level(0);
    expect(b.ext(5, 0xef)).toBe(25);            // off: 1 V in the 1-10 V range
    b.extTwice(5, 0xe1);
    expect(b.ext(5, 0xef)).toBe(0);
    expect(b.ext(5, 0xf2)).toBe(0b1);           // 0-10 V operation
    expect(dt5OutputVolts(b.s)).toBe(0);
  });
  it('pull-up, physical minimum, dimming curve and reset of the converter settings', () => {
    const b = bench({ deviceTypes: [5] });
    b.extTwice(5, 0xe2);
    b.store(5, 0xe5, 1);
    expect(b.ext(5, 0xf2)).toBe(0b110);
    b.store(5, 0xe4, 40);
    expect(b.tx(0x0b, 0x9a)).toBe(40);          // QUERY PHYSICAL MINIMUM
    expect(b.tx(0x0b, 0xa2)).toBe(40);          // min level raised with it
    b.extTwice(5, 0xe6);
    expect(b.ext(5, 0xf2)).toBe(0);
    expect(b.ext(5, 0xf0)).toBe(0b0011_1011);
  });
  it('lamp failure is the output fault', () => {
    const b = bench({ deviceTypes: [5] });
    b.g.setFault({ lampFailure: true });
    expect(b.ext(5, 0xf1)).toBe(1);
  });
});

describe('DT7 switching', () => {
  it('factory thresholds: on above 0, off at 0; QUERY ACTUAL LEVEL shows the output', () => {
    const b = bench({ deviceTypes: [7] });
    expect(b.tx(0x0b, 0xa0)).toBe(254);
    b.level(0);
    expect(b.tx(0x0b, 0xa0)).toBe(0);
    expect(b.ext(7, 0xf1)).toBe(3 << 2);        // last: down switch-off
    b.level(20);
    expect(b.tx(0x0b, 0xa0)).toBe(254);
    expect(b.ext(7, 0xf1)).toBe(0);             // last: up switch-on
    expect([0xf2, 0xf3, 0xf4, 0xf5].map((op) => b.ext(7, op))).toEqual([1, 255, 255, 0]);
  });
  it('hysteresis with changed thresholds', () => {
    const b = bench({ deviceTypes: [7] });
    b.store(7, 0xe1, 200);                      // up switch-on at 200
    b.store(7, 0xe4, 100);                      // down switch-off at 100
    b.level(0);
    b.advance(50);                              // the next clock tick evaluates the thresholds
    expect(b.s.dt7!.output).toBe(false);
    b.level(150);
    expect(b.tx(0x0b, 0xa0)).toBe(0);           // rising, below 200
    b.level(220);
    expect(b.tx(0x0b, 0xa0)).toBe(254);
    b.level(120);
    expect(b.tx(0x0b, 0xa0)).toBe(254);         // falling, still above 100
    b.level(90);
    expect(b.tx(0x0b, 0xa0)).toBe(0);
    expect(gearBrightness(b.s)).toBe(0);
  });
  it('the up thresholds cannot be 0; RESET restores the factory thresholds', () => {
    const b = bench({ deviceTypes: [7] });
    b.store(7, 0xe1, 0);
    expect(b.ext(7, 0xf2)).toBe(1);
    b.store(7, 0xe3, 50);
    b.store(7, 0xe5, 9);
    expect(b.ext(7, 0xf6)).toBe(9);
    b.tx(0x0b, 0x20); b.tx(0x0b, 0x20);
    expect(b.ext(7, 0xf4)).toBe(255);
  });
  it('features and gear type', () => {
    const b = bench({ deviceTypes: [7] });
    expect(b.ext(7, 0xf0)).toBe(0b1000);
    expect(b.ext(7, 0xf7)).toBe(0b10);
  });
});

describe('saving the new device types', () => {
  it('round-trips every new state and rebases the reference measurement', () => {
    for (const deviceTypes of [[2], [3], [4], [5], [6], [7]]) {
      const s = createGearState(0, { deviceTypes });
      expect(validateGearState(JSON.parse(JSON.stringify(s)), 0)).toEqual(s);
    }
    const s = createGearState(0, { deviceTypes: [7] });
    s.dt7!.referenceUntilUs = 1000;
    rebaseGearTimes(s, 500);
    expect(s.dt7!.referenceUntilUs).toBe(1500);
  });
  it('DT6 states saved before editions load as ed.1', () => {
    const s = JSON.parse(JSON.stringify(createGearState(0, { deviceTypes: [6] })));
    delete s.dt6.edition;
    expect(validateGearState(s, 0).dt6!.edition).toBe(1);
  });
  it('rejects broken DT7 thresholds', () => {
    const s = JSON.parse(JSON.stringify(createGearState(0, { deviceTypes: [7] })));
    s.dt7.thresholds = [1, 2];
    expect(() => validateGearState(s, 0)).toThrow(/thresholds/);
  });
});
