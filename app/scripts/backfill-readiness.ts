/**
 * Read-only backfill readiness report (roadmap §15 W1).
 *
 * Usage:
 *   npx tsx scripts/backfill-readiness.ts /path/to/shotwise-backup.json
 *
 * Reads a Shotwise backup export (never touches the database or the provider)
 * and prints how each session classifies for weather enrichment:
 * ready / missing-time / approximate-time / missing-venue /
 * unrecognized-venue / enriched / unavailable.
 *
 * The owner runs this against their own backup export to inspect current
 * data availability before any backfill. It writes nothing.
 */
import { readFileSync } from 'node:fs';
import { parseBackup } from '../src/domain/backup';
import { backfillReadiness } from '../src/domain/backfill';

async function main() {
  const path = process.argv[2];
  if (!path) {
    console.error('Usage: npx tsx scripts/backfill-readiness.ts <backup.json>');
    process.exit(1);
  }
  const text = readFileSync(path, 'utf8');
  const dataset = await parseBackup(text);
  const { entries, counts } = backfillReadiness(
    dataset.sessions,
    dataset.sessionWeather,
  );
  console.log(
    `Sessions: ${dataset.sessions.length}, shots: ${dataset.shots.length}`,
  );
  console.log('');
  console.log('Summary');
  for (const [status, count] of Object.entries(counts)) {
    console.log(`  ${status.padEnd(20)} ${count}`);
  }
  console.log('');
  console.log('Per session');
  const sorted = [...entries].sort((a, b) =>
    b.session.date.localeCompare(a.session.date),
  );
  for (const entry of sorted) {
    const s = entry.session;
    console.log(
      `  ${s.date}${s.time ? ` ${s.time}` : '        '}  ${entry.status.padEnd(20)}  venue=${s.venue || '(blank)'}${s.venueId ? ` [${s.venueId}]` : ''}  mode=${entry.mode}`,
    );
  }
}

void main();
