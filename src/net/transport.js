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
 *
 * @typedef {object} Command
 * @property {number} seq
 * @property {number} forward -1..1
 * @property {number} strafe -1..1
 * @property {boolean} run
 * @property {boolean} jump
 *
 * @typedef {object} EntitySnapshot
 * @property {string} id
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} facing
 *
 * @typedef {object} Snapshot
 * @property {number} tick
 * @property {number} ackSeq last command the authority has applied
 * @property {EntitySnapshot[]} entities
 *
 * @typedef {object} Transport
 * @property {() => Promise<void>} connect
 * @property {(command: Command) => void} sendCommand
 * @property {(handler: (snapshot: Snapshot) => void) => void} onSnapshot
 * @property {() => string} describe
 * @property {() => void} disconnect
 */

export const TRANSPORT_KINDS = {
  LOCAL: 'local',
  /** Reserved: Colyseus room over WebSocket. */
  COLYSEUS: 'colyseus',
};
