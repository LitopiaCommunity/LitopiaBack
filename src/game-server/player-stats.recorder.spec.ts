import { Logger } from '@nestjs/common';
import { PlayerStatsRecorder } from './player-stats.recorder';
import { PlayerSnapshot, PlayerStatsStore } from './player-stats.store';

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

  const snapshot = (
    uuid: string,
    blocksMined: number,
    world = 'w',
  ): PlayerSnapshot => ({
    uuid,
    name: uuid,
    world,
    at: new Date(blocksMined),
    stats: {},
    totals: { distanceCm: 0, blocksMined, playTimeTicks: 0 },
  });

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    written = [];
    databaseDown = false;
    recorder = new PlayerStatsRecorder({
      saveSnapshot: ({ uuid, world, totals }: PlayerSnapshot) =>
        write(`${world} ${uuid} ${totals.blocksMined}`),
      recordActivity: (uuid: string, at: Date) =>
        write(`activity ${uuid} ${at.getTime()}`),
    } as unknown as PlayerStatsStore);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('writes the live values once per flush, the last ones, without any activity', async () => {
    recorder.recordLive(snapshot('a', 1));
    recorder.recordLive(snapshot('a', 2));
    recorder.recordLive(snapshot('b', 7));
    recorder.recordLive(snapshot('a', 3));
    expect(written).toEqual([]);

    await recorder.flush();
    await recorder.flush();

    expect(written).toEqual(['w a 3', 'w b 7']);
  });

  it('writes a visit at once, and lets the other players wait', async () => {
    recorder.recordLive(snapshot('a', 1));
    recorder.recordLive(snapshot('b', 7));
    recorder.recordVisit(snapshot('a', 2));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(written).toEqual(['w a 2', 'activity a 2']);

    await recorder.flush();
    expect(written.slice(2)).toEqual(['w b 7']);
  });

  it('keeps the values of each world', async () => {
    recorder.recordLive(snapshot('a', 5, 'old'));
    recorder.recordLive(snapshot('a', 1, 'new'));

    await recorder.flush();

    expect(written).toEqual(['old a 5', 'new a 1']);
  });

  it('keeps what could not be written, with the activity of the visit', async () => {
    databaseDown = true;
    recorder.recordVisit(snapshot('a', 1));
    await recorder.flush();
    recorder.recordLive(snapshot('a', 2));
    recorder.recordLive(snapshot('b', 5));
    await recorder.flush();
    expect(written).toEqual([]);

    databaseDown = false;
    await recorder.flush();
    await recorder.flush();

    expect(written).toEqual(['w a 2', 'activity a 1', 'w b 5']);
  });

  it('writes what is waiting when the API stops', async () => {
    recorder.recordLive(snapshot('a', 4));

    await recorder.onModuleDestroy();

    expect(written).toEqual(['w a 4']);
  });
});
