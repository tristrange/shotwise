import { describe, expect, it, vi } from 'vitest';
import { makeSession, makeShot } from '../domain/fixtures';
import { emptyDataset } from '../domain/model';
import { proposeAutomaticGoals } from '../domain/adaptiveGoals';
import { AutomaticGoalConflict } from './contracts';
import { reconcileGoals } from './reconcileGoals';

const today = '2026-12-01';
function eligibleSnapshot() {
  const session = makeSession({ date: today });
  return {
    ...structuredClone(emptyDataset), version: 3, sessions: [session],
    shots: Array.from({ length: 10 }, (_, i) => makeShot({
      rowIndex: i + 1, sessionId: session.id, review: { intent: 'full', contact: 'typical' },
    })),
  };
}

describe('automatic goal reconciliation', () => {
  it('reloads a competing decision and treats the winning revision as complete', async () => {
    const initial = eligibleSnapshot();
    const events = proposeAutomaticGoals(initial, today);
    const winner = { ...initial, version: 4, automaticGoalHistory: events };
    const repository = {
      appendAutomaticGoals: vi.fn().mockRejectedValue(new AutomaticGoalConflict()),
      load: vi.fn().mockResolvedValue(winner),
    };
    expect(await reconcileGoals(repository, initial, 'owner', today, () => true))
      .toEqual({ data: winner, pending: false });
    expect(repository.appendAutomaticGoals).toHaveBeenCalledExactlyOnceWith(3, events, 'owner');
  });
  it('keeps the successfully loaded import available when maintenance fails', async () => {
    const initial = eligibleSnapshot();
    const repository = {
      appendAutomaticGoals: vi.fn().mockRejectedValue(new Error('offline')),
      load: vi.fn(),
    };
    expect(await reconcileGoals(repository, initial, 'owner', today, () => true))
      .toEqual({ data: initial, pending: true });
    expect(repository.load).not.toHaveBeenCalled();
  });
  it('drops work for a superseded load or a changed account', async () => {
    const repository = { appendAutomaticGoals: vi.fn(), load: vi.fn() };
    await reconcileGoals(repository, eligibleSnapshot(), 'owner', today, () => false);
    expect(repository.appendAutomaticGoals).not.toHaveBeenCalled();
    expect(repository.load).not.toHaveBeenCalled();
  });
});
