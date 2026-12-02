import { describe, expect, it } from 'vitest';
import { Decoder, makeFrame, type Decoded } from '../src/index.js';

function run(frames: string[]): Decoded[] {
  const d = new Decoder();
  return frames.map((h, i) => d.decode(makeFrame(h, { ts: i * 20_000 }), i));
}

describe('DT8 extended decoding', () => {
  it('names the command and interprets the DTRs', () => {
    const r = run(['A3 00', 'C3 80', 'C1 08', '0B E0']);
    expect(r[3]!.command).toBe('DT8 SET TEMPORARY X-COORDINATE');
    expect(r[3]!.params).toEqual(['x=0.5000 (0x8000)']);
    expect(r[3]!.class).toBe('extended');
  });
  it('Tc in mirek and kelvin', () => {
    const r = run(['A3 FA', 'C3 00', 'C1 08', '0B E7']);
    expect(r[3]!.params).toEqual(['250 mirek = 4000 K']);
  });
  it('RGB, primary and control', () => {
    const r = run(['A3 FF', 'C3 80', 'C5 00', 'C1 08', '0B EB', 'C1 08', '0B EA']);
    expect(r[4]!.params).toEqual(['R=255', 'G=128', 'B=0']);
    expect(r[6]!.params[0]).toBe('primary 0');
  });
  it('marks configuration commands as send-twice and queries as queries with answers', () => {
    const r = run(['C1 08', '0B F4', 'C1 08', '0B F9', '77']);
    expect(r[1]!.sendTwice).toBe(true);
    expect(r[3]!.class).toBe('query');
    expect(r[3]!.expectsAnswer).toBe(true);
    expect(r[4]!.summary).toContain('xy, Tc, 5 primaries, 3 RGBWAF channels');
    expect(r[4]!.answerTo).toBe(3);
  });
  it('colour status answer', () => {
    const r = run(['C1 08', '0B F8', '21']);
    expect(r[2]!.summary).toContain('xy out of range');
    expect(r[2]!.summary).toContain('Tc active');
  });
  it('query colour value shows which register is read', () => {
    const r = run(['A3 C2', 'C1 08', '0B FA']);
    expect(r[2]!.params).toEqual(['temporary Tc']);
    expect(run(['A3 E0', 'C1 08', '0B FA'])[2]!.params).toEqual(['report X']);
    expect(run(['A3 81', 'C1 08', '0B FA'])[2]!.params).toEqual(['Tc physical coolest']);
    expect(run(['A3 83', 'C1 08', '0B FA'])[2]!.params).toEqual(['Tc physical warmest']);
  });
  it('without ENABLE DEVICE TYPE the opcode stays unknown; ENABLE applies to one frame only', () => {
    const r = run(['0B E0', 'C1 08', '0B 90', '0B E0']);
    expect(r[0]!.unknown).toBe(true);
    expect(r[2]!.command).toBe('QUERY STATUS');
    expect(r[3]!.unknown).toBe(true);
  });
  it('unlisted DT8 opcodes still decode generically', () => {
    const r = run(['C1 08', '0B E9']);
    expect(r[1]!.command).toBe('DT8 COLOUR TEMPERATURE Tc WARMER');
    const u = run(['C1 08', '0B F6']);
    expect(u[1]!.command).toBe('DT8 EXTENDED COMMAND');
  });
});

describe('DT6 extended decoding', () => {
  it('names DT6 commands', () => {
    const r = run(['A3 01', 'C1 06', '0B E3', 'C1 06', '0B EE', '01']);
    expect(r[2]!.command).toBe('DT6 SELECT DIMMING CURVE');
    expect(r[2]!.params).toEqual(['linear']);
    expect(r[2]!.sendTwice).toBe(true);
    expect(r[4]!.command).toBe('DT6 QUERY DIMMING CURVE');
  });
  it('fast fade time in milliseconds', () => {
    const r = run(['A3 0C', 'C1 06', '0B E4']);
    expect(r[2]!.params).toEqual(['300 ms']);
  });
});

describe('DT6 answers and QUERY EXTENDED VERSION NUMBER', () => {
  it('names the set bits of failure status and operating mode', () => {
    const r = run(['C1 06', '0B F1', '02', 'C1 06', '0B FC', '11', 'C1 06', '0B FD', '0C']);
    expect(r[1]!.command).toBe('DT6 QUERY FAILURE STATUS');
    expect(r[2]!.summary).toContain('open circuit');
    expect(r[4]!.command).toBe('DT6 QUERY OPERATING MODE');
    expect(r[5]!.summary).toContain('PWM, non-logarithmic dimming curve');
    expect(r[8]!.summary).toContain('300 ms');
  });
  it('0xFF is QUERY EXTENDED VERSION NUMBER for any device type', () => {
    for (const dt of [0, 1, 6, 7, 8, 50]) {
      const r = run([`C1 ${dt.toString(16).padStart(2, '0')}`, 'FF FF', '01']);
      expect(r[1]!.command).toMatch(/ QUERY EXTENDED VERSION NUMBER$/);
      expect(r[1]!.expectsAnswer).toBe(true);
      expect(r[2]!.answerTo).toBe(1);
    }
  });
  it('device types without a table still show other opcodes generically', () => {
    const r = run(['C1 07', 'FF E0']);
    expect(r[1]!.command).toBe('DT7 EXTENDED COMMAND');
  });
});

describe('DT1 emergency lighting', () => {
  it('names control commands and marks them send-twice', () => {
    const r = run(['C1 01', 'FF E3', 'C1 01', 'FF E4', 'C1 01', 'FF E5', 'C1 01', '0B E1']);
    expect(r[1]!.command).toBe('DT1 START FUNCTION TEST');
    expect(r[1]!.sendTwice).toBe(true);
    expect(r[3]!.command).toBe('DT1 START DURATION TEST');
    expect(r[5]!.command).toBe('DT1 STOP TEST');
    expect(r[7]!.command).toBe('DT1 INHIBIT');
  });
  it('shows the DTR0 meaning of configuration commands', () => {
    expect(run(['A3 07', 'C1 01', '0B EC'])[2]!.params).toEqual(['7 days']);
    expect(run(['A3 00', 'C1 01', '0B EC'])[2]!.params).toEqual(['off (no automatic function test)']);
    expect(run(['A3 0D', 'C1 01', '0B ED'])[2]!.params).toEqual(['13 weeks']);
    expect(run(['A3 00', 'C1 01', '0B EE'])[2]!.params).toEqual(['15 min']);
    expect(run(['A3 04', 'C1 01', '0B EF'])[2]!.params).toEqual(['120 s']);
    expect(run(['A3 FE', 'C1 01', '0B E9'])[2]!.params).toEqual(['level 254 (100.0 %)']);
    expect(run(['A3 05', 'C1 01', '0B F2'])[2]!.params).toEqual(['duration test interval (weeks)']);
    expect(run(['A3 00', 'C1 01', '0B FE'])[2]!.params).toEqual(['restore factory default settings']);
  });
  it('formats status, failure and timing answers', () => {
    const r = run([
      'C1 01', '0B FD', '0E',          // emergency status
      'C1 01', '0B FC', '48',          // failure status
      'C1 01', '0B F9', '5A',          // rated duration 90 x 2 min
      'C1 01', '0B F3', 'FF',          // duration test result: max
      'C1 01', '0B F1', 'FF'           // battery charge unknown
    ]);
    expect(r[1]!.command).toBe('DT1 QUERY EMERGENCY STATUS');
    expect(r[2]!.summary).toContain('function test done (result valid), duration test done (result valid), battery fully charged');
    expect(r[5]!.summary).toContain('emergency lamp failure, function test failed');
    expect(r[8]!.summary).toContain('180 min (90)');
    expect(r[11]!.summary).toContain('510 min or longer');
    expect(r[14]!.summary).toContain('unknown');
  });
  it('QUERY EMERGENCY MODE', () => {
    const r = run(['C1 01', '0B FA', '04']);
    expect(r[2]!.summary).toContain('emergency mode');
  });
});
