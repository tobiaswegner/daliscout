import table from '../data/commands-102.json';

export type AnswerKind =
  | 'yes-no' | 'byte' | 'level' | 'status' | 'device-type' | 'fade' | 'bitmask' | 'short-address'
  | 'colour-status' | 'colour-features'
  /** Named bits from the command's `bits` list (device-type tables). */
  | 'bits'
  /** Fast fade time in 25 ms steps (DT6). */
  | 'fast-fade'
  /** Value × `scale` `unit`; 255 shown as `at255` (DT1 times). */
  | 'scaled'
  /** Battery charge 0..254, 255 = unknown (DT1). */
  | 'battery'
  /** DT7 QUERY SWITCH STATUS: the last threshold reached (bits 2-3). */
  | 'switch-status';

export interface CommandDef {
  code: number;
  range?: number;
  name: string;
  param?: string;
  sendTwice?: boolean;
  dtr0?: boolean;
  level?: boolean;
  answer?: AnswerKind;
  data?: string;
}

const commands = table.commands as CommandDef[];
const special = table.special as CommandDef[];

function build(defs: CommandDef[]): Map<number, { def: CommandDef; offset: number }> {
  const map = new Map<number, { def: CommandDef; offset: number }>();
  for (const def of defs) {
    for (let i = 0; i < (def.range ?? 1); i++) map.set(def.code + i, { def, offset: i });
  }
  return map;
}

const commandMap = build(commands);
const specialMap = build(special);

/** Standard (S=1) command lookup, opcode 0x00-0xC5. */
export const lookupCommand = (opcode: number) => commandMap.get(opcode);
/** Special command lookup by address byte (0xA1-0xC9). */
export const lookupSpecial = (addrByte: number) => specialMap.get(addrByte);
export const allCommands = commands;
export const allSpecial = special;
