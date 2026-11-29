/**
 * Local loopback transport: single player.
 *
 * The client is its own authority. It keeps the command/snapshot protocol alive
 * so the shape of the code is already the multiplayer shape; swapping in a
 * Colyseus room means replacing this file, not the game.
 */

import type { Command, EntitySnapshot, Snapshot, Transport } from './transport.ts';

export const createLocalTransport = ({ localId = 'local-player' }: { localId?: string } = {}): Transport & { publish: (tick: number, entities: EntitySnapshot[]) => void } => {
  let handler: ((snapshot: Snapshot) => void) | null = null;
  let lastSeq = 0;

  return {
    connect: async () => {},

    sendCommand: (command: Command) => {
      lastSeq = command.seq;
    },

    onSnapshot: (callback: (snapshot: Snapshot) => void) => {
      handler = callback;
    },

    /**
     * Called by the game after each simulation tick. With a real server this
     * would arrive from the network instead.
     */
    publish: (tick: number, entities: EntitySnapshot[]) => {
      handler?.({ tick, ackSeq: lastSeq, entities });
    },

    describe: () => `local (${localId})`,
    disconnect: () => {
      handler = null;
    },
  };
};
