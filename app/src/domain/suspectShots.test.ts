import { describe, expect, it } from 'vitest';
import { assessSuspectLongShots, SUSPECT_LONG_RULE_VERSION } from './suspectShots';
import { makeSession, makeShot } from './fixtures';
import { emptyDataset, type Dataset } from './model';

const today = '2026-12-04';

/** One visit with `count` normal 7i shots around `base`, optionally plus extra shots. */
function datasetWith(extras: Parameters<typeof makeShot>[0][] = []): Dataset {
  const data = structuredClone(emptyDataset);
  const session = makeSession({ date: '2026-11-01' });
  data.sessions.push(session);
  let row = 0;
  for (let i = 0; i < 25; i++) {
    row += 1;
    data.shots.push(
      makeShot({
        sessionId: session.id,
        rowIndex: row,
        recordedClub: '7i',
        measurements: {
          flatCarryRange: 100 + (i % 5),
          speedRange: 140 + (i % 4),
          launchRange: 16,
          flatTotalRange: 130,
        },
      }),
    );
  }
  for (const extra of extras) {
    row += 1;
    data.shots.push(
      makeShot({ sessionId: session.id, rowIndex: row, recordedClub: '7i', ...extra }),
    );
  }
  return data;
}

describe('high-side plausibility review aid (high-side-1, ADR-0007 §1)', () => {
  it('flags a carry far above the club range with low-launch corroboration, advisory only', () => {
    const data = datasetWith([
      {
        measurements: {
          flatCarryRange: 182,
          speedRange: 221,
          launchRange: 9,
          flatTotalRange: 218,
        },
      },
    ]);
    const out = assessSuspectLongShots(data.shots, data.sessions);
    const suspect = data.shots.at(-1)!;
    const assessment = out.get(suspect.id)!;
    expect(assessment).toMatchObject({
      kind: 'assessed',
      suspectLong: true,
      ruleVersion: SUSPECT_LONG_RULE_VERSION,
    });
    if (assessment.kind === 'assessed')
      expect(assessment.reason).toContain('far above the recent 7i upper range');
    // Advisory only: the shot is untouched and stays included.
    expect(suspect.review.exclusion.kind).toBe('included');
    expect(suspect.recordedClub).toBe('7i');
  });

  it('does not flag a long shot whose speed and flight scale normally', () => {
    const data = datasetWith([
      {
        measurements: {
          flatCarryRange: 118, // above P75 but within 1.15x and +10m
          speedRange: 160,
          launchRange: 17,
          flatTotalRange: 140,
        },
      },
    ]);
    const out = assessSuspectLongShots(data.shots, data.sessions);
    expect(out.get(data.shots.at(-1)!.id)).toMatchObject({
      kind: 'assessed',
      suspectLong: false,
    });
  });

  it('abstains on a thin baseline instead of guessing', () => {
    const data = structuredClone(emptyDataset);
    const session = makeSession({ date: today });
    data.sessions.push(session);
    data.shots.push(
      makeShot({
        sessionId: session.id,
        rowIndex: 1,
        recordedClub: '7i',
        measurements: { flatCarryRange: 300, speedRange: 220, launchRange: 8 },
      }),
    );
    const out = assessSuspectLongShots(data.shots, data.sessions);
    expect(out.get(data.shots[0]!.id)).toMatchObject({
      kind: 'abstained',
      baselineCount: 0,
    });
  });

  it('never flags reviewed mishits/partials out of the baseline and skips archived sessions', () => {
    const data = datasetWith();
    data.sessions[0]!.archived = true;
    const out = assessSuspectLongShots(data.shots, data.sessions);
    expect([...out.values()].every((a) => a.kind === 'abstained')).toBe(true);
  });
});
