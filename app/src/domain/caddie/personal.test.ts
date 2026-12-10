import { expect, it } from 'vitest';
import { makeEquipment, makeSession, makeShot } from '../fixtures';
import { emptyDataset, type Shot } from '../model';
import { personalLandingModel, type VerifiedLanding } from './personal';

it('uses current physical equipment and authoritative reviews across comparable dates', () => {
  const equipment = makeEquipment({ inrangeLabel: '7i' });
  const old = makeEquipment({ inrangeLabel: '7i', status: 'retired' });
  const sessions = [
    makeSession({ date: '2026-10-10' }),
    makeSession({ date: '2026-10-11' }),
    makeSession({ date: '2026-10-12' }),
  ];
  const corrected = { kind: 'corrected', club: '7i' } as const;
  const shots = sessions.flatMap((session) =>
    Array.from({ length: 10 }, (_, i) =>
      makeShot({
        sessionId: session.id,
        rowIndex: i + 1,
        recordedClub: '6i',
        review: {
          intent: 'full',
          contact: i === 0 ? 'mishit' : 'typical',
          club: corrected,
        },
      }),
    ),
  );
  const seed = shots[0];
  if (!seed) throw new Error('Missing fixture');

  const extra: Shot[] = [
    makeShot({
      sessionId: seed.sessionId,
      review: {
        intent: 'full',
        exclusion: { kind: 'excluded', reason: 'Confirmed invalid reading' },
      },
    }),
    makeShot({ sessionId: seed.sessionId, review: { intent: 'partial' } }),
    makeShot({ sessionId: seed.sessionId, review: { intent: 'full' } }),
    makeShot({
      sessionId: seed.sessionId,
      review: { intent: 'full', club: { kind: 'corrected', club: '6i' } },
    }),
  ];
  const landings = new Map<string, VerifiedLanding>(
    [...shots, ...extra].map((s) => [
      s.id,
      {
        verified: true,
        protocolId: 'aimed-flat-range',
        basis: 'range-flat',
        forwardM: s.review.contact === 'mishit' ? 45 : 150,
        rightM: 0,
      },
    ]),
  );
  const data = {
    ...emptyDataset,
    sessions,
    shots: [...shots, ...extra],
    equipment: [equipment, old],
    equipmentAssignments: [
      ...shots.map((s) => ({
        shotId: s.id,
        equipmentId: equipment.id,
        clubLabel: '7i',
      })),
      ...extra.map((s, i) => ({
        shotId: s.id,
        equipmentId: i === 2 ? old.id : equipment.id,
        clubLabel: '7i',
      })),
    ],
  };
  const proposal = personalLandingModel({
    data,
    equipmentId: equipment.id,
    endpoints: landings,
    basis: 'range-flat',
    protocolId: 'aimed-flat-range',
    through: '2026-10-12',
  });
  expect(proposal).toMatchObject({
    kind: 'available',
    evidence: {
      paired: 30,
      excluded: 1,
      partial: 1,
      usedMishits: 3,
      qualifyingVisits: 3,
    },
  });
  expect(shots[0]?.recordedClub).toBe('6i');

  const incompatible = personalLandingModel({
    data,
    equipmentId: equipment.id,
    endpoints: landings,
    basis: 'premium-flat',
    protocolId: 'aimed-flat-range',
    through: '2026-10-12',
  });
  expect(incompatible).toMatchObject({
    kind: 'withheld',
    evidence: { incompatibleBasis: 30 },
  });
  expect(
    personalLandingModel({
      data,
      equipmentId: old.id,
      endpoints: landings,
      basis: 'range-flat',
      protocolId: 'aimed-flat-range',
      through: '2026-10-12',
    }),
  ).toMatchObject({ kind: 'withheld', evidence: { clubRows: 0 } });
  const missing = personalLandingModel({
    data,
    equipmentId: equipment.id,
    endpoints: new Map(),
    basis: 'range-flat',
    protocolId: 'aimed-flat-range',
    through: '2026-10-12',
  });
  expect(missing).toMatchObject({
    kind: 'withheld',
    evidence: { incompatibleBasis: 30 },
  });

  const sameDay = personalLandingModel({
    data: {
      ...data,
      sessions: sessions.map((session) => ({ ...session, date: '2026-10-12' })),
    },
    equipmentId: equipment.id,
    endpoints: landings,
    basis: 'range-flat',
    protocolId: 'aimed-flat-range',
    through: '2026-10-12',
  });
  expect(sameDay).toMatchObject({
    kind: 'withheld',
    evidence: { paired: 30, qualifyingVisits: 1 },
  });

  const dateWindow = personalLandingModel({
    data,
    equipmentId: equipment.id,
    endpoints: landings,
    basis: 'range-flat',
    protocolId: 'aimed-flat-range',
    from: '2026-10-11',
    through: '2026-10-12',
  });
  expect(dateWindow).toMatchObject({
    kind: 'withheld',
    evidence: { paired: 20, qualifyingVisits: 2 },
  });

  const archived = personalLandingModel({
    data: {
      ...data,
      sessions: sessions.map((session) => ({
        ...session,
        archived: session.date === '2026-10-10',
      })),
    },
    equipmentId: equipment.id,
    endpoints: landings,
    basis: 'range-flat',
    protocolId: 'aimed-flat-range',
    through: '2026-10-12',
  });
  expect(archived).toMatchObject({
    kind: 'withheld',
    evidence: { paired: 20, qualifyingVisits: 2 },
  });
});

it('rejects tentative endpoints, even structurally force-cast', () => {
  const equipment = makeEquipment({ inrangeLabel: '7i' });
  const session = makeSession({ date: '2026-10-10' });
  const shot = makeShot({ sessionId: session.id, review: { intent: 'full' } });
  const tentative = {
    tentative: true,
    basis: 'range',
    protocolId: 'inrange-radial-tentative',
    forwardM: 100,
    rightM: 1,
  } as unknown as VerifiedLanding;
  const data = {
    ...emptyDataset,
    sessions: [session],
    shots: [shot],
    equipment: [equipment],
    equipmentAssignments: [
      { shotId: shot.id, equipmentId: equipment.id, clubLabel: '7i' },
    ],
  };
  const endpoints = new Map<string, VerifiedLanding>([[shot.id, tentative]]);
  expect(() =>
    personalLandingModel({
      data,
      equipmentId: equipment.id,
      endpoints,
      basis: 'range',
      protocolId: 'inrange-radial-tentative',
      through: '2026-10-10',
    }),
  ).toThrow(RangeError);
});
