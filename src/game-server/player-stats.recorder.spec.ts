import { Logger } from '@nestjs/common';
import { PlayerStatsRecorder } from './player-stats.recorder';
import {
  PlayerSnapshot,
  PlayerStatsStore,
  PlayerTotals,
} from './player-stats.store';

describe('PlayerStatsRecorder', () => {
  let written: string[];
  let databaseDown: boolean;
  let recorder: PlayerStatsRecorder;

  const write = async (label: string) => {
    await new Promise((resolve) => setTimeout(resolve, 1));
    if (databaseDown) {
      throw new Error('database down');
    }
    written.push(label);
  };
  const label = (value: PlayerSnapshot | PlayerTotals) =>
    `${value.uuid} ${value.totals.blocksMined}`;

  const totals = (uuid: string, blocksMined: number): PlayerTotals => ({
    uuid,
    world: 'w',
    at: new Date(),
    totals: { distanceCm: 0, blocksMined, playTimeTicks: 0 },
  });
  const snapshot = (uuid: string, blocksMined: number): PlayerSnapshot => ({
    ...totals(uuid, blocksMined),
    name: uuid,
    stats: {},
  });

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    written = [];
    databaseDown = false;
    recorder = new PlayerStatsRecorder({
      saveSnapshot: (value: PlayerSnapshot) => write(`full ${label(value)}`),
      saveTotals: (value: PlayerTotals) => write(`totals ${label(value)}`),
      recordActivity: (uuid: string) => write(`activity ${uuid}`),
    } as unknown as PlayerStatsStore);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('writes the live totals once per flush, with the last value', async () => {
    recorder.recordTotals(totals('a', 1));
    recorder.recordTotals(totals('a', 2));
    recorder.recordTotals(totals('b', 7));
    recorder.recordTotals(totals('a', 3));
    expect(written).toEqual([]);

    await recorder.flush();
    await recorder.flush();

    expect(written).toEqual(['totals a 3', 'totals b 7']);
  });

  it('writes full statistics at once and drops the older totals', async () => {
    recorder.recordTotals(totals('a', 1));
    recorder.recordSnapshot(snapshot('a', 2));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(written).toEqual(['full a 2', 'activity a']);

    await recorder.flush();
    expect(written).toHaveLength(2);
  });

  it('keeps what could not be written for the next flush', async () => {
    databaseDown = true;
    recorder.recordSnapshot(snapshot('a', 1));
    recorder.recordTotals(totals('a', 2));
    recorder.recordTotals(totals('b', 5));
    await recorder.flush();
    expect(written).toEqual([]);

    databaseDown = false;
    await recorder.flush();

    // Full statistics first: they are older than the totals of the same player
    expect(written).toEqual([
      'full a 1',
      'activity a',
      'totals a 2',
      'totals b 5',
    ]);
  });

  it('writes what is waiting when the API stops', async () => {
    recorder.recordTotals(totals('a', 4));

    await recorder.onModuleDestroy();

    expect(written).toEqual(['totals a 4']);
  });
});
