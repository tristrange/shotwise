import { describe, expect, it } from 'vitest';
import {
  automaticGoalForShots,
  equipmentIdentityForShots,
  historicalAutomaticGoal,
  proposeAutomaticGoals,
} from './adaptiveGoals';
import { makeEquipment, makeSession, makeShot } from './fixtures';
import { emptyDataset, type Dataset, type Session } from './model';

const today = '2026-12-01';
function visit(
  data: Dataset,
  date: string,
  value: number,
  count = 10,
  time: string | null = null,
): Session {
  const session = makeSession({ date, time });
  data.sessions.push(session);
  for (let i = 0; i < count; i++)
    data.shots.push(
      makeShot({
        sessionId: session.id,
        rowIndex: i + 1,
        measurements: { flatCarryPremium: value },
        review: { intent: 'full', contact: 'typical' },
      }),
    );
  return session;
}
function accept(data: Dataset) {
  const events = proposeAutomaticGoals(data, today);
  data.automaticGoalHistory.push(...events);
  return events;
}
function dataset() {
  return structuredClone(emptyDataset);
}

describe('automatic goals', () => {
  it('initializes at 10 measurements and freezes on establishment', () => {
    const data = dataset();
    visit(data, '2026-01-01', 100, 9);
    expect(accept(data)).toEqual([]);
    visit(data, '2026-01-02', 120, 1);
    const [initial] = accept(data);
    expect(initial).toMatchObject({
      valueM: 102,
      status: 'provisional',
      reason: 'initial',
    });
    expect(accept(data)).toEqual([]);
    visit(data, '2026-01-03', 140, 10);
    const [established] = accept(data);
    expect(established).toMatchObject({
      valueM: 102,
      status: 'established',
      reason: 'established',
      revision: 2,
    });
    expect(accept(data)).toEqual([]);
  });
  it('uses the latest three qualifying visits, consumes evidence and never lowers goals', () => {
    const data = dataset();
    visit(data, '2026-01-01', 130);
    visit(data, '2026-01-02', 130);
    expect(accept(data)[0]).toMatchObject({
      valueM: 130,
      status: 'established',
    });
    visit(data, '2026-01-03', 80);
    visit(data, '2026-01-04', 80);
    visit(data, '2026-01-05', 150);
    expect(accept(data)).toEqual([]);
    visit(data, '2026-01-06', 134);
    visit(data, '2026-01-07', 135);
    visit(data, '2026-01-08', 136);
    expect(accept(data)[0]).toMatchObject({
      valueM: 135,
      reason: 'increase',
      revision: 2,
    });
    expect(accept(data)).toEqual([]);
    visit(data, '2025-12-31', 300, 30);
    expect(accept(data)).toEqual([]);
  });
  it('withholds an ambiguous cutoff and consumes an untimed latest day conservatively', () => {
    const data = dataset();
    visit(data, '2026-01-01', 100);
    visit(data, '2026-01-02', 100);
    accept(data);
    visit(data, '2026-01-03', 120);
    visit(data, '2026-01-03', 120, 10, '12:00');
    visit(data, '2026-01-04', 120);
    visit(data, '2026-01-05', 120);
    expect(accept(data)).toEqual([]);
    visit(data, '2026-01-06', 120);
    expect(accept(data)[0]).toMatchObject({
      valueM: 120,
      boundary: { date: '2026-01-06', time: null },
    });
    visit(data, '2026-01-06', 150, 10, '18:00');
    expect(accept(data)).toEqual([]);
  });
  it('tracks separate equipment and labels incomplete and conflicting populations', () => {
    const data = dataset();
    const session = visit(data, '2026-01-01', 100, 30);
    const first = makeEquipment();
    const second = makeEquipment();
    data.equipment.push(first, second);
    for (const [i, shot] of data.shots.entries())
      if (i < 20)
        data.equipmentAssignments.push({
          shotId: shot.id,
          equipmentId: i < 10 ? first.id : second.id,
          clubLabel: '7i',
        });
    expect(accept(data)).toHaveLength(3);
    expect(automaticGoalForShots(data, '7i', data.shots)).toMatchObject({
      reason: 'mixed-equipment',
    });
    expect(
      automaticGoalForShots(
        data,
        '7i',
        data.shots.slice(0, 10).concat(data.shots.slice(20)),
      ),
    ).toMatchObject({ reason: 'partial-equipment' });
    expect(equipmentIdentityForShots(data, data.shots.slice(0, 10))).toEqual({
      kind: 'verified',
      equipmentId: first.id,
    });
    expect(
      automaticGoalForShots(data, '7i', data.shots.slice(0, 10)),
    ).toMatchObject({
      goal: { equipmentId: first.id },
      overlap: 'self-referenced',
    });
    expect(
      automaticGoalForShots(data, '7i', data.shots.slice(0, 5)),
    ).toMatchObject({ overlap: 'partial' });
    expect(
      historicalAutomaticGoal(data, '7i', data.shots.slice(0, 10), session),
    ).toBeNull();
  });
});
