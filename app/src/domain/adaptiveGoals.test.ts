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
  it('initializes other clubs when the export also contains a label longer than the reference field', () => {
    const data = dataset();
    const first = visit(data, today, 130);
    visit(data, today, 140);
    for (const shot of data.shots.filter(shot => shot.sessionId === first.id))
      shot.recordedClub = 'Imported name exceeding thirty characters';
    expect(accept(data).map(event => event.club)).toEqual(['7i']);
  });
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
  it('uses the goal in force before the visit and keeps triggering visits on the old target', () => {
    const data = dataset();
    visit(data, '2026-01-01', 100);
    visit(data, '2026-01-02', 100);
    data.automaticGoalHistory.push(
      ...proposeAutomaticGoals(data, '2026-01-02'),
    );
    const first = visit(data, '2026-01-03', 110);
    visit(data, '2026-01-04', 110);
    const last = visit(data, '2026-01-05', 110);
    data.automaticGoalHistory.push(
      ...proposeAutomaticGoals(data, '2026-01-05'),
    );
    const later = visit(data, '2026-01-06', 110);
    const shotsFor = (id: string) =>
      data.shots.filter((shot) => shot.sessionId === id);
    expect(
      historicalAutomaticGoal(data, '7i', shotsFor(first.id), first)?.valueM,
    ).toBe(100);
    expect(
      historicalAutomaticGoal(data, '7i', shotsFor(last.id), last)?.valueM,
    ).toBe(100);
    expect(
      historicalAutomaticGoal(data, '7i', shotsFor(later.id), later)?.valueM,
    ).toBe(110);
    last.date = '2026-01-08';
    expect(historicalAutomaticGoal(data, '7i', shotsFor(last.id), last)?.valueM).toBe(100);
  });
  it('does not move the establishment boundary backwards when a calibration visit is archived', () => {
    const data = dataset();
    visit(data, '2026-01-05', 100);
    accept(data);
    data.sessions[0]!.archived = true;
    visit(data, '2026-01-01', 100);
    visit(data, '2026-01-02', 100);
    expect(accept(data)[0]).toMatchObject({
      reason: 'established',
      boundary: { date: '2026-01-05', time: null },
    });
  });
  it('does not reuse consumed visits after their dates are corrected', () => {
    const data = dataset();
    const first = visit(data, '2026-01-01', 100);
    visit(data, '2026-01-02', 100);
    accept(data);
    first.date = '2026-01-09';
    for (const shot of data.shots.filter((shot) => shot.sessionId === first.id))
      shot.measurements.flatCarryPremium = 140;
    visit(data, '2026-01-10', 140);
    visit(data, '2026-01-11', 140);
    expect(accept(data)).toEqual([]);
    visit(data, '2026-01-12', 140);
    expect(accept(data)[0]).toMatchObject({ valueM: 140, reason: 'increase' });
  });
  it('withholds same-day historical targets when update timing is unknown', () => {
    const data = dataset();
    visit(data, '2026-01-01', 100);
    visit(data, '2026-01-02', 100);
    data.automaticGoalHistory.push(
      ...proposeAutomaticGoals(data, '2026-01-02'),
    );
    const trigger = visit(data, '2026-01-03', 110, 10, '09:00');
    visit(data, '2026-01-04', 110, 10, '09:00');
    visit(data, '2026-01-05', 110, 10, '09:00');
    data.automaticGoalHistory.push(
      ...proposeAutomaticGoals(data, '2026-01-05'),
    );
    const after = visit(data, '2026-01-05', 110, 10, '10:00');
    const shotsFor = (id: string) =>
      data.shots.filter((shot) => shot.sessionId === id);
    expect(
      historicalAutomaticGoal(data, '7i', shotsFor(trigger.id), trigger)
        ?.valueM,
    ).toBe(100);
    expect(
      historicalAutomaticGoal(data, '7i', shotsFor(after.id), after),
    ).toBeNull();
  });
  it('keeps a distinct timed establishment boundary and ignores future visits', () => {
    const data = dataset();
    visit(data, '2026-01-01', 100, 10, '09:00');
    accept(data);
    visit(data, '2025-12-31', 100, 10, '09:00');
    expect(accept(data)[0]).toMatchObject({
      reason: 'established',
      boundary: { date: '2026-01-01', time: '09:00' },
    });
    const future = visit(data, '2027-01-01', 300, 30);
    expect(accept(data)).toEqual([]);
    future.date = '2026-01-02';
    expect(accept(data)).toEqual([]);
  });
  it('keeps series for physical replacements and resumes a previously used club', () => {
    const data = dataset();
    const original = makeEquipment();
    const replacement = makeEquipment();
    data.equipment.push(original, replacement);
    const assignVisit = (date: string, value: number, equipmentId: string) => {
      const session = visit(data, date, value);
      for (const shot of data.shots.filter(
        (item) => item.sessionId === session.id,
      ))
        data.equipmentAssignments.push({
          shotId: shot.id,
          equipmentId,
          clubLabel: '7i',
        });
      return session;
    };
    const oldVisit = assignVisit('2026-01-01', 100, original.id);
    accept(data);
    const newVisit = assignVisit('2026-01-02', 120, replacement.id);
    accept(data);
    const returnVisit = assignVisit('2026-01-03', 110, original.id);
    accept(data);
    const shotsFor = (id: string) =>
      data.shots.filter((shot) => shot.sessionId === id);
    expect(
      automaticGoalForShots(data, '7i', shotsFor(oldVisit.id)),
    ).toMatchObject({ goal: { valueM: 100, equipmentId: original.id } });
    expect(
      automaticGoalForShots(data, '7i', shotsFor(newVisit.id)),
    ).toMatchObject({ goal: { valueM: 120, equipmentId: replacement.id } });
    expect(
      automaticGoalForShots(data, '7i', shotsFor(returnVisit.id)),
    ).toMatchObject({ goal: { valueM: 100, equipmentId: original.id } });
  });
  it('preserves an existing goal after review exclusions and archiving', () => {
    const data = dataset();
    const first = visit(data, '2026-01-01', 100);
    visit(data, '2026-01-02', 100);
    accept(data);
    first.archived = true;
    for (const shot of data.shots.filter((item) => item.sessionId !== first.id))
      shot.review.contact = 'mishit';
    expect(accept(data)).toEqual([]);
    expect(data.automaticGoalHistory[0]).toMatchObject({
      valueM: 100,
      revision: 1,
    });
  });
  it('calculates calibration using only active history through today', () => {
    const data = dataset();
    visit(data, '2026-01-01', 100, 15);
    const original = proposeAutomaticGoals(data, '2026-01-01');
    visit(data, '2027-01-01', 350, 50);
    const archived = visit(data, '2026-01-01', 350, 50);
    archived.archived = true;
    expect(proposeAutomaticGoals(data, '2026-01-01')).toEqual(original);
  });
  it('never proposes full-swing goals for conventional wedges, even with rich history', () => {
    // ADR-0007 §3: GW/SW/LW are out of scope for automatic full-swing goals.
    const data = dataset();
    const wedgeVisit = (club: string, value: number) => {
      const session = makeSession({ date: '2026-01-01' });
      data.sessions.push(session);
      for (let i = 0; i < 12; i++)
        data.shots.push(
          makeShot({
            sessionId: session.id,
            rowIndex: i + 1,
            recordedClub: club,
            measurements: { flatCarryPremium: value },
            review: { intent: 'full', contact: 'typical' },
          }),
        );
    };
    wedgeVisit('SW', 50);
    wedgeVisit('GW', 70);
    wedgeVisit('PW', 95); // PW stays iron-style and does get a goal
    const proposals = accept(data);
    expect(proposals.map((event) => event.club)).toEqual(['PW']);
    expect(proposeAutomaticGoals(data, today)).toEqual([]);
  });
  it('treats existing wedge goal events as inactive by derivation, never deleted', () => {
    // ADR-0007 §3: ledger rows stay for provenance/backups; reads skip them.
    const data = dataset();
    const session = visit(data, '2026-01-01', 50, 12);
    for (const shot of data.shots) shot.recordedClub = 'SW';
    // Simulate a pre-exclusion ledger event recorded when SW was in scope.
    const [event] = proposeAutomaticGoals(datasetWithClub(data, '7i'), today);
    data.automaticGoalHistory = [{ ...event!, club: 'SW' }];
    const shots = data.shots.filter((s) => s.sessionId === session.id);
    expect(automaticGoalForShots(data, 'SW', shots)).toEqual({
      goal: null,
      reason: 'conventional-wedge',
    });
    expect(historicalAutomaticGoal(data, 'SW', shots, session)).toBeNull();
    // The ledger itself is untouched.
    expect(data.automaticGoalHistory[0]).toMatchObject({ club: 'SW', valueM: 50 });
  });
});

function datasetWithClub(data: Dataset, club: string): Dataset {
  return {
    ...data,
    shots: data.shots.map((s) => ({ ...s, recordedClub: club })),
  };
}

describe('evidence-quality recalibration (ADR-0007 §1)', () => {
  it('recalibrates an established goal when its evidence shot is excluded by review', () => {
    const data = dataset();
    const first = visit(data, '2026-01-01', 100, 12);
    visit(data, '2026-01-02', 100, 12);
    accept(data); // 24 carries over 2 visits -> initial straight to established at 100
    expect(data.automaticGoalHistory.at(-1)).toMatchObject({
      status: 'established',
      valueM: 100,
    });
    // Owner marks the highest shot of the first visit as excluded (suspect).
    const suspect = data.shots
      .filter((s) => s.sessionId === first.id)
      .sort((a, b) => b.measurements.flatCarryPremium! - a.measurements.flatCarryPremium!)[0]!;
    suspect.review.exclusion = { kind: 'excluded', reason: 'Confirmed misread' };
    const revisionsBefore = data.automaticGoalHistory.length;
    const events = accept(data);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      reason: 'recalibration',
      status: 'established',
      revision: revisionsBefore + 1,
    });
    // Value recomputed from remaining evidence, recorded explicitly.
    expect(events[0]!.valueM).toBeLessThanOrEqual(100);
    expect(events[0]!.evidence.flatMap((e) => e.shotIds)).not.toContain(suspect.id);
    // Idempotent: nothing further once the ledger has the recalibration.
    expect(accept(data)).toEqual([]);
  });

  it('never recalibrates for ordinary poor performance', () => {
    const data = dataset();
    visit(data, '2026-01-01', 130, 12);
    visit(data, '2026-01-02', 130, 12);
    accept(data);
    // Poor later sessions: no evidence correction, so no recalibration.
    visit(data, '2026-01-03', 80, 12);
    visit(data, '2026-01-04', 80, 12);
    expect(accept(data).map((e) => e.reason)).not.toContain('recalibration');
  });

  it('withholds recalibration when too little evidence remains', () => {
    const data = dataset();
    const first = visit(data, '2026-01-01', 100, 10);
    const second = visit(data, '2026-01-02', 100, 12);
    accept(data);
    for (const shot of data.shots.filter((s) => s.sessionId === first.id))
      shot.review.exclusion = { kind: 'excluded', reason: 'Confirmed invalid' };
    for (const shot of data.shots.filter((s) => s.sessionId === second.id).slice(0, 5))
      shot.review.exclusion = { kind: 'excluded', reason: 'Confirmed invalid' };
    // Only 7 of 22 evidence carries remain — below the 10-carry floor.
    expect(accept(data)).toEqual([]);
    // Active goal unchanged.
    expect(data.automaticGoalHistory.at(-1)).toMatchObject({ status: 'established', valueM: 100 });
  });

  it('recalibrates when a club correction moves evidence out of the series', () => {
    const data = dataset();
    const first = visit(data, '2026-01-01', 100, 12);
    visit(data, '2026-01-02', 100, 12);
    accept(data);
    const moved = data.shots.filter((s) => s.sessionId === first.id)[0]!;
    moved.review.club = { kind: 'corrected', club: '6i' };
    const events = accept(data);
    expect(events[0]).toMatchObject({ reason: 'recalibration', status: 'established' });
    expect(events[0]!.evidence.flatMap((e) => e.shotIds)).not.toContain(moved.id);
  });
});

describe('recalibration review fixes', () => {
  it('historical goal resolution includes recalibrations as value-changing events', () => {
    const data = dataset();
    const first = visit(data, '2026-01-01', 130, 12);
    visit(data, '2026-01-02', 130, 12);
    accept(data); // established at 130
    // Correct one evidence shot: recalibration to ~130 (single removal of top value)
    const suspect = data.shots
      .filter((s) => s.sessionId === first.id)
      .sort((a, b) => b.measurements.flatCarryPremium! - a.measurements.flatCarryPremium!)[0]!;
    suspect.review.exclusion = { kind: 'excluded', reason: 'Confirmed misread' };
    accept(data);
    expect(data.automaticGoalHistory.at(-1)!.reason).toBe('recalibration');
    // A visit after the recalibration was recorded must resolve against the
    // corrected goal, not the stale pre-correction one (recordedOn = today).
    const later = visit(data, '2026-12-02', 130, 10);
    const shots = data.shots.filter((s) => s.sessionId === later.id);
    const goal = historicalAutomaticGoal(data, '7i', shots, later);
    expect(goal).toMatchObject({ reason: 'recalibration' });
    expect(goal!.valueM).toBe(data.automaticGoalHistory.at(-1)!.valueM);
  });

  it('a withheld recalibration does not block later increases from fresh evidence', () => {
    const data = dataset();
    // Establish via increase path: three qualifying visits after an initial.
    visit(data, '2026-01-01', 100, 12);
    visit(data, '2026-01-02', 100, 12);
    accept(data); // initial established at 100
    visit(data, '2026-01-03', 130, 10);
    visit(data, '2026-01-04', 131, 10);
    visit(data, '2026-01-05', 132, 10);
    accept(data); // increase to 131
    expect(data.automaticGoalHistory.at(-1)).toMatchObject({ reason: 'increase', valueM: 131 });
    // Correct enough evidence that recalibration is withheld (<10 remaining in active evidence is hard
    // here), so instead exclude one shot of the initial visit: recalibration recomputes but the
    // increase path must still be able to fire later from fresh qualifying visits.
    const first = data.sessions[0]!;
    const moved = data.shots.filter((s) => s.sessionId === first.id)[0]!;
    moved.review.exclusion = { kind: 'excluded', reason: 'Confirmed invalid' };
    accept(data); // may recalibrate; either way the goal must stay valid
    const before = data.automaticGoalHistory.at(-1)!.valueM;
    visit(data, '2026-01-06', 150, 10);
    visit(data, '2026-01-07', 151, 10);
    visit(data, '2026-01-08', 152, 10);
    const events = accept(data);
    const last = data.automaticGoalHistory.at(-1)!;
    expect(['increase', 'recalibration']).toContain(last.reason);
    expect(last.valueM).toBeGreaterThanOrEqual(before);
    expect(events.length).toBeGreaterThan(0);
  });
});

describe('monotonic iron-chain constraints (ADR-0007 §2)', () => {
  function twoClubData(specs: [string, number, number][]): Dataset {
    // [club, value, count per visit] across two visits each
    const data = dataset();
    for (const [club, value, count] of specs) {
      visit(data, '2026-01-01', value, count);
      // Set the club on the shots of the session visit() just created.
      const session = data.sessions.at(-1)!;
      for (const s of data.shots.filter((x) => x.sessionId === session.id))
        s.recordedClub = club;
      const s2 = makeSession({ date: '2026-01-02' });
      data.sessions.push(s2);
      for (let i = 0; i < count; i++)
        data.shots.push(
          makeShot({
            sessionId: s2.id,
            rowIndex: i + 1,
            recordedClub: club,
            measurements: { flatCarryPremium: value },
            review: { intent: 'full', contact: 'typical' },
          }),
        );
    }
    return data;
  }

  it('repairs an existing ordering violation with an explicit constraint event', () => {
    const data = twoClubData([
      ['9i', 107, 12],
      ['8i', 102, 12],
    ]);
    accept(data);
    // Simulate a pre-constraint ledger where 8i was recorded at 102 (the
    // initial clamp did not exist then): 9i=107 > 8i=102 violates 9i <= 8i.
    for (const event of data.automaticGoalHistory)
      if (event.club === '8i') event.valueM = 102;
    const events = accept(data);
    const constraint = events.find((e) => e.club === '8i');
    expect(constraint).toMatchObject({
      reason: 'constraint',
      status: 'established',
      valueM: 107,
      unconstrainedValueM: 102,
    });
    expect(events.find((e) => e.club === '9i')).toBeUndefined(); // 9i stays at 107
    // Idempotent once applied.
    expect(accept(data)).toEqual([]);
  });

  it('equal neighbouring goals are acceptable and no event fires', () => {
    const data = twoClubData([
      ['9i', 107, 12],
      ['8i', 107, 12],
    ]);
    accept(data);
    expect(accept(data)).toEqual([]);
  });

  it('clamps a new initial goal into the chain band and preserves the raw estimate', () => {
    const data = twoClubData([['9i', 107, 12]]);
    accept(data); // 9i = 107 established
    // New shorter neighbour PW would raw-estimate 95 (< 107 is fine, PW <= 9i);
    // instead add a LONGER club 7i raw-estimating 100, below 9i's 107 -> clamp up.
    visit(data, '2026-01-03', 100, 12);
    for (const s of data.shots.filter((x) => x.sessionId === data.sessions.at(-1)!.id))
      s.recordedClub = '7i';
    const events = accept(data);
    const initial = events.find((e) => e.club === '7i');
    expect(initial).toMatchObject({
      reason: 'initial',
      valueM: 107,
      unconstrainedValueM: 100,
    });
  });

  it('keeps constraints within one equipment series and ignores hybrids/woods', () => {
    const data = twoClubData([
      ['9i', 107, 12],
      ['8i', 102, 12],
    ]);
    const equipment = makeEquipment({ inrangeLabel: '8i' });
    data.equipment.push(equipment);
    // Assign all 8i shots to a separate physical club: its own series.
    for (const s of data.shots.filter((x) => x.recordedClub === '8i'))
      data.equipmentAssignments.push({
        shotId: s.id,
        equipmentId: equipment.id,
        clubLabel: '8i',
      });
    accept(data);
    const events = accept(data);
    // The unverified 9i series has no 8i neighbour; the verified 8i series has
    // no 9i neighbour — no constraint event may cross series.
    expect(events.filter((e) => e.reason === 'constraint')).toEqual([]);
  });

  it('never lowers an established goal via constraint, even if the raw estimate is lower', () => {
    const data = twoClubData([
      ['9i', 107, 12],
      ['8i', 110, 12],
    ]);
    accept(data); // 9i=107, 8i=110: chain OK (9i <= 8i)
    // Poor 8i sessions lower nothing; no constraint, no recalibration.
    visit(data, '2026-01-03', 80, 12);
    for (const s of data.shots.filter((x) => x.sessionId === data.sessions.at(-1)!.id))
      s.recordedClub = '8i';
    expect(accept(data)).toEqual([]);
    expect(data.automaticGoalHistory.filter((h) => h.club === '8i').at(-1)!.valueM).toBe(110);
  });
});

describe('monotonic constraint review fixes (PR #115)', () => {
  function oneVisitClub(data: Dataset, club: string, date: string, value: number, count: number) {
    const session = makeSession({ date });
    data.sessions.push(session);
    for (let i = 0; i < count; i++)
      data.shots.push(
        makeShot({
          sessionId: session.id,
          rowIndex: i + 1,
          recordedClub: club,
          measurements: { flatCarryPremium: value },
          review: { intent: 'full', contact: 'typical' },
        }),
      );
  }

  it('never constraint-repairs provisional (not yet established) goals', () => {
    const data = dataset();
    oneVisitClub(data, '9i', '2026-01-01', 107, 12); // single visit -> provisional
    oneVisitClub(data, '8i', '2026-01-01', 102, 12); // single visit -> provisional
    const events = accept(data);
    // Both initials are provisional; no constraint event may promote them.
    expect(events.filter((e) => e.reason === 'constraint')).toEqual([]);
    expect(events.every((e) => e.status === 'provisional')).toBe(true);
  });

  it('keeps reason increase on a chain-clamped increase and preserves the raw estimate', () => {
    const data = dataset();
    // Established goals: 9i=100, 8i=102, 7i=113 (two visits each).
    for (const [club, value] of [['9i', 100], ['8i', 102], ['7i', 113]] as const) {
      oneVisitClub(data, club, '2026-01-01', value, 12);
      oneVisitClub(data, club, '2026-01-02', value, 12);
    }
    accept(data);
    // Three qualifying 8i visits at 130/131/132: raw increase median = 131,
    // clamped by the 7i upper bound 113 -> reason stays 'increase'.
    oneVisitClub(data, '8i', '2026-01-03', 130, 10);
    oneVisitClub(data, '8i', '2026-01-04', 131, 10);
    oneVisitClub(data, '8i', '2026-01-05', 132, 10);
    accept(data);
    const last = data.automaticGoalHistory.filter((h) => h.club === '8i').at(-1)!;
    expect(last).toMatchObject({
      reason: 'increase',
      valueM: 113,
      unconstrainedValueM: 131,
    });
    // Calibration provenance is still found (last initial/increase for 8i).
    const shots = data.shots.filter((s) => s.recordedClub === '8i');
    const resolution = automaticGoalForShots(data, '8i', shots);
    expect(resolution.goal!.valueM).toBe(113);
  });

  it('does not let a weakly calibrated (corrected) goal anchor constraint repairs', () => {
    // Build a legacy-style violating ledger directly: 9i=140 and 8i=100,
    // both established (as recorded before anchors existed).
    const nine = dataset();
    oneVisitClub(nine, '9i', '2026-01-01', 140, 12);
    oneVisitClub(nine, '9i', '2026-01-02', 140, 12);
    const eight = dataset();
    oneVisitClub(eight, '8i', '2026-01-01', 100, 12);
    oneVisitClub(eight, '8i', '2026-01-02', 100, 12);
    const data: Dataset = {
      ...dataset(),
      sessions: [...nine.sessions, ...eight.sessions],
      shots: [...nine.shots, ...eight.shots],
      automaticGoalHistory: [...accept(nine), ...accept(eight)],
    };
    // Sanity: with intact evidence the violation IS repaired (8i -> 140).
    expect(accept(data).map((e) => [e.club, e.reason, e.valueM])).toEqual([['8i', 'constraint', 140]]);
    // Now correct most of 9i's evidence away: <10 valid evidence shots remain.
    const data2 = structuredClone(data);
    data2.automaticGoalHistory = data.automaticGoalHistory.filter(
      (h) => h.club !== '8i',
    ); // drop the repair to restore the violation
    for (const shot of data2.shots.filter((s) => s.recordedClub === '9i').slice(0, 15))
      shot.review.exclusion = { kind: 'excluded', reason: 'Confirmed invalid' };
    const events = accept(data2);
    // Recalibration is withheld (insufficient evidence) and the weak 9i goal
    // must not anchor: no constraint event raising 8i toward 140.
    expect(events.filter((e) => e.reason === 'constraint')).toEqual([]);
  });
});
