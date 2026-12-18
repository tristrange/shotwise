/** Owner-side practice replay. Output is private. No network or database. */
import { readFileSync, statSync } from 'node:fs';
import { loadCsvDirectory } from './audit-private';
import { parseBackup } from '../src/domain/backup';
import { makeSession, makeShot } from '../src/domain/fixtures';
import { emptyDataset, localToday, type Dataset } from '../src/domain/model';
import {
  practiceObjectives,
  practiceInstruction,
} from '../src/domain/practiceObjectives';
import { candidateEvidence } from './practice-evidence';
import { practiceInsights } from '../src/domain/analytics';

async function input(path: string): Promise<Dataset> {
  if (!statSync(path).isDirectory())
    return parseBackup(readFileSync(path, 'utf8'));
  const { sessions, errors } = await loadCsvDirectory(path, 'CSV');
  if (errors.length || !sessions.length)
    throw new Error('Empty or invalid CSV directory');
  const data = structuredClone(emptyDataset);
  for (const visit of sessions) {
    if (!visit.date) throw new Error('Missing date');
    const session = makeSession({ date: visit.date });
    data.sessions.push(session);
    visit.shots.forEach((s, i) =>
      data.shots.push(
        makeShot({
          sessionId: session.id,
          rowIndex: i + 1,
          recordedClub: s.recordedClub,
          measurements: s.measurements,
        }),
      ),
    );
  }
  return data;
}

async function main() {
  const data = await input(process.argv[2]!);
  const today = localToday();
  const dates = new Set([
    ...data.sessions
      .filter((s) => !s.archived && s.date <= today)
      .map((s) => s.date),
    today,
  ]);
  const basis = 'premium-flat';
  for (const date of [...dates].sort()) {
    const sessions = data.sessions.filter((s) => s.date <= date);
    const ids = new Set(sessions.map((s) => s.id));
    const prefix = {
      ...data,
      sessions,
      shots: data.shots.filter((s) => ids.has(s.sessionId)),
    };
    const objectives = practiceObjectives(prefix, basis, date).map((o) => ({
      club: o.club,
      equipment: o.equipment,
      target: o.target,
      status: o.status,
      instruction: o.met ? null : practiceInstruction(o),
      visits: [...o.baseline, ...o.followup].map((v) => ({
        date: v.session.date,
        phase: v.session.date <= o.checkpoint ? 'baseline' : 'follow-up',
        measured: v.shotIds.length,
        missing: v.missing,
        relativeIqrPercent: +(100 * v.ratio).toFixed(2),
        venueKnown: !!(v.session.venueId || v.session.venue),
      })),
    }));
    const gaps = practiceInsights(prefix, basis, {
      today: date,
      mode: 'recent',
      intent: 'all',
      contact: 'all',
    })
      .filter((i) => i.evidence[0].kind === 'gapping')
      .map((i) => ({ id: i.id, dates: i.dates }));
    console.log(
      JSON.stringify({
        date,
        basis,
        objectives,
        gaps,
        ...candidateEvidence(prefix, date),
      }),
    );
  }
}
main().catch(() => {
  console.error('Expected a dated CSV directory or valid Shotwise backup.');
  process.exitCode = 1;
});
