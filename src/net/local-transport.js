/**
 * Local loopback transport: single player.
 *
 * The client is its own authority. It keeps the command/snapshot protocol alive
 * so the shape of the code is already the multiplayer shape; swapping in a
 * Colyseus room means replacing this file, not the game.
 *
 * @typedef {import('./transport.js').Command} Command
 * @typedef {import('./transport.js').Snapshot} Snapshot
 */

/**
 * @param {{ localId?: string }} [options]
 * @returns {import('./transport.js').Transport & { publish: (tick: number, entities: any[]) => void }}
 */
export const createLocalTransport = ({ localId = 'local-player' } = {}) => {
  /** @type {((snapshot: Snapshot) => void) | null} */
  let handler = null;
  let lastSeq = 0;

  return {
    connect: async () => {},

    /** @param {Command} command */
    sendCommand: (command) => {
      lastSeq = command.seq;
    },

    /** @param {(snapshot: Snapshot) => void} callback */
    onSnapshot: (callback) => {
      handler = callback;
    },

    /**
     * Called by the game after each simulation tick. With a real server this
     * would arrive from the network instead.
     * @param {number} tick
     * @param {import('./transport.js').EntitySnapshot[]} entities
     */
    publish: (tick, entities) => {
      handler?.({ tick, ackSeq: lastSeq, entities });
    },

    describe: () => `local (${localId})`,
    disconnect: () => {
      handler = null;
    },
  };
};
