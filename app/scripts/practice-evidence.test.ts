import { expect, it } from 'vitest';
import { makeSession, makeShot } from '../src/domain/fixtures';
import { emptyDataset } from '../src/domain/model';
import { candidateEvidence } from './practice-evidence';

it('separates protocol, contact and extreme-shot sensitivity from measured gaps', () => {
  const session = makeSession();
  const shots = ['6i', '7i'].flatMap((recordedClub, i) =>
    Array.from({ length: 11 }, (_, row) =>
      makeShot({
        sessionId: session.id,
        recordedClub,
        rowIndex: i * 11 + row,
        review: { intent: 'full', contact: row ? 'typical' : 'mishit' },
        measurements: { flatCarryPremium: row ? 110 - 5 * i + row : 20 },
      }),
    ),
  );
  const read = () =>
    candidateEvidence(
      { ...emptyDataset, sessions: [session], shots },
      session.date,
    ).visits[0]!;
  expect(read().pairs).toEqual([
    { longer: '6i', shorter: '7i', gap: 5, potentialGap: 5, middleOverlapM: 0 },
  ]);
  expect(read().sets[0]).toMatchObject({
    n: 11,
    manualContact: 11,
    mishits: 1,
    unassessed: 0,
    withoutFlags: { n: 11 },
    withoutLow: { n: 10, median: 115.5 },
  });
  shots[0]!.measurements.target = 0;
  expect(read().pairs).toEqual([]);
  for (const s of shots.slice(0, 11)) s.measurements.target = 0;
  expect(read().pairs).toEqual([]);
  shots.forEach((s) => (s.measurements.target = null));
  shots[0]!.measurements.flatCarryPremium = 0;
  shots[1]!.review.intent = 'partial';
  expect(read().pairs).toEqual([]);
  expect(read().sets[0]).toMatchObject({ n: 9, missing: 1, p80: null });
});

it('keeps exact wedge targets and manual intent distinct, including unmeasured shots', () => {
  const session = makeSession();
  const shots = [null, 0, 90, 90, 89].map((target, i) =>
    makeShot({
      sessionId: session.id,
      recordedClub: 'SW',
      rowIndex: i,
      measurements: { target, flatCarryPremium: i ? 60 : null },
      review: { intent: i === 2 ? 'full' : 'partial' },
    }),
  );
  const visit = candidateEvidence(
    { ...emptyDataset, sessions: [session], shots },
    session.date,
  ).visits[0]!;
  expect(visit.wedges).toHaveLength(5);
  expect(visit.wedges[0]).toMatchObject({ total: 1, n: 0, median: null });
  expect(visit.sets).toEqual([]);
  expect(visit.attainment).toEqual([]);
});
