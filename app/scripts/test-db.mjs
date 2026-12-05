import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const url =
  process.env.SHOTWISE_DB_URL ||
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const host = new URL(url).hostname;
if (!['localhost', '127.0.0.1', '[::1]', '::1'].includes(host))
  throw new Error('Database tests must target a local database.');
const sql = fileURLToPath(new URL('../tests/db.sql', import.meta.url));
const result = spawnSync(
  'psql',
  [url, '-X', '-v', 'ON_ERROR_STOP=1', '-f', sql],
  { stdio: 'inherit' },
);
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

const query = (statement) =>
  new Promise((resolve, reject) => {
    const child = spawn('psql', [url, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '',
      stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) =>
      resolve({ ok: code === 0, stdout: stdout.trim(), stderr }),
    );
    child.stdin.end(statement);
  });
const literal = (value) =>
  `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
const asOwner = (owner, statement) =>
  `set role authenticated; set request.jwt.claim.sub='${owner}'; ${statement}`;
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};
const requireResult = (result, label) => {
  if (!result.ok) throw new Error(`${label}: ${result.stderr}`);
  return result.stdout;
};
const digest = (value) => createHash('sha256').update(value).digest('hex');
const clone = (value) => JSON.parse(JSON.stringify(value));
function fixture(name) {
  const headers = ['Shot #', 'Club', 'Carry Dist. Range (m)'];
  const distance = name === 'first' ? '1' : '2';
  const raw = { 'Shot #': '1', Club: '7i', 'Carry Dist. Range (m)': distance };
  const sorted = [...headers].sort();
  const bytes = Buffer.from(
    `Shot #,Club,Carry Dist. Range (m)\n1,7i,${distance}`,
  );
  const measurements = Object.fromEntries(
    [
      'carryRange',
      'flatCarryRange',
      'carryPremium',
      'flatCarryPremium',
      'totalRange',
      'flatTotalRange',
      'totalPremium',
      'flatTotalPremium',
      'apexRange',
      'apexPremium',
      'speedRange',
      'speedPremium',
      'launchRange',
      'launchPremium',
      'launchDirection',
      'fromCentre',
      'curve',
      'proximity',
      'target',
      'strokesGained',
    ].map((key) => [key, null]),
  );
  measurements.carryRange = Number(distance);
  return {
    filename: `${name}.csv`,
    date: '2026-11-16',
    time: null,
    venue: '',
    notes: '',
    confirmedFull: true,
    allowSameDay: false,
    preview: {
      originalBase64: bytes.toString('base64'),
      fileHash: digest(bytes),
      contentHash: digest(
        JSON.stringify([sorted, [sorted.map((h) => raw[h])]]),
      ),
      parserVersion: 'inrange-1',
      headers,
      warnings: [],
      shots: [
        {
          rowIndex: 1,
          sourceNumber: '1',
          recordedClub: '7i',
          raw,
          measurements,
        },
      ],
    },
  };
}

function parseWithClient(csv) {
  const code = `import { parseCsv } from './src/domain/csv.ts'; const bytes=Buffer.from(process.argv[1],'base64'); console.log(JSON.stringify(await parseCsv(bytes)));`;
  const parsed = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      code,
      Buffer.from(csv).toString('base64'),
    ],
    { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8' },
  );
  if (parsed.status !== 0)
    throw new Error(`Frontend parser fixture: ${parsed.stderr}`);
  return JSON.parse(parsed.stdout);
}
const owner = randomUUID(),
  raceOwner = randomUUID(),
  sourceOwner = randomUUID(),
  backupOwner = randomUUID(),
  timeoutOwner = randomUUID(),
  goalBackupOwner = randomUUID(),
  goalOwner = randomUUID(),
  badRestoreOwner = randomUUID(),
  stabOwner = randomUUID(),
  stabBackupOwner = randomUUID();
try {
  const input = fixture('first');
  const importSql = `select public.commit_import(${literal(input)});`;
  const imports = await Promise.all([
    query(asOwner(owner, importSql)),
    query(asOwner(owner, importSql)),
  ]);
  const importResults = imports.map((r, index) =>
    JSON.parse(requireResult(r, `concurrent import ${index + 1}`)),
  );
  assert(
    importResults[0].sessionId === importResults[1].sessionId &&
      importResults.filter((r) => r.duplicate).length === 1,
    'Concurrent imports did not converge on one session',
  );
  const snapshotSql = `select jsonb_build_object('version',public.dataset_version(),'sessions',public.dataset_page('sessions',0,100),'shots',public.dataset_page('shots',0,100),'imports',public.dataset_page('imports',0,100),'events',public.dataset_page('events',0,100));`;
  let dataset = JSON.parse(
    requireResult(
      await query(asOwner(owner, snapshotSql)),
      'read imported data',
    ),
  );
  assert(
    dataset.sessions.length === 1 &&
      dataset.shots.length === 1 &&
      dataset.imports.length === 1,
    'Concurrent imports left partial or duplicate data',
  );
  const shot = dataset.shots[0];
  const change = {
    shotId: shot.id,
    expectedRevision: shot.revision,
    review: { ...shot.review, contact: 'typical' },
  };
  const reviewSql = `select public.apply_reviews(${literal([change])});`;
  const reviews = await Promise.all([
    query(asOwner(owner, reviewSql)),
    query(asOwner(owner, reviewSql)),
  ]);
  assert(
    reviews.filter((r) => r.ok).length === 1 &&
      reviews.filter((r) => !r.ok && r.stderr.includes('Review conflict'))
        .length === 1,
    'Concurrent reviews did not produce one success and one conflict',
  );
  dataset = JSON.parse(
    requireResult(
      await query(asOwner(owner, snapshotSql)),
      'read reviewed data',
    ),
  );
  assert(
    dataset.shots[0].revision === 1 && dataset.events.length === 1,
    'Concurrent reviews left an unexpected revision or event count',
  );
  const restoreSql = `select public.restore_backup(${literal(dataset)});`;
  const competingImport = `select public.commit_import(${literal(fixture('second'))});`;
  const race = await Promise.all([
    query(asOwner(raceOwner, restoreSql)),
    query(asOwner(raceOwner, competingImport)),
  ]);
  assert(
    race.filter((r) => r.ok).length === 1,
    'Concurrent restore and import must have exactly one winner',
  );
  const final = JSON.parse(
    requireResult(
      await query(asOwner(raceOwner, snapshotSql)),
      'read restore/import race',
    ),
  );
  assert(
    final.sessions.length === 1 &&
      final.shots.length === 1 &&
      final.imports.length === 1 &&
      final.version === 1,
    'Concurrent restore/import left partial data',
  );
  if (race[0].ok) {
    assert(
      race[1].stderr.includes('Same-day import requires acknowledgement'),
      'Import failed for an unexpected reason',
    );
    assert(
      final.sessions[0].id === dataset.sessions[0].id &&
        final.events.length === 1,
      'Restore winner did not preserve its snapshot',
    );
  } else {
    assert(
      race[0].stderr.includes('Restore requires empty dataset'),
      'Restore failed for an unexpected reason',
    );
    assert(
      final.sessions[0].filename === 'second.csv' && final.events.length === 0,
      'Import winner did not preserve its data',
    );
  }
  const sourceCsv =
    '\ufeffShot #,Club,Carry Dist. Range (m),Launch Direction,Curve,Notes\r\n1," 7i ",0,12 L,-3 R,"comma, quote ""yes""\r\nsecond line"\r\n\r\n2,PW,--,invalid,91°,"  "\r\n';
  const sourcePreview = parseWithClient(sourceCsv);
  const sourceInput = { ...fixture('source'), preview: sourcePreview };
  const invalid = async (candidate, label) => {
    const r = await query(
      asOwner(
        sourceOwner,
        `select public.commit_import(${literal(candidate)});`,
      ),
    );
    assert(!r.ok, `${label} was accepted`);
    const state = JSON.parse(
      requireResult(
        await query(asOwner(sourceOwner, snapshotSql)),
        `read ${label} state`,
      ),
    );
    assert(
      state.version === 0 && state.sessions.length === 0,
      `${label} left partial state`,
    );
  };
  const wrongVersion = clone(sourceInput);
  wrongVersion.preview.parserVersion = 'test';
  await invalid(wrongVersion, 'wrong parser version');
  for (const [label, text] of [
    ['original bytes mismatch', sourceCsv.replace('1," 7i ",0', '1," 7i ",1')],
    ['missing CSV header', 'Shot #,Club\n1,7i'],
    ['unclosed quoted field', 'Shot #,Club,Carry Dist. Range (m)\n1,7i,"0'],
  ]) {
    const bad = clone(sourceInput);
    const bytes = Buffer.from(text);
    bad.preview.originalBase64 = bytes.toString('base64');
    bad.preview.fileHash = digest(bytes);
    await invalid(bad, label);
  }
  const wrongRaw = clone(sourceInput);
  wrongRaw.preview.shots[0].raw.Notes = 'changed';
  const sorted = [...wrongRaw.preview.headers].sort();
  wrongRaw.preview.contentHash = digest(
    JSON.stringify([
      sorted,
      wrongRaw.preview.shots.map((s) => sorted.map((h) => s.raw[h])),
    ]),
  );
  await invalid(wrongRaw, 'CSV cell mismatch');
  const wrongMeasurement = clone(sourceInput);
  wrongMeasurement.preview.shots[0].measurements.curve = 999;
  await invalid(wrongMeasurement, 'measurement mismatch');
  requireResult(
    await query(
      asOwner(
        sourceOwner,
        `select public.commit_import(${literal(sourceInput)});`,
      ),
    ),
    'valid client CSV with BOM, quotes, embedded newline and malformed cells',
  );
  const sourceDataset = JSON.parse(
    requireResult(
      await query(asOwner(sourceOwner, snapshotSql)),
      'read source dataset',
    ),
  );
  assert(
    sourceDataset.shots.length === 2 &&
      sourceDataset.shots.some((s) => s.measurements.curve === 3) &&
      sourceDataset.shots.some((s) => s.measurements.launchDirection === null),
    'valid source measurements differ',
  );
  const badBackup = clone(sourceDataset);
  badBackup.shots[0].measurements.carryRange = 999;
  const rejected = await query(
    asOwner(
      backupOwner,
      `select public.restore_backup(${literal(badBackup)});`,
    ),
  );
  assert(!rejected.ok, 'backup with inconsistent measurements was accepted');
  const emptyBackup = JSON.parse(
    requireResult(
      await query(asOwner(backupOwner, snapshotSql)),
      'read rejected backup state',
    ),
  );
  assert(
    emptyBackup.version === 0 && emptyBackup.sessions.length === 0,
    'invalid backup left partial data',
  );
  requireResult(
    await query(
      asOwner(
        backupOwner,
        `select public.restore_backup(${literal(sourceDataset)});`,
      ),
    ),
    'restore validated source',
  );
  // A1: a forced statement timeout (SQLSTATE 57014) cancels import and restore
  // atomically — the destination stays empty and no version is bumped.
  const forcedImport = await query(
    asOwner(
      timeoutOwner,
      `\\set VERBOSITY verbose\nset statement_timeout='1ms'; select public.commit_import(${literal(sourceInput)});`,
    ),
  );
  assert(
    !forcedImport.ok &&
      forcedImport.stderr.includes('57014') &&
      forcedImport.stderr.includes('statement timeout'),
    `forced-timeout import did not report 57014: ${forcedImport.stderr}`,
  );
  const forcedRestore = await query(
    asOwner(
      timeoutOwner,
      `\\set VERBOSITY verbose\nset statement_timeout='1ms'; select public.restore_backup(${literal(sourceDataset)});`,
    ),
  );
  assert(
    !forcedRestore.ok &&
      forcedRestore.stderr.includes('57014') &&
      forcedRestore.stderr.includes('statement timeout'),
    `forced-timeout restore did not report 57014: ${forcedRestore.stderr}`,
  );
  const afterTimeout = JSON.parse(
    requireResult(
      await query(asOwner(timeoutOwner, snapshotSql)),
      'read state after forced timeouts',
    ),
  );
  assert(
    afterTimeout.version === 0 &&
      afterTimeout.sessions.length === 0 &&
      afterTimeout.shots.length === 0 &&
      afterTimeout.imports.length === 0 &&
      afterTimeout.events.length === 0,
    'forced timeout left partial data behind',
  );
  requireResult(await query(`insert into auth.users(id) values ('${goalOwner}'),('${goalBackupOwner}'),('${badRestoreOwner}');`), 'create goal test users');
  for (let visit = 1; visit <= 5; visit++) {
    const csv = ['Shot #,Club,Carry Dist. Range (m)', ...Array.from({ length: 10 }, (_, i) => `${i + 1},7i,${110 + visit + i}`)].join('\n');
    const goalInput = { ...fixture('first'), date: `2026-11-0${visit}`, preview: parseWithClient(csv) };
    requireResult(await query(asOwner(goalOwner, `select public.commit_import(${literal(goalInput)});`)), `goal fixture visit ${visit}`);
  }
  const goalSource = JSON.parse(requireResult(await query(asOwner(goalOwner, snapshotSql)), 'read goal source'));
  const evidence = goalSource.sessions.sort((a, b) => a.date.localeCompare(b.date)).map((session) => {
    const shotIds = goalSource.shots.filter((shot) => shot.sessionId === session.id).map((shot) => shot.id);
    return { sessionId: session.id, shotIds, date: session.date, time: session.time, n: shotIds.length, p80: 140 };
  });
  const initialGoal = {
    club: '7i', equipmentId: null, revision: 1, valueM: 120,
    reason: 'initial', status: 'provisional', recordedOn: '2026-11-16',
    formulaVersion: 'adaptive-1', boundary: { date: evidence[0].date, time: null },
    evidence: [evidence[0]],
  };
  const appendGoal = (event, version, user = goalOwner) =>
    asOwner(goalOwner, `select public.append_automatic_goals(${version},${literal([event])},'${user}');`);
  const raceGoals = await Promise.all([
    query(appendGoal(initialGoal, goalSource.version)),
    query(appendGoal(initialGoal, goalSource.version)),
  ]);
  assert(raceGoals.filter((r) => r.ok).length === 1 &&
    raceGoals.filter((r) => !r.ok && r.stderr.includes('Automatic goal conflict')).length === 1,
    'Concurrent goal updates must produce one success and one conflict');
  const goalVersion = goalSource.version + 1;
  const foreign = await query(appendGoal(initialGoal, goalVersion, backupOwner));
  assert(!foreign.ok && foreign.stderr.includes('Owner conflict'), 'Wrong signed-in owner was accepted');
  const directWrite = await query(asOwner(goalOwner, `delete from public.automatic_goal_history;`));
  assert(!directWrite.ok, 'Direct ledger deletion was accepted');
  const isolation = requireResult(await query(asOwner(backupOwner, `select public.dataset_page('automaticGoalHistory',0,100);`)), 'read other owner ledger');
  assert(isolation === '[]', 'Ledger leaked to another owner');
  const upgraded = { ...initialGoal, revision: 2, reason: 'established', status: 'established', boundary: { date: evidence[1].date, time: null }, evidence: evidence.slice(0, 2) };
  requireResult(await query(appendGoal(upgraded, goalVersion)), 'establish goal');
  const increase = { ...upgraded, revision: 3, reason: 'increase', valueM: 140, boundary: { date: evidence[4].date, time: null }, evidence: evidence.slice(2) };
  for (const [label, invalid] of [
    ['decrease', { ...increase, valueM: 119 }],
    ['fractional goal', { ...increase, valueM: 140.5 }],
    ['reused visit', { ...increase, evidence: [evidence[1], evidence[3], evidence[4]] }],
    ['duplicate visit', { ...increase, evidence: [evidence[2], evidence[3], evidence[3]] }],
    ['early boundary', { ...increase, boundary: { date: evidence[2].date, time: null } }],
  ]) {
    const bad = await query(appendGoal(invalid, goalVersion + 1));
    assert(!bad.ok, `Invalid ${label} was accepted`);
  }
  requireResult(await query(appendGoal(increase, goalVersion + 1)), 'increase goal');

  // ADR-0007 stabilization lifecycle shapes, through the authenticated append
  // RPC on a separate owner: same-batch [established, recalibration] pairs,
  // band-clamped recalibrations with unconstrainedValueM, and constraint
  // transitions (raise accepted, lower rejected, provisional predecessor rejected).
  requireResult(await query(`insert into auth.users(id) values ('${stabOwner}');`), 'create stabilization owner');
  for (let visit = 1; visit <= 5; visit++) {
    const csv = ['Shot #,Club,Carry Dist. Range (m)', ...Array.from({ length: 10 }, (_, i) => `${i + 1},7i,${110 + visit + i}`)].join('\n');
    const stabInput = { ...fixture('first'), date: `2026-11-0${visit}`, preview: parseWithClient(csv) };
    requireResult(await query(asOwner(stabOwner, `select public.commit_import(${literal(stabInput)});`)), `stabilization fixture visit ${visit}`);
  }
  const stabSource = JSON.parse(requireResult(await query(asOwner(stabOwner, snapshotSql)), 'read stabilization source'));
  const stabEvidence = stabSource.sessions.sort((a, b) => a.date.localeCompare(b.date)).map((session) => {
    const shotIds = stabSource.shots.filter((shot) => shot.sessionId === session.id).map((shot) => shot.id);
    return { sessionId: session.id, shotIds, date: session.date, time: session.time, n: shotIds.length, p80: 140 };
  });
  const stabVersion = () => query(asOwner(stabOwner, 'select public.dataset_version();'));
  const stabAppend = async (events) => {
    const version = Number(requireResult(await stabVersion(), 'read stabilization version'));
    return query(asOwner(stabOwner, `select public.append_automatic_goals(${version},${literal(events)},'${stabOwner}');`));
  };
  const stabInitial = {
    club: '7i', equipmentId: null, revision: 1, valueM: 120,
    reason: 'initial', status: 'provisional', recordedOn: '2026-11-16',
    formulaVersion: 'adaptive-1', boundary: { date: stabEvidence[0].date, time: null },
    evidence: [stabEvidence[0]],
  };
  requireResult(await stabAppend([stabInitial]), 'stabilization initial');
  // A recalibration may not follow a provisional predecessor.
  const earlyRecalibration = await stabAppend([{ ...stabInitial, revision: 2, reason: 'recalibration', status: 'established', valueM: 115, evidence: stabEvidence.slice(0, 2), boundary: { date: stabEvidence[1].date, time: null } }]);
  assert(!earlyRecalibration.ok, 'Recalibration from a provisional goal was accepted');
  // Same-batch establishment reassessment: pinned 'established' + 'recalibration'.
  const established = { ...stabInitial, revision: 2, reason: 'established', status: 'established', boundary: { date: stabEvidence[1].date, time: null }, evidence: stabEvidence.slice(0, 2) };
  const reassessed = { ...established, revision: 3, reason: 'recalibration', valueM: 115, evidence: stabEvidence.slice(0, 2) };
  requireResult(await stabAppend([established, reassessed]), 'same-batch established + recalibration');
  // Band-clamped recalibration keeps the raw estimate in unconstrainedValueM.
  const clamped = { ...reassessed, revision: 4, reason: 'recalibration', valueM: 118, unconstrainedValueM: 115, evidence: stabEvidence.slice(0, 2) };
  requireResult(await stabAppend([clamped]), 'band-clamped recalibration with unconstrainedValueM');
  // Constraint events raise an established goal and preserve the raw estimate.
  const constraint = { ...clamped, revision: 5, reason: 'constraint', valueM: 125, unconstrainedValueM: 118, evidence: stabEvidence.slice(0, 2) };
  requireResult(await stabAppend([constraint]), 'constraint raise');
  const loweringConstraint = { ...constraint, revision: 6, valueM: 124 };
  const badConstraint = await stabAppend([loweringConstraint]);
  assert(!badConstraint.ok, 'Constraint lowering an established goal was accepted');
  const stabGoals = JSON.parse(requireResult(await query(asOwner(stabOwner, `select public.dataset_page('automaticGoalHistory',0,100);`)), 'read stabilization ledger'));
  assert(
    stabGoals.length === 5 &&
      stabGoals[2].reason === 'recalibration' && stabGoals[2].valueM === 115 &&
      stabGoals[3].unconstrainedValueM === 115 && stabGoals[3].valueM === 118 &&
      stabGoals[4].reason === 'constraint' && stabGoals[4].valueM === 125 && stabGoals[4].unconstrainedValueM === 118,
    `Stabilization ledger wrong: ${JSON.stringify(stabGoals.map((g) => [g.revision, g.reason, g.valueM, g.unconstrainedValueM]))}`,
  );

  // ADR-0008: 'refit' (adaptive-2) transitions through the authenticated append
  // RPC — a bag-aware methodology refit may hold or raise an established goal
  // (never lower it) and preserves the raw estimate in unconstrainedValueM.
  // Legacy adaptive-1 events stay valid; unknown formula versions are rejected.
  const refitRaise = { ...constraint, revision: 6, reason: 'refit', valueM: 130, unconstrainedValueM: 128, formulaVersion: 'adaptive-2' };
  const wrongRefitVersion = await stabAppend([{ ...refitRaise, formulaVersion: 'adaptive-1' }]);
  assert(!wrongRefitVersion.ok, 'A refit with the legacy formula version was accepted');
  const clampedIncrease = {
    ...refitRaise, reason: 'increase', valueM: 135, unconstrainedValueM: 140,
    evidence: stabEvidence.slice(2), boundary: { date: stabEvidence[4].date, time: null },
  };
  const missingRaw = { ...clampedIncrease };
  delete missingRaw.unconstrainedValueM;
  const badIncrease = await stabAppend([missingRaw]);
  assert(!badIncrease.ok, 'A clamped increase without the raw estimate was accepted');
  requireResult(await stabAppend([refitRaise]), 'refit raise (adaptive-2)');
  const refitLower = { ...refitRaise, revision: 7, valueM: 129 };
  const badRefitLower = await stabAppend([refitLower]);
  assert(!badRefitLower.ok, 'Refit lowering an established goal was accepted');
  const badVersion = { ...refitRaise, revision: 7, valueM: 131, formulaVersion: 'adaptive-3' };
  const badRefitVersion = await stabAppend([badVersion]);
  assert(!badRefitVersion.ok, 'Unknown formulaVersion was accepted');
  const legacyAfter = { ...refitRaise, revision: 7, reason: 'constraint', valueM: 132, formulaVersion: 'adaptive-1', unconstrainedValueM: 130 };
  requireResult(await stabAppend([legacyAfter]), 'legacy adaptive-1 event after a refit');
  const repeatRefit = await stabAppend([{ ...refitRaise, revision: 8, valueM: 133 }]);
  assert(!repeatRefit.ok, 'A second refit was accepted after a legacy device appended a constraint');
  requireResult(await stabAppend([{ ...clampedIncrease, revision: 8 }]), 'clamped increase with raw estimate');
  const stabGoals2 = JSON.parse(requireResult(await query(asOwner(stabOwner, `select public.dataset_page('automaticGoalHistory',0,100);`)), 'read refit ledger'));
  assert(
    stabGoals2.length === 8 &&
      stabGoals2[5].reason === 'refit' && stabGoals2[5].valueM === 130 && stabGoals2[5].formulaVersion === 'adaptive-2' && stabGoals2[5].unconstrainedValueM === 128 &&
      stabGoals2[6].reason === 'constraint' && stabGoals2[6].formulaVersion === 'adaptive-1' && stabGoals2[6].valueM === 132 &&
      stabGoals2[7].reason === 'increase' && stabGoals2[7].unconstrainedValueM === 140,
    `Refit ledger wrong: ${JSON.stringify(stabGoals2.map((g) => [g.revision, g.reason, g.valueM, g.formulaVersion, g.unconstrainedValueM]))}`,
  );

  requireResult(await query(`insert into auth.users(id) values ('${stabBackupOwner}');`), 'create snapshot restore owner');
  const currentBackup = { ...stabSource, automaticGoalHistory: stabGoals2 };
  requireResult(
    await query(asOwner(stabBackupOwner, `select public.restore_backup(${literal(currentBackup)});`)),
    'restore a ledger with all supported goal reasons',
  );
  const currentRestored = JSON.parse(requireResult(
    await query(asOwner(stabBackupOwner, `select public.dataset_page('automaticGoalHistory',0,100);`)),
    'load restored mixed-version history',
  ));
  assert(JSON.stringify(currentRestored) === JSON.stringify(stabGoals2), 'Mixed-version ledger changed on restore');

  const manual = { id: randomUUID(), club: '7i', metric: 'carry', valueM: 145, note: null, revision: null };
  requireResult(await query(asOwner(goalOwner, `select public.save_reference_value(${literal(manual)});`)), 'save manual goal');
  const references = JSON.parse(requireResult(await query(asOwner(goalOwner, `select public.dataset_page('userReferenceValues',0,100);`)), 'read manual goal'));
  const goals = JSON.parse(requireResult(await query(asOwner(goalOwner, `select public.dataset_page('automaticGoalHistory',0,100);`)), 'read ledger'));
  assert(goals.length === 3 && goals[0].valueM === 120 && goals[1].valueM === 120 && references.length === 1, 'Manual and automatic goals did not coexist');
  const goalBackup = { ...goalSource, userReferenceValues: references, automaticGoalHistory: goals };
  requireResult(await query(asOwner(goalBackupOwner, `select public.restore_backup(${literal(goalBackup)});`)), 'restore goal history');
  const restoredGoals = JSON.parse(requireResult(await query(asOwner(goalBackupOwner, `select public.dataset_page('automaticGoalHistory',0,100);`)), 'read restored ledger'));
  assert(JSON.stringify(restoredGoals) === JSON.stringify(goals), 'Goal history did not round-trip');
  const invalidBackup = { ...goalBackup, automaticGoalHistory: [goals[1]] };
  const invalidRestore = await query(asOwner(badRestoreOwner, `select public.restore_backup(${literal(invalidBackup)});`));
  assert(!invalidRestore.ok, 'Backup with missing initial history was accepted');
  const stateAfterBadRestore = JSON.parse(requireResult(await query(asOwner(badRestoreOwner, snapshotSql)), 'read rejected goal backup'));
  assert(stateAfterBadRestore.version === 0 && stateAfterBadRestore.sessions.length === 0, 'Invalid goal backup left partial data');
  requireResult(await query(`delete from auth.users where id='${goalBackupOwner}';`), 'delete goal owner');
  const remaining = requireResult(await query(`select count(*) from public.automatic_goal_history where owner_id='${goalBackupOwner}';`), 'read deleted owner ledger');
  assert(remaining === '0', 'Deleting auth user did not delete goal history');

  console.log(
    'Concurrent import, review, restore/import, and CSV provenance tests passed.',
  );
} finally {
  const owners = `'${owner}','${raceOwner}','${sourceOwner}','${backupOwner}','${timeoutOwner}','${goalBackupOwner}','${goalOwner}','${badRestoreOwner}','${stabOwner}','${stabBackupOwner}'`;
  const cleanup = await query(
    `delete from public.user_reference_values where owner_id in (${owners}); delete from public.automatic_goal_history where owner_id in (${owners}); delete from public.review_events where owner_id in (${owners}); delete from public.reviews where owner_id in (${owners}); delete from public.shots where owner_id in (${owners}); delete from public.imports where owner_id in (${owners}); delete from public.sessions where owner_id in (${owners}); delete from private.versions where owner_id in (${owners}); delete from auth.users where id in (${owners});`,
  );
  requireResult(cleanup, 'clean up concurrent test data');
}
