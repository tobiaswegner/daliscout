import type { BusFrame, GearFaults, GearState } from '@dali-scout/core';

/** IPC contract between main and renderer. */
export interface DaliApi {
  /** Subscribe to batches of frames (flushed at most every ~16 ms). */
  onFrames(cb: (frames: BusFrame[]) => void): () => void;
  onSource(cb: (s: SourceInfo) => void): () => void;
  /** Show an open dialog and replay the chosen .dscap file. */
  openCapture(): Promise<void>;
  startDemo(): Promise<void>;
  stop(): Promise<void>;
  setReplaySpeed(speed: number): Promise<void>;
  listDevices(): Promise<DeviceList>;
  connect(target: ConnectTarget): Promise<void>;
  send(req: SendRequest): Promise<SendResult>;
  saveFile(req: SaveRequest): Promise<{ saved: boolean; path?: string }>;
  /** Subscribe to simulator snapshots (pushed when something changed, at most ~20 per second). */
  onSimState(cb: (s: SimState) => void): () => void;
  simCommand(cmd: SimCommand): Promise<SimCommandResult>;
  /** Save the gear state to a file chosen in a dialog. */
  exportSimState(): Promise<SimCommandResult>;
  /** Load a gear state from a file chosen in a dialog. */
  importSimState(): Promise<SimCommandResult>;
}

/**
 * What kind of gear to add: plain, DT0 fluorescent, DT1 emergency, DT2 discharge (HID), DT3 low-voltage
 * halogen, DT4 incandescent dimmer, DT5 1-10 V converter, DT6 LED (ed.2, or ed.1), DT7 switching, or a
 * DT8 colour preset.
 */
export type GearType = 'plain' | 'dt0' | 'dt1' | 'dt2' | 'dt3' | 'dt4' | 'dt5' | 'dt6' | 'dt6-ed1' | 'dt7'
  | 'rgb' | 'rgbw' | 'rgb-ct' | 'tc' | 'xy';

export interface SavedStateInfo { name: string; savedAt: string; gears: number }

export interface SimGearView { id: number; state: GearState }

export interface SimState {
  /** False while no virtual bus is running. */
  active: boolean;
  gears: SimGearView[];
  maxGears: number;
  speed: number;
  paused: boolean;
  /** Set while a long operation such as commissioning runs. */
  busy?: string;
  /** Saving and restoring of the gear state. */
  persist?: {
    /** Remember the state between sessions. */
    auto: boolean;
    saved: SavedStateInfo[];
    /** Set at start when the last session's state was restored. */
    restored?: string;
    /** Set at start when the saved state could not be used (the simulator then starts with defaults). */
    error?: string;
  };
  /** Present when the gears are attached to a real bus instead of the virtual one. */
  live?: {
    canReply: boolean; replyMs?: { n: number; avg: number; max: number };
    /** DALI-over-IP counters, to see why nothing answers. */
    net?: { listen: string; received: number; answered: number; ignored: number; lastIgnored?: string; lastPeer?: string };
  };
}

export type SimCommand =
  | { type: 'add'; count: number; addressed: boolean; gearType?: GearType }
  | { type: 'remove'; id: number }
  | { type: 'clone'; id: number }
  | { type: 'clear' }
  | { type: 'rename'; id: number; name: string }
  | { type: 'setLevel'; id: number; level: number }
  | { type: 'fault'; id: number; patch: Partial<GearFaults> }
  /** DT1 emergency gear: mains supply and battery condition. */
  | { type: 'emergency'; id: number; patch: { mainsFailure?: boolean; batteryFailure?: boolean } }
  | { type: 'powerCycle'; id: number }
  | { type: 'speed'; value: number }
  | { type: 'pause'; value: boolean }
  | { type: 'commission'; all: boolean }
  | { type: 'scenario'; name: 'mixed65' }
  | { type: 'saveState'; name: string }
  | { type: 'restoreState'; name: string }
  | { type: 'deleteState'; name: string }
  | { type: 'autoState'; value: boolean };

export type SimCommandResult = { ok: true; message?: string } | { ok: false; error: string };

export type SourceKind = 'replay' | 'virtual' | 'device';

export interface SourceInfo {
  state: 'idle' | 'running' | 'finished' | 'error';
  label: string;
  kind?: SourceKind;
  /** The source can transmit frames (send panel enabled). */
  canSend?: boolean;
  error?: string;
}

export type DeviceKind = 'dali-usb-hid' | 'dali2-usb-serial' | 'serial';

export interface DeviceInfo {
  /** `hid:<path>` or `serial:<path>`. */
  id: string;
  kind: DeviceKind;
  label: string;
  detail?: string;
}

export interface DeviceList {
  devices: DeviceInfo[];
  /** Problems that prevented some discovery (e.g. native module could not load). */
  warnings: string[];
}

export type ConnectTarget =
  | { kind: 'virtual' }
  | { kind: 'device'; id: string; /** also run the gear simulator on this bus */ simulate?: boolean }
  /** DALI-over-IP (IEC 62386-104, UDP): `client` talks to a gateway at host:port, `server` listens on port. */
  | { kind: 'ip'; role: 'client' | 'server'; host?: string; port: number; simulate?: boolean; /** server: listen on all interfaces, not just 127.0.0.1 */ listenAll?: boolean };

export interface SendRequest { hex: string; sendTwice: boolean; expectReply: boolean }
export type SendResult = { ok: true } | { ok: false; error: string };

export interface SaveRequest {
  defaultName: string;
  filters: { name: string; extensions: string[] }[];
  content: string;
}

export const CH = {
  frames: 'frames',
  source: 'source',
  openCapture: 'capture:open',
  startDemo: 'demo:start',
  stop: 'source:stop',
  speed: 'replay:speed',
  devices: 'devices:list',
  connect: 'source:connect',
  send: 'tx:send',
  saveFile: 'file:save',
  simState: 'sim:state',
  simCommand: 'sim:cmd',
  simExport: 'sim:export',
  simImport: 'sim:import'
} as const;
