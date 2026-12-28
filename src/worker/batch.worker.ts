/// <reference lib="webworker" />

import type { GameData } from '../engine/types';
import { deriveSeed } from '../engine/prng';
import { simulateGame } from '../engine/simulator';
import { BatchAccumulator } from '../analytics/aggregator';
import type { BatchSummary } from '../analytics/aggregator';

export interface BatchWorkerRequest {
  type: 'run';
  runId: number;
  data: GameData;
  playerCount: number;
  gamesCount: number;
  baseSeed: string;
}

export type BatchWorkerResponse =
  | { type: 'progress'; runId: number; completed: number; total: number }
  | { type: 'done'; runId: number; summary: BatchSummary }
  | { type: 'error'; runId: number; message: string };

self.onmessage = (event: MessageEvent<BatchWorkerRequest>) => {
  const msg = event.data;
  if (msg.type !== 'run') return;

  try {
    const startTime = performance.now();
    const acc = new BatchAccumulator(msg.data, msg.playerCount, msg.baseSeed);
    const step = Math.max(25, Math.floor(msg.gamesCount / 40));

    for (let i = 0; i < msg.gamesCount; i++) {
      const result = simulateGame(msg.data, {
        playerCount: msg.playerCount,
        seed: deriveSeed(msg.baseSeed, i),
        enableLogs: false,
      });
      acc.addGame(result);

      if ((i + 1) % step === 0 || i + 1 === msg.gamesCount) {
        const progressMsg: BatchWorkerResponse = {
          type: 'progress',
          runId: msg.runId,
          completed: i + 1,
          total: msg.gamesCount,
        };
        self.postMessage(progressMsg);
      }
    }

    const durationMs = performance.now() - startTime;
    const summary = acc.finalize(durationMs);

    const doneMsg: BatchWorkerResponse = {
      type: 'done',
      runId: msg.runId,
      summary,
    };
    self.postMessage(doneMsg);
  } catch (err) {
    const errMsg: BatchWorkerResponse = {
      type: 'error',
      runId: msg.runId,
      message: err instanceof Error ? err.message : 'Error desconocido en Web Worker',
    };
    self.postMessage(errMsg);
  }
};
