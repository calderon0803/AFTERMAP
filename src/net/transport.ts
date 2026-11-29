/**
 * Transport boundary (layer 4), the seam reserved for multiplayer.
 *
 * Nothing in the game talks to a socket. It talks to a Transport, and today the
 * only implementation is a local loopback. When Colyseus arrives, it becomes a
 * second implementation of this same interface and gameplay code does not change.
 *
 * What already holds for the future:
 *   - the simulation runs on a fixed step (SIMULATION.FIXED_STEP),
 *   - every input is a numbered command, so the server can acknowledge a `seq`
 *     and the client can replay the commands after it (prediction),
 *   - snapshots are plain data: no Three.js objects cross this line.
 */

export type Command = {
  seq: number;
  /** -1..1 */
  forward: number;
  /** -1..1 */
  strafe: number;
  run: boolean;
  jump: boolean;
};

export type EntitySnapshot = {
  id: string;
  x: number;
  y: number;
  z: number;
  facing: number;
};

export type Snapshot = {
  tick: number;
  /** Last command the authority has applied. */
  ackSeq: number;
  entities: EntitySnapshot[];
};

export type Transport = {
  connect: () => Promise<void>;
  sendCommand: (command: Command) => void;
  onSnapshot: (handler: (snapshot: Snapshot) => void) => void;
  describe: () => string;
  disconnect: () => void;
};

export const TRANSPORT_KINDS = {
  LOCAL: 'local',
  /** Reserved: Colyseus room over WebSocket. */
  COLYSEUS: 'colyseus',
};
