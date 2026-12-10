import { expect, it } from 'vitest';
import { makeEquipment, makeSession, makeShot } from '../domain/fixtures';
import { emptyDataset } from '../domain/model';
import { clubReadinessView } from './readinessView';

it('displays the intent of each equipment population for a shared club label', () => {
  const session = makeSession();
  const first = makeEquipment({ name: 'Current 7 iron' });
  const second = makeEquipment({ name: 'Previous 7 iron', status: 'retired' });
  const full = makeShot({ sessionId: session.id, review: { intent: 'full' } });
  const partial = makeShot({
    sessionId: session.id,
    rowIndex: 2,
    review: { intent: 'partial' },
  });
  const unassigned = makeShot({ sessionId: session.id, rowIndex: 3 });
  const rows = clubReadinessView(
    {
      ...emptyDataset,
      sessions: [session],
      shots: [full, partial, unassigned],
      equipment: [first, second],
      equipmentAssignments: [
        {
          shotId: full.id,
          equipmentId: first.id,
          clubLabel: first.inrangeLabel,
        },
        {
          shotId: partial.id,
          equipmentId: second.id,
          clubLabel: second.inrangeLabel,
        },
      ],
    },
    [],
  );
  const details = (id: string) =>
    rows.find((row) => row.id === id)?.tiers['assessed-full'];
  expect(details(first.id)).toMatchObject({
    confirmed: 1,
    partial: 0,
    unknown: 0,
  });
  expect(details(second.id)).toMatchObject({
    confirmed: 0,
    partial: 1,
    unknown: 0,
  });
  expect(details('label:7i')).toMatchObject({
    confirmed: 0,
    partial: 0,
    unknown: 1,
    eligible: false,
  });
});
