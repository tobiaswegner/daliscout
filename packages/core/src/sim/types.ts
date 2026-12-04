/** Serialisable state of one simulated DALI control gear (IEC 62386-102). */

/** 255 / MASK: "no value", used by levels, scenes and the short address on the wire. */
export const NO_VALUE = 255;
export const YES = 255;

export type InitState = 'disabled' | 'enabled' | 'withdrawn';

export interface FadeState {
  startLevel: number;
  targetLevel: number;
  /** Simulation time (µs) the fade started. */
  startUs: number;
  durationUs: number;
}

// ---- DT8 (IEC 62386-209 colour control) ---------------------------------------------------

export type ColourMode = 'xy' | 'tc' | 'primary' | 'rgbwaf';
export type Dt8Preset = 'rgb' | 'rgbw' | 'rgb-ct' | 'tc' | 'xy';

/** Which colour types a DT8 gear supports and its physical properties. */
export interface Dt8Config {
  xy: boolean;
  tc: boolean;
  /** Number of primaries (colour type "primary N"), 0..6. */
  primaries: number;
  /** Number of RGBWAF channels, 0..6 (R, G, B, W, A, F). */
  rgbwaf: number;
  /** Physical colour temperature range in mirek (coolest = smallest mirek). */
  physCoolestMirek: number;
  physWarmestMirek: number;
  /** Chromaticity of each of the 6 primaries (only the first `primaries` are used). */
  primaryXy: { x: number; y: number }[];
}

/** One complete set of colour register values. 16-bit registers use 0xFFFF as MASK. */
export interface ColourValues {
  /** CIE x/y * 65536. */
  x: number;
  y: number;
  /** Colour temperature in mirek. */
  tc: number;
  /** 16-bit drive level per primary. */
  primary: number[];
  /** 8-bit level (0..254) per RGBWAF channel. */
  rgbwaf: number[];
  /** RGBWAF control byte. */
  control: number;
}

export interface ColourFade {
  from: ColourValues;
  to: ColourValues;
  startUs: number;
  durationUs: number;
}

export interface Dt8State {
  cfg: Dt8Config;
  /** Colour type the gear is currently displaying. */
  mode: ColourMode;
  actual: ColourValues;
  /** Temporary registers, applied by ACTIVATE. */
  temp: ColourValues;
  /** Which colour type was last written to the temporary registers (null = none since ACTIVATE). */
  tempMode: ColourMode | null;
  /** Colour the actual colour is heading for (equals actual when not fading). */
  report: ColourValues;
  fade: ColourFade | null;
  /** Configured Tc limits in mirek (coolest <= warmest). */
  coolestMirek: number;
  warmestMirek: number;
  /** Stored chromaticity of each primary (STORE XY-COORDINATE PRIMARY N). */
  primaryXy: { x: number; y: number }[];
  /** Channel assignments (ASSIGN COLOUR TO LINKED CHANNEL). */
  assigned: number[];
  /** Per-scene colour, captured by SET SCENE; null = scene has no colour. */
  sceneColours: ({ mode: ColourMode; values: ColourValues } | null)[];
  xyOutOfRange: boolean;
  tcOutOfRange: boolean;
}

// ---- DT1 (IEC 62386-202 emergency lighting) ----------------------------------------------

/** QUERY EMERGENCY MODE: exactly one of these. */
export type Dt1Mode = 'rest' | 'normal' | 'emergency' | 'extended' | 'function' | 'duration';

export interface Dt1State {
  /** Inputs from the UI: mains supply lost (gear runs on battery) / battery does not hold a charge. */
  mainsFailure: boolean;
  batteryFailure: boolean;
  /** mainsFailure at the previous step, to detect transitions. */
  lastMains: boolean;
  mode: Dt1Mode;
  /** REST received in emergency mode (or mains lost while inhibited): lamp off on battery. */
  rest: boolean;
  /** Simulation time until which INHIBIT holds (0 = not inhibited). */
  inhibitUntilUs: number;
  /** Simulation time until which the gear stays in extended emergency mode after mains returned. */
  prolongUntilUs: number;
  test: 'function' | 'duration' | null;
  testStartUs: number;
  functionPending: boolean;
  durationPending: boolean;
  functionPendingSinceUs: number;
  durationPendingSinceUs: number;
  functionDone: boolean;
  durationDone: boolean;
  /** Failure status bits from test results (1, 4, 5, 6, 7); bits 2 and 3 are live. */
  failed: number;
  /** Battery charge 0..254 (fractional while charging/discharging). */
  battery: number;
  /** Last duration test result in 2 min units. */
  durationResult: number;
  lampEmergencyS: number;
  lampTotalS: number;
  emergencyLevel: number;
  emergencyMinLevel: number;
  emergencyMaxLevel: number;
  /** Test delay time in quarter hours (16 bit). */
  testDelay: number;
  /** Days, 0 = no automatic function test. */
  functionTestInterval: number;
  /** Weeks, 0 = no automatic duration test. */
  durationTestInterval: number;
  /** Days, 0 = 15 min. */
  testExecutionTimeout: number;
  /** 30 s units. */
  prolongTime: number;
  /** Simulation time of the next automatic test (0 = none scheduled yet). */
  nextFunctionUs: number;
  nextDurationUs: number;
  /** Simulation time of the last step. */
  lastUs: number;
}

// ---- DT6 (IEC 62386-207 LED modules) ------------------------------------------------------

export interface Dt6State {
  /** Edition of IEC 62386-207 the gear follows: 1 (2009, DALI-1) or 2 (2018, DALI-2). */
  edition: 1 | 2;
  /** 0 = standard (logarithmic) dimming curve, 1 = linear. */
  dimmingCurve: 0 | 1;
  currentProtector: boolean;
  /** Fast fade time in 25 ms units (0 = not set). */
  fastFadeTime: number;
  minFastFadeTime: number;
  /** Time until which a REFERENCE SYSTEM POWER measurement runs (0 = not running). */
  referenceUntilUs: number;
  referencePowerDone: boolean;
}

/** A REFERENCE SYSTEM POWER measurement (DT3, DT4, DT6, DT7). */
export interface ReferenceState {
  /** Time until which the measurement runs (0 = not running). */
  referenceUntilUs: number;
  referencePowerDone: boolean;
}

// ---- DT3 (IEC 62386-204 low-voltage halogen) ------------------------------------------------

export interface Dt3State extends ReferenceState {
  currentProtector: boolean;
}

// ---- DT4 (IEC 62386-205 incandescent lamp dimmers) -------------------------------------------

export interface Dt4State extends ReferenceState {
  /** 0 = standard (logarithmic) dimming curve, 1 = linear. */
  dimmingCurve: 0 | 1;
}

// ---- DT5 (IEC 62386-206 conversion to a 1-10 V / 0-10 V control voltage) ----------------------

export interface Dt5State {
  /** Output range 0-10 V instead of 1-10 V. */
  range0to10: boolean;
  /** Internal pull-up resistor on the control voltage output. */
  pullUp: boolean;
  dimmingCurve: 0 | 1;
}

// ---- DT7 (IEC 62386-208 switching function) --------------------------------------------------

/** Index into Dt7State.thresholds. */
export type Dt7Threshold = 0 | 1 | 2 | 3;

export interface Dt7State extends ReferenceState {
  /** up switch-on, up switch-off, down switch-on, down switch-off; 255 = MASK (disabled). */
  thresholds: [number, number, number, number];
  errorHoldOffTime: number;
  /** The switched output (relay). */
  output: boolean;
  /** Last threshold reached (QUERY SWITCH STATUS bits 2-3). */
  lastThreshold: Dt7Threshold;
  /** Virtual output value at the last evaluation, to tell rising from falling. */
  lastLevel: number;
}

export interface GearFaults {
  /** Lamp does not light: status "lamp failure", arc power never reported on. */
  lampFailure: boolean;
  /** Gear is disconnected: ignores every frame. */
  offline: boolean;
  /** Gear executes commands but never answers queries. */
  noAnswer: boolean;
}

export interface GearState {
  name: string;
  /** 0..63, or null when unassigned. */
  shortAddress: number | null;
  /** 24-bit. */
  randomAddress: number;
  /** 24-bit search address register. */
  searchAddress: number;
  /** Bit n set = member of group n. */
  groups: number;
  /** Device types this gear implements (0 = fluorescent, 1 = emergency, 6 = LED, 8 = colour, ...). */
  deviceTypes: number[];
  /** Index into deviceTypes for QUERY NEXT DEVICE TYPE. */
  nextDeviceTypeIndex: number;
  /** 102 version number reported by QUERY VERSION NUMBER. */
  version: number;

  dtr0: number;
  dtr1: number;
  dtr2: number;

  actualLevel: number;
  targetLevel: number;
  lastActiveLevel: number;
  minLevel: number;
  maxLevel: number;
  physicalMin: number;
  powerOnLevel: number;
  systemFailureLevel: number;
  /** 16 scene levels, 255 = not in scene. */
  scenes: number[];
  /** 0..15, 0 = no fade. */
  fadeTime: number;
  /** 1..15. */
  fadeRate: number;
  /** bits 6-4 multiplier (0..4), bits 3-0 base; 0 = unused. */
  extendedFadeTime: number;
  fade: FadeState | null;

  limitError: boolean;
  resetState: boolean;
  powerFailure: boolean;
  operatingMode: number;

  init: InitState;
  /** Simulation time at which the initialisation state expires. */
  initDeadlineUs: number;

  /** Device type enabled for the next frame (ENABLE DEVICE TYPE), if any. */
  enableDeviceType: number | null;
  writeEnabled: boolean;
  /** Simulation time until which IDENTIFY DEVICE is shown. */
  identifyUntilUs: number;
  /** Memory banks; bank 0 is read-only identification data. */
  memory: number[][];

  faults: GearFaults;

  /** Present on gear with device type 8. */
  dt8?: Dt8State;
  /** Present on gear with device type 6. */
  dt6?: Dt6State;
  /** Present on gear with device type 1. */
  dt1?: Dt1State;
  dt3?: Dt3State;
  dt4?: Dt4State;
  dt5?: Dt5State;
  dt7?: Dt7State;
}

export interface GearConfig {
  name?: string;
  shortAddress?: number | null;
  physicalMin?: number;
  deviceTypes?: number[];
  version?: number;
  faults?: Partial<GearFaults>;
  /** DT8 colour capabilities: a preset name or explicit values. Implies device type 8. */
  colour?: Dt8Preset | Partial<Dt8Config>;
  /** DT6: edition of IEC 62386-207 (default 2). */
  dt6Edition?: 1 | 2;
}

export interface Times {
  /** Bus time in µs, for the 100 ms send-twice window. */
  busUs: number;
  /** Simulation time in µs, for fades and timers. */
  simUs: number;
}

export type SimReply =
  | { kind: 'none' }
  | { kind: 'answer'; byte: number }
  /** Several gears answered with different values. */
  | { kind: 'collision' };
