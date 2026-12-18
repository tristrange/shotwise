import { parseCsv } from './csv';
import { describe, it, expect } from 'vitest';
import { makeShot, makeSession, makeEquipment } from './fixtures';
import { emptyDataset, shiftDate, type Dataset } from './model';
import {
  practiceInstruction,
  practiceObjectives,
  practiceFollowUps,
} from './practiceObjectives';

const today = '2026-12-14';
function dataFor(...spreads: number[]) {
  const data: Dataset = structuredClone(emptyDataset);
  function visit(day: number, spread: number, n = 12, club = '7i') {
    const session = makeSession({
      date: shiftDate(today, day),
      venue: 'Range',
    });
    data.sessions.push(session);
    for (let i = 0; i < n; i++)
      data.shots.push(
        makeShot({
          sessionId: session.id,
          rowIndex: i + 1,
          recordedClub: club,
          measurements: {
            flatCarryPremium: 100 + ((i % 2 ? 1 : -1) * spread) / 2,
          },
          review: { intent: 'full', contact: 'mishit' },
        }),
      );
    return session;
  }
  spreads.forEach((s, i) => visit(i - 6, s));
  return {
    data,
    visit,
    read: () => practiceObjectives(data, 'premium-flat', today),
  };
}
describe('carry objectives', () => {
  it('requires two wide dates within 60 days and retains full mishits', () => {
    const { visit, read, data } = dataFor(25, 26);
    visit(-60, 40);
    visit(-4, 40, 9);
    visit(1, 40);
    expect(read()).toEqual([]);
    visit(-59, 40, 10);
    expect(read()[0]?.count).toBe(22);
    expect(practiceObjectives(data, 'range', today)).toEqual([]);
  });
  it('withholds partial, missing, excluded and archived evidence', () => {
    const { data, read } = dataFor(40, 40);
    data.shots[0]!.review.intent = 'partial';
    data.shots[1]!.measurements.flatCarryPremium = 0;
    data.shots[2]!.measurements.flatCarryPremium = null;
    expect(read()).toEqual([]);
    data.shots[2]!.measurements.flatCarryPremium = 100;
    expect(read()[0]?.baseline[0]?.missing).toBe(1);
    data.shots[3]!.review.exclusion = { kind: 'excluded', reason: 'duplicate' };
    expect(read()).toEqual([]);
    data.shots[3]!.review.exclusion = { kind: 'included' };
    data.sessions[0]!.archived = true;
    expect(read()).toEqual([]);
  });
  it('keeps protocols, equipment, venues and clubs separate', () => {
    const { data, read } = dataFor(40, 40);
    data.sessions[0]!.venue = 'Other';
    expect(read()).toEqual([]);
    data.sessions[0]!.venue = 'Range';
    data.shots[0]!.measurements.target = 120;
    expect(read()).toEqual([]);
    data.shots[0]!.measurements.target = null;
    data.equipment = [makeEquipment(), makeEquipment()];
    data.equipmentAssignments = data.shots.map((s, i) => ({
      shotId: s.id,
      clubLabel: '7i',
      equipmentId: data.equipment[i < 12 ? 0 : 1]!.id,
    }));
    expect(read()).toEqual([]);
  });
  it('ignores conflicting dates both before and after the checkpoint', () => {
    const { visit, read } = dataFor(40, 40);
    visit(-5, 20);
    expect(read()).toEqual([]);
    visit(-4, 40);
    const first = read();
    expect(first[0]?.status).toBe('Awaiting a comparable visit');
    visit(-3, 40, 12, '9i');
    expect(read()).toEqual(first);
    visit(-2, 20, 9);
    expect(read()[0]?.status).toBe('Insufficient evidence');
    visit(-1, 20);
    visit(-1, 40);
    visit(0, 25);
    expect(read()[0]?.status).toBe('One visit met the objective');
    expect(read()[0]?.followup).toHaveLength(1);
  });
  it('demotes after two clears and requires fresh recurrence', () => {
    const { visit, read } = dataFor(40, 40, 20, 25);
    expect(read()[0]?.status).toBe('Met on two visits');
    visit(-2, 40);
    expect(read()).toEqual([]);
    visit(-1, 40);
    expect(read()[0]?.met).toBe(false);
    expect(read()[0]?.count).toBe(24);
  });
  it('uses the next two eligible dates, then rolls or closes the checkpoint', () => {
    const mixed = dataFor(40, 40, 25, 40).read()[0]!;
    expect(mixed.status).toBe('Pattern still present');
    expect(mixed.followup.map((v) => v.ratio)).toEqual([0.25, 0.4]);
    const complete = dataFor(40, 40, 40, 20, 20).read()[0]!;
    expect(complete.status).toBe('Met on two visits');
    expect(
      complete.followup.every(
        (v) => v.session.date > complete.checkpoint && v.ratio <= 0.25,
      ),
    ).toBe(true);
  });
  it('uses corrections, requires explicit conventional wedge intent and demotes cleared clubs', () => {
    const { visit, read, data } = dataFor(40, 40, 20, 20);
    visit(-2, 40, 12, 'SW');
    visit(-1, 40, 12, 'SW');
    expect(read().map((o) => o.club)).toEqual(['SW', '7i']);
    for (const shot of data.shots.slice(-12)) shot.review.intent = 'unknown';
    expect(
      practiceObjectives(
        { ...data, shots: [...data.shots] },
        'premium-flat',
        today,
      ).map((o) => o.club),
    ).toEqual(['7i']);
    for (const shot of data.shots.slice(0, 24))
      shot.review.club = { kind: 'corrected', club: '8i' };
    expect(
      practiceObjectives(
        { ...data, shots: [...data.shots] },
        'premium-flat',
        today,
      )[0]?.club,
    ).toBe('8i');
  });
  it('keeps both wide follow-ups out of the original baseline', () => {
    const { visit, read } = dataFor();
    visit(-5, 40, 10);
    const checkpoint = visit(-4, 40, 10);
    visit(-3, 40, 10);
    const fourth = visit(-2, 30, 12);
    expect(read()[0]).toMatchObject({
      checkpoint: checkpoint.date,
      count: 20,
      narrower: false,
      status: 'Pattern still present',
    });
    expect(read()[0]?.followup).toHaveLength(2);
    visit(-1, 20);
    expect(read()[0]?.checkpoint).toBe(fourth.date);
    expect(read()[0]?.status).toBe('One visit met the objective');
  });
  it('gates narrower spread on both sample sizes and magnitude', () => {
    expect(dataFor(40, 40, 32).read()[0]).toMatchObject({
      status: 'Pattern still present',
      narrower: true,
    });
    expect(dataFor(40, 40, 33).read()[0]?.narrower).toBe(false);
    const { visit, read } = dataFor(40, 40);
    visit(-1, 30, 10);
    expect(read()[0]?.narrower).toBe(false);
    const small = dataFor();
    small.visit(-4, 40, 10);
    small.visit(-2, 40, 10);
    small.visit(-1, 30);
    expect(small.read()[0]?.narrower).toBe(false);
  });
  it('ranks at most two distinct clubs independently of input order', () => {
    const { visit, read, data } = dataFor(40, 40);
    for (const club of ['6i', '5i', '8i']) {
      visit(-4, 40, 12, club);
      visit(-2, 40, 12, club);
    }
    const result = read();
    expect(result.map((r) => r.club)).toEqual(['5i', '6i']);
    data.shots.reverse();
    data.sessions.reverse();
    expect(read()).toEqual(result);
  });
});

it.each([
  [null, 'Repeat your Inrange mode. Scored target unknown'],
  [0, 'meaning unknown'],
  [125.5, '125.5 m Inrange target'],
] as const)(
  'repeats the recorded protocol %s without mixing sets',
  (target, hint) => {
    const { data, visit, read } = dataFor(40, 40);
    for (const s of data.shots) s.measurements.target = target;
    const first = read()[0]!;
    expect(practiceInstruction(first)).toContain(hint);
    visit(-3, 20);
    for (const s of data.shots.slice(-12))
      s.measurements.target = target === null ? 0 : null;
    expect(read()).toEqual([first]);
    const next = visit(-1, 20);
    for (const s of data.shots.slice(-12)) s.measurements.target = target;
    expect(read()[0]?.followup.map((v) => v.session.id)).toEqual([next.id]);
    next.venue = 'Different';
    expect(read()).toEqual([first]);
  },
);

it('treats decimal equality as clear and accepts exactly 20% narrowing', () => {
  const { data, read } = dataFor(40, 40);
  data.shots
    .slice(12)
    .forEach(
      (s, i) => (s.measurements.flatCarryPremium = i % 2 ? 87.85 : 112.95),
    );
  expect(read()).toEqual([]);
  expect(dataFor(40.5, 40.5, 32.4).read()[0]?.narrower).toBe(true);
});

it('retires a completion after 14 days and recomputes when a supporting date expires', () => {
  const done = dataFor(40, 40, 20, 20);
  const open = dataFor(40, 40);
  const at = (data: Dataset, days: number) =>
    practiceObjectives(data, 'premium-flat', shiftDate(today, days));
  expect(at(done.data, 10)[0]?.met).toBe(true);
  expect(at(done.data, 11)).toEqual([]);
  expect(at(open.data, 53)).toHaveLength(1);
  expect(at(open.data, 54)).toEqual([]);
});

it('separates checkpoints from follow-ups for every seven-date wide/clear sequence', () => {
  for (let mask = 0; mask < 128; mask++) {
    const { read } = dataFor(
      ...Array.from({ length: 7 }, (_, i) => (mask & (1 << i) ? 40 : 20)),
    );
    for (const o of read()) {
      expect(
        o.baseline.every(
          (v) => v.session.date <= o.checkpoint && v.ratio > 0.25,
        ),
      ).toBe(true);
      expect(o.followup.every((v) => v.session.date > o.checkpoint)).toBe(true);
      expect(o.followup.length).toBeLessThanOrEqual(2);
      expect(o.met).toBe(
        o.followup.length === 2 && o.followup.every((v) => v.ratio <= 0.25),
      );
    }
  }
});

it.each([
  ['Shot #,Club,Carry Dist. Range (m)\n1,7i,100'],
  ['Shot #,Club,Carry Dist. Range (m),Target (m)\n1,7i,100,bad'],
  ['Shot #,Club,Carry Dist. Range (m),Target (m)\n1,7i,100,--'],
])(
  'does not infer an unselected target from a missing reading',
  async (csv) => {
    const { shots } = await parseCsv(new TextEncoder().encode(csv));
    const { target } = shots[0]!.measurements;
    expect(target).toBeNull();
    const advice = practiceInstruction({ target });
    expect(advice).toContain(
      'Repeat your Inrange mode. Scored target unknown.',
    );
    expect(advice).not.toContain('unselected');
  },
);

describe('practice follow-up in the selected recap', () => {
  it('uses earlier dates, including when a later date completes the episode', () => {
    const { data, visit } = dataFor(45, 45);
    const first = visit(-4, 30);
    const next = visit(-3, 20);
    const last = visit(-2, 20);
    const read = (session: typeof first) =>
      practiceFollowUps(data, 'premium-flat', session);
    expect(read(data.sessions[1]!)).toEqual([]);
    expect(read(first)[0]?.result).toMatchObject({
      status: 'Pattern still present',
      narrower: true,
      count: 24,
    });
    expect(read(next)[0]?.result?.status).toBe('One visit met the objective');
    expect(read(last)[0]?.result?.status).toBe('Met on two visits');
    expect(read(visit(-1, 20))).toEqual([]);
    expect(practiceFollowUps(data, 'range', first)).toEqual([]);
    data.sessions[0]!.archived = true;
    expect(read(first)).toEqual([]);
  });
  it('requires the selected visit itself to qualify and same-day evidence to agree', () => {
    const { data, visit } = dataFor(45, 45);
    const unrelated = visit(-4, 10, 12, '9i');
    const sparse = visit(-3, 20, 9);
    const clear = visit(-3, 20);
    const read = (session: typeof clear) =>
      practiceFollowUps(data, 'premium-flat', session)[0]?.result;
    const reason = (session: typeof clear) =>
      practiceFollowUps(data, 'premium-flat', session)[0]?.withheld;
    expect(reason(unrelated)?.kind).toBe('no-set');
    expect(reason(sparse)).toEqual({ kind: 'sparse', measured: 9, missing: 0 });
    expect(read(unrelated)).toBeNull();
    expect(read(sparse)).toBeNull();
    expect(read(clear)?.visit.shotIds).toEqual(
      data.shots.filter((s) => s.sessionId === clear.id).map((s) => s.id),
    );
    visit(-3, 45);
    expect(read(clear)).toBeNull();
    expect(reason(clear)?.kind).toBe('conflict');
    const changed = visit(-2, 20);
    for (const shot of data.shots.filter((s) => s.sessionId === changed.id))
      shot.measurements.target = 0;
    expect(read(changed)).toBeNull();
    expect(reason(changed)).toEqual({ kind: 'target', actual: 0 });
  });
  it('reports the actual barrier even for sets too small to compute an IQR', () => {
    const { data, visit } = dataFor(45, 45);
    const current = visit(-2, 20, 3);
    const shots = data.shots.filter((s) => s.sessionId === current.id);
    const read = () => practiceFollowUps(data, 'premium-flat', current)[0];
    shots[0]!.measurements.flatCarryPremium = null;
    shots[1]!.measurements.flatCarryPremium = 0;
    expect(read()?.withheld).toEqual({
      kind: 'sparse',
      measured: 1,
      missing: 2,
    });
    shots[2]!.measurements.target = 120;
    expect(read()?.withheld?.kind).toBe('mixed-targets');
    shots.forEach((s) => (s.measurements.target = 120));
    expect(read()?.withheld).toEqual({ kind: 'target', actual: 120 });
    shots.forEach((s) => (s.measurements.target = null));
    current.venue = 'Elsewhere';
    expect(read()).toMatchObject({
      venue: 'Range',
      withheld: { kind: 'venue' },
    });
    current.venue = 'Range';
    const item = makeEquipment();
    data.equipment = [item];
    data.equipmentAssignments = shots.map((s) => ({
      shotId: s.id,
      clubLabel: '7i',
      equipmentId: item.id,
    }));
    expect(read()?.withheld?.kind).toBe('equipment');
    data.equipmentAssignments.pop();
    expect(read()?.withheld?.kind).toBe('equipment');
  });
  it('keeps the previous selection when two other patterns outrank the completion', () => {
    const { data, visit } = dataFor(45, 45, 20);
    for (const club of ['6i', '8i']) {
      visit(-2, 45, 12, club);
      visit(-1, 45, 12, club);
    }
    const last = visit(-1, 20);
    expect(
      practiceObjectives(data, 'premium-flat', last.date).map((o) => o.club),
    ).not.toContain('7i');
    expect(
      practiceFollowUps(data, 'premium-flat', last)[0]?.result?.status,
    ).toBe('Met on two visits');
  });
});
