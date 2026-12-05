import { describe, expect, it } from 'vitest';
import {
  advisorySensitivity,
  automaticGoalForShots,
  equipmentIdentityForShots,
  evidenceStrength,
  fitBagAwareChain,
  historicalAutomaticGoal,
  pavaWeighted,
  proposeAutomaticGoals,
} from './adaptiveGoals';
import { makeEquipment, makeSession, makeShot } from './fixtures';
import { assessSuspectLongShots } from './suspectShots';
import { quantile } from './statistics';
import { emptyDataset, type Dataset, type Session, type Shot } from './model';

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
  it('initializes at 10 measurements and reassesses against complete evidence at establishment', () => {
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
    // The provisional value is pinned at the transition (ledger rule), then the
    // establishment reassessment recomputes P90 over the complete evidence in
    // the same batch (ADR-0007 §1 stabilization: 9x100 + 1x120 + 10x140 -> 140).
    const events = accept(data);
    expect(events.map((e) => [e.reason, e.status, e.valueM, e.revision])).toEqual([
      ['established', 'established', 102, 2],
      ['recalibration', 'established', 140, 3],
    ]);
    // Idempotent once applied: the goal now matches its own evidence.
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
    // Session dates can be corrected; recorded measurements cannot (the
    // database rejects payload edits), so the evidence values stay at 100 and
    // no reassessment fires — only the visit ordering changes.
    first.date = '2026-01-09';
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
    // The original series establishes at the third visit and the establishment
    // reassessment moves it to the complete-evidence P90 (100x10 + 110x10 -> 110).
    expect(
      automaticGoalForShots(data, '7i', shotsFor(oldVisit.id)),
    ).toMatchObject({ goal: { valueM: 110, equipmentId: original.id } });
    expect(
      automaticGoalForShots(data, '7i', shotsFor(newVisit.id)),
    ).toMatchObject({ goal: { valueM: 120, equipmentId: replacement.id } });
    expect(
      automaticGoalForShots(data, '7i', shotsFor(returnVisit.id)),
    ).toMatchObject({ goal: { valueM: 110, equipmentId: original.id } });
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

// ---------------------------------------------------------------------------
// ADR-0007 implementation-stabilization regression tests (2026-12 review).
// §1 establishment reassessment, §2 historical attainment incl. constraints,
// §3 bag-aware chain contexts, §4 ledger lifecycle interactions, §5 evidence
// quality gates.
// ---------------------------------------------------------------------------

function chainClub(
  data: Dataset,
  club: string,
  date: string,
  value: number,
  count: number,
  extra: { speed?: number; launch?: number } = {},
): Session {
  const session = makeSession({ date });
  data.sessions.push(session);
  for (let i = 0; i < count; i++)
    data.shots.push(
      makeShot({
        sessionId: session.id,
        rowIndex: i + 1,
        recordedClub: club,
        measurements: {
          flatCarryPremium: value,
          ...(extra.speed !== undefined ? { speedPremium: extra.speed } : {}),
          ...(extra.launch !== undefined ? { launchPremium: extra.launch } : {}),
        },
        review: { intent: 'full', contact: 'typical' },
      }),
    );
  return session;
}

function assignClub(data: Dataset, club: string, equipmentId: string) {
  for (const shot of data.shots.filter((s) => s.recordedClub === club))
    data.equipmentAssignments.push({
      shotId: shot.id,
      equipmentId,
      clubLabel: club,
    });
}

describe('ADR-0007 stabilization: establishment reassessment (§1)', () => {
  it('reassesses a small-sample provisional goal from complete evidence at establishment', () => {
    const data = dataset();
    // First visit: 9x140 + one 182 m outlier -> provisional P90 = 144.
    const s1 = makeSession({ date: '2026-01-01' });
    data.sessions.push(s1);
    for (let i = 0; i < 10; i++)
      data.shots.push(
        makeShot({
          sessionId: s1.id,
          rowIndex: i + 1,
          measurements: { flatCarryPremium: i === 9 ? 182 : 140 },
          review: { intent: 'full', contact: 'typical' },
        }),
      );
    const [initial] = accept(data);
    expect(initial).toMatchObject({
      reason: 'initial',
      status: 'provisional',
      valueM: 144,
    });
    // Second visit meets the establishment criteria; the complete evidence
    // (21x140 + 182) dilutes the outlier: P90 = 140.
    visit(data, '2026-01-02', 140, 12);
    const events = accept(data);
    expect(
      events.map((e) => [e.reason, e.status, e.valueM, e.revision] as const),
    ).toEqual([
      ['established', 'established', 144, 2],
      ['recalibration', 'established', 140, 3],
    ]);
    // Ordinary poor performance afterwards moves nothing.
    visit(data, '2026-01-03', 80, 12);
    visit(data, '2026-01-04', 80, 12);
    visit(data, '2026-01-05', 80, 12);
    expect(accept(data)).toEqual([]);
    // Idempotent across successive refreshes.
    expect(accept(data)).toEqual([]);
    expect(accept(data)).toEqual([]);
  });

  it('does not reassess a constraint-adjusted goal (ordering provenance wins)', () => {
    const data = dataset();
    chainClub(data, '9i', '2026-01-01', 107, 12);
    chainClub(data, '9i', '2026-01-02', 107, 12);
    chainClub(data, '8i', '2026-01-01', 102, 12);
    chainClub(data, '8i', '2026-01-02', 102, 12);
    accept(data);
    // Legacy violation: 8i recorded at 102 while 9i is 107.
    for (const event of data.automaticGoalHistory)
      if (event.club === '8i') {
        event.valueM = 102;
        delete event.unconstrainedValueM;
      }
    const repairs = accept(data);
    expect(repairs).toHaveLength(1);
    expect(repairs[0]).toMatchObject({
      club: '8i',
      reason: 'constraint',
      valueM: 107,
      unconstrainedValueM: 102,
    });
    // The constraint event is not itself reassessed away on the next refresh.
    expect(accept(data)).toEqual([]);
    expect(data.automaticGoalHistory.filter((h) => h.club === '8i').at(-1)).toMatchObject({
      reason: 'constraint',
      valueM: 107,
    });
  });
});

describe('ADR-0007 stabilization: historical attainment and provenance (§2)', () => {
  it('resolves later visits against a constraint-raised goal, never retroactively', () => {
    const data = dataset();
    chainClub(data, '9i', '2026-01-01', 107, 12);
    chainClub(data, '9i', '2026-01-02', 107, 12);
    chainClub(data, '8i', '2026-01-01', 102, 12);
    chainClub(data, '8i', '2026-01-02', 102, 12);
    data.automaticGoalHistory.push(...proposeAutomaticGoals(data, '2026-01-02'));
    for (const event of data.automaticGoalHistory)
      if (event.club === '8i') {
        event.valueM = 102;
        delete event.unconstrainedValueM;
      }
    const repairs = proposeAutomaticGoals(data, '2026-01-05');
    expect(repairs.find((e) => e.club === '8i')).toMatchObject({
      reason: 'constraint',
      valueM: 107,
      recordedOn: '2026-01-05',
    });
    data.automaticGoalHistory.push(...repairs);
    const shotsOf = (session: Session) =>
      data.shots.filter((s) => s.sessionId === session.id);
    // A visit between establishment and the repair date keeps the pre-repair target.
    const mid = chainClub(data, '8i', '2026-01-03', 105, 12);
    expect(historicalAutomaticGoal(data, '8i', shotsOf(mid), mid)).toMatchObject({
      valueM: 102,
      reason: 'initial',
    });
    // A visit after the repair was recorded resolves against the raised target.
    const later = chainClub(data, '8i', '2026-01-06', 105, 12);
    expect(historicalAutomaticGoal(data, '8i', shotsOf(later), later)).toMatchObject({
      valueM: 107,
      reason: 'constraint',
    });
  });

  it('keeps calibration provenance separate from constraint and recalibration events', () => {
    const data = dataset();
    chainClub(data, '9i', '2026-01-01', 107, 12);
    chainClub(data, '9i', '2026-01-02', 107, 12);
    chainClub(data, '8i', '2026-01-01', 102, 12);
    chainClub(data, '8i', '2026-01-02', 102, 12);
    accept(data);
    for (const event of data.automaticGoalHistory)
      if (event.club === '8i') {
        event.valueM = 102;
        delete event.unconstrainedValueM;
      }
    accept(data); // constraint repair 8i -> 107
    const all8i = data.shots.filter((s) => s.recordedClub === '8i');
    const afterConstraint = automaticGoalForShots(data, '8i', all8i);
    if (afterConstraint.goal === null) throw new Error('expected a goal');
    // The effective target is the constraint event...
    expect(afterConstraint.goal).toMatchObject({ reason: 'constraint', valueM: 107 });
    // ...but the calibration event stays the performance-based initial.
    expect(afterConstraint.calibration.reason).toBe('initial');
    // Correct one evidence shot: the recalibration becomes the new calibration.
    const victim = all8i[0]!;
    victim.review.exclusion = { kind: 'excluded', reason: 'Confirmed misread' };
    accept(data);
    const afterRecalibration = automaticGoalForShots(data, '8i', all8i);
    if (afterRecalibration.goal === null) throw new Error('expected a goal');
    expect(afterRecalibration.goal.reason).toBe('recalibration');
    expect(afterRecalibration.calibration.reason).toBe('recalibration');
    expect(
      afterRecalibration.calibration.evidence.flatMap((e) => e.shotIds),
    ).not.toContain(victim.id);
  });
});

describe('ADR-0007 stabilization: bag-aware chain context (§3)', () => {
  it('chains different physical irons that are in the bag', () => {
    const data = dataset();
    const nine = makeEquipment({ inrangeLabel: '9i' });
    const eight = makeEquipment({ inrangeLabel: '8i' });
    data.equipment.push(nine, eight);
    chainClub(data, '9i', '2026-01-01', 107, 12);
    chainClub(data, '9i', '2026-01-02', 107, 12);
    assignClub(data, '9i', nine.id);
    chainClub(data, '8i', '2026-01-03', 100, 12);
    chainClub(data, '8i', '2026-01-04', 100, 12);
    assignClub(data, '8i', eight.id);
    const events = accept(data);
    // 8i's raw P90 is 100, but the bag band from the in-bag 9i (107) clamps it up.
    const initial = events.find((e) => e.club === '8i' && e.reason === 'initial');
    expect(initial).toMatchObject({
      valueM: 107,
      unconstrainedValueM: 100,
      equipmentId: eight.id,
    });
  });

  it('repairs ordering violations across different in-bag physical irons', () => {
    const data = dataset();
    const nine = makeEquipment({ inrangeLabel: '9i' });
    const eight = makeEquipment({ inrangeLabel: '8i' });
    data.equipment.push(nine, eight);
    chainClub(data, '9i', '2026-01-01', 107, 12);
    chainClub(data, '9i', '2026-01-02', 107, 12);
    assignClub(data, '9i', nine.id);
    chainClub(data, '8i', '2026-01-01', 102, 12);
    chainClub(data, '8i', '2026-01-02', 102, 12);
    assignClub(data, '8i', eight.id);
    accept(data);
    // Legacy violation across the two physical clubs.
    for (const event of data.automaticGoalHistory)
      if (event.club === '8i') {
        event.valueM = 102;
        delete event.unconstrainedValueM;
      }
    const events = accept(data);
    const repair = events.find((e) => e.reason === 'constraint');
    expect(repair).toMatchObject({
      club: '8i',
      equipmentId: eight.id,
      valueM: 107,
      unconstrainedValueM: 102,
    });
    expect(accept(data)).toEqual([]);
  });

  it('never chains retired (replacement) equipment with the current bag', () => {
    const data = dataset();
    const nine = makeEquipment({ inrangeLabel: '9i' }); // in-bag
    const oldEight = makeEquipment({ inrangeLabel: '8i', status: 'retired' });
    data.equipment.push(nine, oldEight);
    chainClub(data, '9i', '2026-01-01', 107, 12);
    chainClub(data, '9i', '2026-01-02', 107, 12);
    assignClub(data, '9i', nine.id);
    chainClub(data, '8i', '2026-01-01', 100, 12);
    chainClub(data, '8i', '2026-01-02', 100, 12);
    assignClub(data, '8i', oldEight.id);
    const events = accept(data);
    // The retired 8i series is isolated: not clamped up to the bag 9i's 107.
    expect(events.find((e) => e.club === '8i')).toMatchObject({
      valueM: 100,
      equipmentId: oldEight.id,
    });
    expect(events.find((e) => e.club === '8i')!.unconstrainedValueM).toBeUndefined();
    expect(events.filter((e) => e.reason === 'constraint')).toEqual([]);
  });

  it('keeps unassigned series automatic and separate from the bag, chaining among themselves', () => {
    const data = dataset();
    const nine = makeEquipment({ inrangeLabel: '9i' });
    data.equipment.push(nine);
    chainClub(data, '9i', '2026-01-01', 107, 12);
    chainClub(data, '9i', '2026-01-02', 107, 12);
    assignClub(data, '9i', nine.id);
    // 8i and PW stay unassigned (equipmentId null): automatic, own context.
    chainClub(data, '8i', '2026-01-01', 100, 12);
    chainClub(data, '8i', '2026-01-02', 100, 12);
    chainClub(data, 'PW', '2026-01-03', 130, 12);
    chainClub(data, 'PW', '2026-01-04', 130, 12);
    const events = accept(data);
    // The bag 9i does not constrain the unassigned 8i.
    expect(events.find((e) => e.club === '8i')).toMatchObject({
      valueM: 100,
      equipmentId: null,
    });
    // But unassigned PW chains with unassigned 8i: raw 130 clamps down to 100.
    const pw = events.find((e) => e.club === 'PW');
    expect(pw).toMatchObject({ valueM: 100, unconstrainedValueM: 130, equipmentId: null });
    expect(events.filter((e) => e.reason === 'constraint')).toEqual([]);
  });
});

describe('ADR-0007 stabilization: ledger lifecycle interactions (§4)', () => {
  function legacyViolationData(): Dataset {
    const data = dataset();
    chainClub(data, '9i', '2026-01-01', 107, 12);
    chainClub(data, '9i', '2026-01-02', 107, 12);
    chainClub(data, '8i', '2026-01-01', 102, 12);
    chainClub(data, '8i', '2026-01-02', 102, 12);
    accept(data);
    for (const event of data.automaticGoalHistory)
      if (event.club === '8i') {
        event.valueM = 102;
        delete event.unconstrainedValueM;
      }
    return data;
  }

  it('strips stale unconstrainedValueM from later non-clamped events', () => {
    const data = legacyViolationData();
    accept(data); // constraint 8i -> 107 (unconstrainedValueM 102)
    // Three fresh qualifying 8i visits at 115 drive an increase.
    chainClub(data, '8i', '2026-01-03', 115, 10);
    chainClub(data, '8i', '2026-01-04', 115, 10);
    chainClub(data, '8i', '2026-01-05', 115, 10);
    const events = accept(data);
    const increase = events.find((e) => e.reason === 'increase');
    expect(increase).toMatchObject({ club: '8i', valueM: 115, revision: 3 });
    // Not clamped (115 is inside the band), so no stale unconstrainedValueM.
    expect(increase!.unconstrainedValueM).toBeUndefined();
    expect(accept(data)).toEqual([]);
  });

  it('recalibrates a previously constrained goal when its evidence is corrected, preserving ordering', () => {
    const data = legacyViolationData();
    accept(data); // constraint 8i -> 107, unconstrained 102
    // Correct enough 8i evidence that the recomputed value (100) would violate
    // the chain: the recalibration is band-clamped to the 9i floor instead.
    const shots8i = data.shots.filter((s) => s.recordedClub === '8i');
    for (const shot of shots8i.slice(0, 11))
      shot.review.exclusion = { kind: 'excluded', reason: 'Confirmed invalid' };
    const events = accept(data);
    const recalibration = events.find((e) => e.reason === 'recalibration');
    expect(recalibration).toMatchObject({
      club: '8i',
      valueM: 107, // clamped to the 9i floor, ordering preserved
      unconstrainedValueM: 102, // raw recomputed value recorded
      revision: 3,
    });
    // No constraint repair fights it, and successive refreshes are stable.
    expect(events.filter((e) => e.reason === 'constraint')).toEqual([]);
    expect(accept(data)).toEqual([]);
    expect(accept(data)).toEqual([]);
  });

  it('sequences a whole mixed batch with consecutive per-series revisions and no oscillation', () => {
    const data = legacyViolationData();
    // Exclude one 8i evidence shot (recalibration trigger) and add three fresh
    // 8i and 7i visits (increase triggers for both neighbours) in one refresh.
    const shots8i = data.shots.filter((s) => s.recordedClub === '8i');
    shots8i[0]!.review.exclusion = { kind: 'excluded', reason: 'Confirmed misread' };
    chainClub(data, '7i', '2026-01-01', 113, 12);
    chainClub(data, '7i', '2026-01-02', 113, 12);
    accept(data); // 7i initial established 113
    chainClub(data, '8i', '2026-01-03', 130, 10);
    chainClub(data, '8i', '2026-01-04', 131, 10);
    chainClub(data, '8i', '2026-01-05', 132, 10);
    chainClub(data, '7i', '2026-01-03', 140, 10);
    chainClub(data, '7i', '2026-01-04', 141, 10);
    chainClub(data, '7i', '2026-01-05', 142, 10);
    const seen: string[] = [];
    for (let round = 0; round < 3; round++) {
      // Snapshot the last revision per series BEFORE the batch is applied.
      const before = new Map<string, number>();
      for (const h of data.automaticGoalHistory)
        before.set(`${h.club}|${h.equipmentId ?? 'null'}`, h.revision);
      const expectedNext = new Map(before);
      const events = accept(data);
      for (const e of events) {
        const key = `${e.club}|${e.equipmentId ?? 'null'}`;
        seen.push(`${key} rev${e.revision} ${e.valueM}m ${e.reason}`);
        // Consecutive revisions per series within the batch.
        expect(e.revision).toBe((expectedNext.get(key) ?? 0) + 1);
        expectedNext.set(key, e.revision);
      }
      if (round > 0) expect(events).toEqual([]); // stable after round 0
    }
    // Chain holds afterwards: 9i 107 <= 8i <= 7i.
    const active = new Map<string, number>();
    for (const h of data.automaticGoalHistory)
      if (['PW', '9i', '8i', '7i'].includes(h.club)) active.set(h.club, h.valueM);
    expect(active.get('9i')).toBeLessThanOrEqual(active.get('8i')!);
    expect(active.get('8i')).toBeLessThanOrEqual(active.get('7i')!);
    expect(seen.length).toBeGreaterThan(0);
  });

  it('does not use a reassigned calibration as an anchor while its old equipment has other shots', () => {
    const data = dataset();
    const old = makeEquipment({ inrangeLabel: '9i' });
    const replacement = makeEquipment({ inrangeLabel: '9i' });
    const eight = makeEquipment({ inrangeLabel: '8i' });
    data.equipment.push(old, replacement, eight);
    chainClub(data, '9i', '2026-01-01', 140, 12);
    chainClub(data, '9i', '2026-01-02', 140, 12);
    assignClub(data, '9i', old.id);
    accept(data);
    for (const assignment of data.equipmentAssignments) assignment.equipmentId = replacement.id;
    chainClub(data, '9i', '2026-01-03', 95, 4);
    for (const shot of data.shots.slice(-4)) {
      data.equipmentAssignments.push({ shotId: shot.id, equipmentId: old.id, clubLabel: '9i' });
    }
    // Withhold the replacement's own anchor while it is out of the bag.
    replacement.status = 'retired';
    chainClub(data, '8i', '2026-01-03', 105, 12);
    assignClub(data, '8i', eight.id);
    const events = accept(data);
    expect(events.find((event) => event.club === '8i')).toMatchObject({ valueM: 105 });
    expect(events.some((event) => event.equipmentId === old.id)).toBe(false);
  });

  it('keeps series separate when equipment is reassigned', () => {
    const data = dataset();
    const first = makeEquipment({ inrangeLabel: '7i' });
    const second = makeEquipment({ inrangeLabel: '7i' });
    data.equipment.push(first, second);
    const s1 = chainClub(data, '7i', '2026-01-01', 100, 12);
    chainClub(data, '7i', '2026-01-02', 100, 12);
    assignClub(data, '7i', first.id);
    accept(data); // series (7i, first) established 100
    // Reassign every shot to the second physical club.
    data.equipmentAssignments = [];
    assignClub(data, '7i', second.id);
    const events = accept(data);
    // The reassigned series is a new series with its own initial goal.
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      club: '7i',
      equipmentId: second.id,
      reason: 'initial',
      valueM: 100,
    });
    // Both series persist independently; the shots now resolve to the new one.
    const shotsOf = (session: Session) =>
      data.shots.filter((s) => s.sessionId === session.id);
    expect(
      automaticGoalForShots(data, '7i', shotsOf(s1)).goal?.equipmentId,
    ).toBe(second.id);
    expect(
      data.automaticGoalHistory
        .filter((h) => h.club === '7i' && h.equipmentId === first.id)
        .at(-1),
    ).toMatchObject({ valueM: 100, status: 'established' });
    expect(accept(data)).toEqual([]);
  });
});

describe('ADR-0007 stabilization: evidence-quality anchor gates (§5)', () => {
  it('does not let upper-tail-sensitive calibration anchor the chain', () => {
    const data = dataset();
    // 9i evidence: 17x100 + 3x140 across two visits -> P90 = 140, and dropping
    // the top decile moves P90 by 40 m: the calibration is outlier-driven.
    const v1 = makeSession({ date: '2026-01-01' });
    data.sessions.push(v1);
    for (let i = 0; i < 10; i++)
      data.shots.push(
        makeShot({
          sessionId: v1.id,
          rowIndex: i + 1,
          recordedClub: '9i',
          measurements: { flatCarryPremium: i >= 8 ? 140 : 100 },
          review: { intent: 'full', contact: 'typical' },
        }),
      );
    const v2 = makeSession({ date: '2026-01-02' });
    data.sessions.push(v2);
    for (let i = 0; i < 10; i++)
      data.shots.push(
        makeShot({
          sessionId: v2.id,
          rowIndex: i + 1,
          recordedClub: '9i',
          measurements: { flatCarryPremium: i === 9 ? 140 : 100 },
          review: { intent: 'full', contact: 'typical' },
        }),
      );
    chainClub(data, '8i', '2026-01-01', 100, 12);
    chainClub(data, '8i', '2026-01-02', 100, 12);
    const events = accept(data);
    const nine = events.find((e) => e.club === '9i');
    expect(nine).toMatchObject({ valueM: 140 }); // P90 is driven by the outliers
    // 9i 140 > 8i 100 would violate the chain, but the sensitive calibration
    // must not anchor: no constraint repair raises 8i toward 140.
    expect(events.filter((e) => e.reason === 'constraint')).toEqual([]);
  });

  it('does not let single-visit calibration anchor the chain, however large n is', () => {
    const data = dataset();
    chainClub(data, '9i', '2026-01-01', 130, 12);
    chainClub(data, '9i', '2026-01-02', 130, 12);
    chainClub(data, '8i', '2026-01-01', 100, 12);
    chainClub(data, '8i', '2026-01-02', 100, 12);
    accept(data); // 9i established 130, 8i established 100
    // Correct away the whole second 9i visit: the recalibration leaves a
    // single-visit evidence base (n=12) — large n, but one visit.
    const nineShots = data.shots.filter((s) => s.recordedClub === '9i');
    for (const shot of nineShots.slice(12))
      shot.review.exclusion = { kind: 'excluded', reason: 'Confirmed invalid' };
    const events = accept(data);
    const recalibration = events.find((e) => e.reason === 'recalibration');
    expect(recalibration).toMatchObject({ club: '9i', valueM: 130 });
    expect(recalibration!.evidence).toHaveLength(1);
    // 9i 130 > 8i 100 violates the chain, but single-visit evidence is weak:
    // no constraint repair may raise 8i toward it.
    expect(events.filter((e) => e.reason === 'constraint')).toEqual([]);
  });

  it('does not let advisory-suspect evidence anchor the chain', () => {
    const data = dataset();
    // 9i baseline: 20 shots at carry 110 / speed 150 / launch 15; then a visit
    // with 10 normal shots plus one high-side suspect (carry 140, launch 8).
    chainClub(data, '9i', '2026-01-01', 110, 20, { speed: 150, launch: 15 });
    const v2 = makeSession({ date: '2026-01-02' });
    data.sessions.push(v2);
    for (let i = 0; i < 10; i++)
      data.shots.push(
        makeShot({
          sessionId: v2.id,
          rowIndex: i + 1,
          recordedClub: '9i',
          measurements: { flatCarryPremium: 110, speedPremium: 150, launchPremium: 15 },
          review: { intent: 'full', contact: 'typical' },
        }),
      );
    data.shots.push(
      makeShot({
        sessionId: v2.id,
        rowIndex: 11,
        recordedClub: '9i',
        measurements: { flatCarryPremium: 140, speedPremium: 150, launchPremium: 8 },
        review: { intent: 'full', contact: 'typical' },
      }),
    );
    chainClub(data, '8i', '2026-01-01', 100, 12);
    chainClub(data, '8i', '2026-01-02', 100, 12);
    // Sanity: the advisory high-side aid flags the outlier row.
    const flagged = [...assessSuspectLongShots(data.shots, data.sessions).values()].filter(
      (a) => a.kind === 'assessed' && a.suspectLong,
    );
    expect(flagged).toHaveLength(1);
    const events = accept(data);
    const nine = events.find((e) => e.club === '9i');
    expect(nine).toMatchObject({ valueM: 110, status: 'established' });
    // 9i 110 > 8i 100 would violate, but the evidence contains a suspect-flagged
    // shot: no constraint repair anchors on it.
    expect(events.filter((e) => e.reason === 'constraint')).toEqual([]);
  });
});

describe('ADR-0007 stabilization: chain anchors use the latest revision per series', () => {
  it('never lets a superseded revision with more evidence anchor the chain', () => {
    const data = dataset();
    // 8i: two visits at 100 (40 carries) establish 100, then three qualifying
    // visits at 120/121/122 drive an increase to 121 (increase evidence n=30 < 40).
    chainClub(data, '8i', '2026-01-01', 100, 20);
    chainClub(data, '8i', '2026-01-02', 100, 20);
    accept(data); // 8i initial established 100 (evidence n=40)
    chainClub(data, '8i', '2026-01-03', 120, 10);
    chainClub(data, '8i', '2026-01-04', 121, 10);
    chainClub(data, '8i', '2026-01-05', 122, 10);
    accept(data); // increase to 121 (evidence n=30)
    const eight = data.automaticGoalHistory.filter((h) => h.club === '8i').at(-1)!;
    expect(eight).toMatchObject({ reason: 'increase', valueM: 121 });
    // Sanity: the superseded revision really does carry more evidence (n=40).
    expect(data.automaticGoalHistory.filter((h) => h.club === '8i')[0]!.evidence.reduce((a, e) => a + e.n, 0)).toBe(40);
    // A new 9i raw-estimating 115 must clamp against the ACTIVE 8i goal (121),
    // not the superseded 100 m revision that happens to have more evidence.
    chainClub(data, '9i', '2026-01-06', 115, 12);
    chainClub(data, '9i', '2026-01-07', 115, 12);
    const events = accept(data);
    const nine = events.find((e) => e.club === '9i' && e.reason === 'initial');
    expect(nine).toMatchObject({ valueM: 115 });
    expect(nine!.unconstrainedValueM).toBeUndefined();
    expect(accept(data)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// ADR-0008 bag-aware distance goals (adaptive-2) — approved 2026-12-05.
// Estimator primitives, refit transition semantics, advisory-sensitivity
// anchoring, blending, equipment contexts, historical resolution.
// ---------------------------------------------------------------------------

/** Seed an established ledger event for the unassigned series of a club. */
function seedEstablished(
  data: Dataset,
  club: string,
  valueM: number,
  formulaVersion: 'adaptive-1' | 'adaptive-2' = 'adaptive-1',
) {
  const shots = data.shots.filter((s) => s.recordedClub === club);
  const bySession = new Map<string, Shot[]>();
  for (const s of shots)
    bySession.set(s.sessionId, [...(bySession.get(s.sessionId) ?? []), s]);
  const evidence = [...bySession.entries()].map(([sessionId, ss]) => {
    const session = data.sessions.find((x) => x.id === sessionId)!;
    const carries = ss.flatMap((s) => {
      const v = s.measurements.flatCarryPremium;
      return v !== null && v > 0 ? [v] : [];
    });
    return {
      sessionId,
      shotIds: ss.map((s) => s.id),
      date: session.date,
      time: session.time,
      n: carries.length,
      p80: quantile(carries, 0.8)!,
    };
  });
  const series = data.automaticGoalHistory.filter(
    (h) => h.club === club && h.equipmentId === null,
  );
  const revision = series.length
    ? Math.max(...series.map((h) => h.revision)) + 1
    : 1;
  const lastDate = evidence.map((e) => e.date).sort().at(-1)!;
  data.automaticGoalHistory.push({
    club,
    equipmentId: null,
    revision,
    valueM,
    reason: series.length ? 'constraint' : 'initial',
    status: 'established',
    recordedOn: today,
    formulaVersion,
    boundary: { date: lastDate, time: null },
    evidence,
  });
}

describe('ADR-0008 estimator primitives', () => {
  it('pavaWeighted pools only violating blocks, weighted', () => {
    expect(pavaWeighted([100, 90, 110], [1, 1, 1])).toEqual([95, 95, 110]);
    expect(pavaWeighted([100, 90, 110], [3, 1, 1])).toEqual([97.5, 97.5, 110]);
    expect(pavaWeighted([90, 100, 110], [1, 1, 1])).toEqual([90, 100, 110]);
  });
  it('evidenceStrength combines sample, visit-diversity and tail factors', () => {
    expect(evidenceStrength(30, 2, false)).toBe(1);
    expect(evidenceStrength(15, 2, false)).toBeCloseTo(0.5, 10);
    expect(evidenceStrength(30, 1, false)).toBe(0.5);
    expect(evidenceStrength(30, 0, false)).toBe(0.25);
    expect(evidenceStrength(30, 2, true)).toBe(0.25);
  });
  it('advisorySensitivity uses max(2 m, 2% of P90) at n >= 10', () => {
    const low = (v: number) => Array(8).fill(100).concat([v, v]);
    // 100 m P90: threshold is 2 m.
    expect(advisorySensitivity(low(100), Array(10).fill(100)).sensitive).toBe(false);
    expect(advisorySensitivity(low(102), Array(10).fill(100)).sensitive).toBe(false);
    expect(advisorySensitivity(low(103), Array(10).fill(100)).sensitive).toBe(true);
    // 200 m P90: the 2% ratio (4.12 m) wins over the 2 m floor.
    const high = (v: number) => Array(8).fill(200).concat([v, v]);
    expect(advisorySensitivity(high(203), Array(10).fill(200)).sensitive).toBe(false);
    expect(advisorySensitivity(high(206), Array(10).fill(200)).sensitive).toBe(true);
    // Below the 10-carry minimum the check abstains (no anchoring decision).
    expect(advisorySensitivity([140, 100], [100]).sensitive).toBe(false);
  });
  it('fitBagAwareChain interpolates two-sided, never extrapolates ends, blends by weight, stays monotone', () => {
    const fit = fitBagAwareChain([
      { club: 'PW', index: 0, raw: 90, weight: 1, anchor: true },
      { club: '9i', index: 1, raw: 102, weight: 0.2, anchor: false },
      { club: '8i', index: 2, raw: 106, weight: 1, anchor: true },
      { club: '7i', index: 3, raw: 120, weight: 1, anchor: true },
    ]);
    // 9i interpolates between PW (90) and 8i (106): interp = 98; lambda =
    // 0.2 / (0.2 + 1 + 1) ≈ 0.0909 → 0.0909*102 + 0.9091*98 ≈ 98.36.
    expect(fit.interp[1]).toBeCloseTo(98, 10);
    expect(fit.lambda[1]).toBeCloseTo(0.2 / 2.2, 10);
    expect(fit.fitted[1]).toBeCloseTo(98.36, 1);
    // Chain ends are one-sided: own raw stands (no extrapolation).
    expect(fit.lambda[0]).toBe(1);
    expect(fit.lambda[3]).toBe(1);
    expect(fit.interp[0]).toBeNull();
    expect(fit.interp[3]).toBeNull();
    // PAVA enforces monotonicity even when a blended value violates.
    const fit2 = fitBagAwareChain([
      { club: '9i', index: 0, raw: 110, weight: 1, anchor: true },
      { club: '8i', index: 1, raw: 100, weight: 1, anchor: true },
    ]);
    expect(fit2.fitted[0]).toBe(105);
    expect(fit2.fitted[1]).toBe(105);
  });
});

describe('ADR-0008 refit transition (adaptive-1 → adaptive-2)', () => {
  it('refits legacy established goals once, never lowering them, preserving the raw P90', () => {
    const data = dataset();
    chainClub(data, '9i', '2026-01-01', 100, 12);
    chainClub(data, '9i', '2026-01-02', 100, 12);
    chainClub(data, '8i', '2026-01-01', 108, 12);
    chainClub(data, '8i', '2026-01-02', 108, 12);
    // Legacy adaptive-1 ledger: 9i established at 107, 8i at 90.
    seedEstablished(data, '9i', 107);
    seedEstablished(data, '8i', 90);
    const events = accept(data);
    const refits = events.filter((e) => e.reason === 'refit');
    expect(
      refits.map((e) => [e.club, e.valueM, e.unconstrainedValueM, e.formulaVersion, e.status]),
    ).toEqual([
      // 9i: fitted 100 < established 107 — the established goal is a lower
      // bound for a methodology refit; the independent raw P90 (100) is
      // preserved in unconstrainedValueM.
      ['9i', 107, 100, 'adaptive-2', 'established'],
      // 8i: fitted 108 > 90 — the refit raises, raw equals the fitted value.
      ['8i', 108, undefined, 'adaptive-2', 'established'],
    ]);
    // No constraint repair fights the refit; idempotent afterwards.
    expect(events.filter((e) => e.reason === 'constraint')).toEqual([]);
    expect(accept(data)).toEqual([]);
    expect(accept(data)).toEqual([]);
  });

  it('estimates the refit from the recorded calibration evidence, never from later performance', () => {
    const data = dataset();
    chainClub(data, '9i', '2026-01-01', 100, 12);
    chainClub(data, '9i', '2026-01-02', 100, 12);
    // 7i's legacy goal is calibrated on two visits at 100 m ...
    chainClub(data, '7i', '2026-01-01', 100, 12);
    chainClub(data, '7i', '2026-01-02', 100, 12);
    seedEstablished(data, '7i', 100); // adaptive-1 established, evidence = the two 100 m visits
    // ... and only afterwards a 10-shot visit at 150 m arrives (performance,
    // not calibration — it must not inflate the refit past the increase gate).
    chainClub(data, '7i', '2026-03-01', 150, 10);
    const events = accept(data);
    const refit = events.find((e) => e.reason === 'refit' && e.club === '7i')!;
    expect(refit).toMatchObject({ valueM: 100, formulaVersion: 'adaptive-2', status: 'established' });
    expect(refit.unconstrainedValueM).toBeUndefined(); // raw P90 of the calibration evidence == value
    // The recorded evidence is the calibration population only — the 150 m
    // visit is not consumed as refit evidence.
    expect(refit.evidence.map((e) => e.date).sort()).toEqual(['2026-01-01', '2026-01-02']);
    expect(refit.evidence.reduce((sum, e) => sum + e.n, 0)).toBe(24);
    expect(accept(data).filter((e) => e.reason === 'refit')).toEqual([]); // idempotent
  });

  it('blends a weakly evidenced new iron toward established anchors (8i between 9i 107 and 7i 113)', () => {
    const data = dataset();
    chainClub(data, '9i', '2026-01-01', 107, 12);
    chainClub(data, '9i', '2026-01-02', 107, 12);
    chainClub(data, '7i', '2026-01-01', 113, 12);
    chainClub(data, '7i', '2026-01-02', 113, 12);
    accept(data); // 9i 107 and 7i 113 established
    chainClub(data, '8i', '2026-01-03', 102, 12); // single visit, provisional
    const events = accept(data);
    const initial = events.find((e) => e.club === '8i')!;
    // Two-sided interpolation midpoint is 110; w(8i) = (12/30) * 0.5 = 0.2 and
    // each anchor weighs 1, so lambda ≈ 0.0909 and the fitted goal ≈ 109.
    expect(initial).toMatchObject({
      reason: 'initial',
      status: 'provisional',
      valueM: 109,
      unconstrainedValueM: 102, // raw P90 preserved alongside the fitted target
      formulaVersion: 'adaptive-2',
    });
  });

  it('uses the same bag-aware estimate on establishment as on a fresh calibration', () => {
    const data = dataset();
    for (const date of ['2026-01-01', '2026-01-02']) {
      chainClub(data, '9i', date, 107, 12);
      chainClub(data, '7i', date, 123, 12);
    }
    accept(data);
    const neighbours = [...data.automaticGoalHistory];
    chainClub(data, '8i', '2026-01-03', 102, 12);
    accept(data);
    chainClub(data, '8i', '2026-01-04', 109, 12);
    const fresh = proposeAutomaticGoals({ ...data, automaticGoalHistory: neighbours }, today)
      .find((event) => event.club === '8i');
    accept(data);
    expect(data.automaticGoalHistory.filter((event) => event.club === '8i').at(-1)?.valueM)
      .toBe(fresh?.valueM);
    expect(accept(data)).toEqual([]);
  });

  it('never extrapolates at chain ends: a new PW with only longer anchors keeps its raw P90', () => {
    const data = dataset();
    chainClub(data, '9i', '2026-01-01', 107, 12);
    chainClub(data, '9i', '2026-01-02', 107, 12);
    accept(data);
    chainClub(data, 'PW', '2026-01-03', 90, 12);
    const events = accept(data);
    const pw = events.find((e) => e.club === 'PW')!;
    expect(pw).toMatchObject({ reason: 'initial', valueM: 90 });
    expect(pw.unconstrainedValueM).toBeUndefined();
  });

  it('skips the middle club gracefully: 8i interpolates across the wider 9i→7i span', () => {
    const data = dataset();
    chainClub(data, '9i', '2026-01-01', 107, 12);
    chainClub(data, '9i', '2026-01-02', 107, 12);
    chainClub(data, '7i', '2026-01-01', 125, 12);
    chainClub(data, '7i', '2026-01-02', 125, 12);
    accept(data);
    chainClub(data, '8i', '2026-01-03', 100, 12); // weak single visit
    const events = accept(data);
    const initial = events.find((e) => e.club === '8i')!;
    // interp 9i→7i midpoint = 116; lambda = 0.2/2.2 → fitted ≈ 0.0909*100 + 0.9091*116 ≈ 114.5 → 114/115
    expect(initial.valueM).toBeGreaterThanOrEqual(114);
    expect(initial.valueM).toBeLessThanOrEqual(115);
    expect(initial.unconstrainedValueM).toBe(100);
  });

  it('advisory flags keep an anchor when the estimate is stable, and withhold it when materially sensitive', () => {
    // Stable: one advisory-flagged 140 among 40 shots at 110 — P90 is 110 with
    // and without the flag (delta 0) — the 9i remains an anchor.
    const data = dataset();
    chainClub(data, '9i', '2026-01-01', 110, 20, { speed: 150, launch: 15 });
    chainClub(data, '9i', '2026-01-02', 110, 20, { speed: 150, launch: 15 });
    const v3 = makeSession({ date: '2026-01-03' });
    data.sessions.push(v3);
    data.shots.push(
      makeShot({
        sessionId: v3.id,
        rowIndex: 1,
        recordedClub: '9i',
        measurements: { flatCarryPremium: 140, speedPremium: 150, launchPremium: 8 },
        review: { intent: 'full', contact: 'typical' },
      }),
    );
    chainClub(data, '8i', '2026-01-01', 100, 12);
    chainClub(data, '8i', '2026-01-02', 100, 12);
    expect(
      [...assessSuspectLongShots(data.shots, data.sessions).values()].filter(
        (a) => a.kind === 'assessed' && a.suspectLong,
      ),
    ).toHaveLength(1);
    const events = accept(data);
    // 9i anchors (stable), so the violating 8i is clamped up at proposal time.
    expect(events.find((e) => e.club === '9i')).toMatchObject({ valueM: 110 });
    expect(events.find((e) => e.club === '8i')).toMatchObject({
      valueM: 110,
      unconstrainedValueM: 100,
    });

    // Materially sensitive: three flagged 140s move P90 from 100 to 128
    // (delta 28 > max(2, 2%)) — the 9i is withheld as an anchor and no repair
    // or clamp may use it.
    const data2 = dataset();
    chainClub(data2, '9i', '2026-01-01', 100, 20, { speed: 150, launch: 15 });
    const w = makeSession({ date: '2026-01-02' });
    data2.sessions.push(w);
    data2.shots.push(
      makeShot({
        sessionId: w.id,
        rowIndex: 1,
        recordedClub: '9i',
        measurements: { flatCarryPremium: 100, speedPremium: 150, launchPremium: 15 },
        review: { intent: 'full', contact: 'typical' },
      }),
    );
    for (let i = 0; i < 3; i++)
      data2.shots.push(
        makeShot({
          sessionId: w.id,
          rowIndex: i + 2,
          recordedClub: '9i',
          measurements: { flatCarryPremium: 140, speedPremium: 150, launchPremium: 8 },
          review: { intent: 'full', contact: 'typical' },
        }),
      );
    chainClub(data2, '8i', '2026-01-01', 100, 12);
    chainClub(data2, '8i', '2026-01-02', 100, 12);
    const events2 = accept(data2);
    expect(events2.find((e) => e.club === '9i')).toMatchObject({ valueM: 128 });
    // 8i keeps its raw 100 — the sensitive 9i calibration did not anchor.
    expect(events2.find((e) => e.club === '8i')).toMatchObject({ valueM: 100 });
    expect(events2.find((e) => e.club === '8i')!.unconstrainedValueM).toBeUndefined();
    expect(events2.filter((e) => e.reason === 'constraint')).toEqual([]);
  });

  it('confirmed evidence correction fires recalibration (may lower), not refit, in the same run', () => {
    const data = dataset();
    // 4i-style artifact: legacy established 168 driven by one suspect top row.
    chainClub(data, '4i', '2026-01-01', 140, 11);
    chainClub(data, '4i', '2026-01-02', 145, 12);
    seedEstablished(data, '4i', 168);
    // Owner-confirmed correction: exclude the top artifact shot.
    const top = data.shots
      .filter((s) => s.recordedClub === '4i')
      .sort((a, b) => b.measurements.flatCarryPremium! - a.measurements.flatCarryPremium!)[0]!;
    top.review.exclusion = { kind: 'excluded', reason: 'Owner-confirmed suspect measurement' };
    const events = accept(data);
    const recal = events.find((e) => e.reason === 'recalibration');
    expect(recal).toMatchObject({ club: '4i', formulaVersion: 'adaptive-2' });
    expect(recal!.valueM).toBeLessThan(168); // evidence-quality path may lower
    expect(events.filter((e) => e.reason === 'refit')).toEqual([]);
    // Stable afterwards.
    expect(accept(data)).toEqual([]);
  });

  it('refits per chain context: in-bag physical irons chain together, replacement equipment stays isolated', () => {
    const data = dataset();
    const iron9a = makeEquipment({ inrangeLabel: '9i' });
    const iron8a = makeEquipment({ inrangeLabel: '8i' });
    data.equipment.push(iron9a, iron8a);
    chainClub(data, '9i', '2026-01-01', 107, 12);
    chainClub(data, '9i', '2026-01-02', 107, 12);
    chainClub(data, '8i', '2026-01-01', 100, 12);
    chainClub(data, '8i', '2026-01-02', 100, 12);
    assignClub(data, '9i', iron9a.id);
    assignClub(data, '8i', iron8a.id);
    // Legacy adaptive-1 established goals per physical series.
    for (const [club, value] of [['9i', 107], ['8i', 95]] as const) {
      const shots = data.shots.filter((s) => s.recordedClub === club);
      const bySession = new Map<string, Shot[]>();
      for (const s of shots)
        bySession.set(s.sessionId, [...(bySession.get(s.sessionId) ?? []), s]);
      const equipmentId = club === '9i' ? iron9a.id : iron8a.id;
      const evidence = [...bySession.entries()].map(([sessionId, ss]) => {
        const session = data.sessions.find((x) => x.id === sessionId)!;
        const carries = ss.flatMap((s) => {
          const v = s.measurements.flatCarryPremium;
          return v !== null && v > 0 ? [v] : [];
        });
        return {
          sessionId,
          shotIds: ss.map((s) => s.id),
          date: session.date,
          time: session.time,
          n: carries.length,
          p80: quantile(carries, 0.8)!,
        };
      });
      data.automaticGoalHistory.push({
        club,
        equipmentId,
        revision: 1,
        valueM: value,
        reason: 'initial',
        status: 'established',
        recordedOn: today,
        formulaVersion: 'adaptive-1',
        boundary: { date: '2026-01-02', time: null },
        evidence,
      });
    }
    const events = accept(data);
    const refits = events.filter((e) => e.reason === 'refit');
    // Both in-bag physical irons refit in one batch, in the shared bag context:
    // 8i fitted above its 95 toward the 9i anchor.
    // The bag-context fit pools the 107/100 violation to ~103.5, then the
    // chain band floor (9i = 107) lifts the 8i refit to 107 with its raw P90
    // 100 preserved; 9i keeps its established 107 (lower bound, raw == value).
    expect(refits.map((e) => [e.club, e.equipmentId, e.valueM, e.unconstrainedValueM ?? null])).toEqual([
      ['9i', iron9a.id, 107, null],
      ['8i', iron8a.id, 107, 100],
    ]);
    expect(accept(data)).toEqual([]);
  });

  it('historical resolution treats refit as value-changing and never retroactive', () => {
    const data = dataset();
    chainClub(data, '7i', '2026-01-01', 100, 12);
    chainClub(data, '7i', '2026-01-02', 100, 12);
    const early = data.sessions[0]!;
    seedEstablished(data, '7i', 100);
    data.automaticGoalHistory[0]!.recordedOn = '2026-01-02';
    const between = chainClub(data, '7i', '2026-02-01', 100, 12);
    const sameDay = visit(data, today, 100, 12, '17:00');
    const events = accept(data);
    expect(events.find((e) => e.reason === 'refit')).toMatchObject({
      valueM: 100,
      formulaVersion: 'adaptive-2',
    });
    const shotsEarly = data.shots.filter((s) => s.sessionId === early.id);
    // The early visit predates the refit decision: no historical target from it.
    expect(historicalAutomaticGoal(data, '7i', shotsEarly, early)).toBeNull();
    const shotsFor = (session: Session) => data.shots.filter((shot) => shot.sessionId === session.id);
    expect(historicalAutomaticGoal(data, '7i', shotsFor(between), between)?.reason).toBe('initial');
    expect(historicalAutomaticGoal(data, '7i', shotsFor(sameDay), sameDay)).toBeNull();
    // A later visit resolves against the refit target.
    const later = makeSession({ date: '2026-12-02' });
    data.sessions.push(later);
    for (let i = 0; i < 12; i++)
      data.shots.push(
        makeShot({
          sessionId: later.id,
          rowIndex: i + 1,
          recordedClub: '7i',
          measurements: { flatCarryPremium: 100 },
          review: { intent: 'full', contact: 'typical' },
        }),
      );
    const laterShots = data.shots.filter((s) => s.sessionId === later.id);
    expect(historicalAutomaticGoal(data, '7i', laterShots, later)).toMatchObject({
      reason: 'refit',
      valueM: 100,
    });
  });
});
