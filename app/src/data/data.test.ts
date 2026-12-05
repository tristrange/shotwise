import { describe, it, expect } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadConsistent } from './snapshot';
import { createRepository } from './repository';
import type { Database } from './database.types';
import { parseBackup, serializeBackup } from '../domain/backup';
import {
  csvFixture,
  makeEquipment,
  makeSession,
  makeShot,
} from '../domain/fixtures';
import {
  effectiveClub,
  equipmentAssignmentPreviewSchema,
  type Dataset,
} from '../domain/model';
import { parseCsv } from '../domain/csv';

describe('complete snapshot loading', () => {
  it('retries a changing dataset and never returns partial pages', async () => {
    let reads = 0;
    const result = await loadConsistent({
      version: async () => [0, 1, 1, 1][reads++] ?? 1,
      page: async (table, offset) =>
        table === 'sessions' && offset === 0 ? [makeSession()] : [],
      pageSize: 1,
    });
    expect(result.sessions).toHaveLength(1);
    expect(reads).toBe(4);
    await expect(
      loadConsistent({
        version: async () => 0,
        page: async () => {
          throw new Error('offline');
        },
        pageSize: 1,
      }),
    ).rejects.toThrow('offline');
  });
  it('fails on continuous writes instead of showing an inconsistent history', async () => {
    let revision = 0;
    await expect(
      loadConsistent({
        version: async () => revision++,
        page: async () => [],
        pageSize: 100,
      }),
    ).rejects.toThrow('changed');
  });
  it('loads history against an older RPC that lacks newer collections', async () => {
    const result = await loadConsistent({
      version: async () => 7,
      page: async (table) => {
        if (table === 'userReferenceValues')
          throw new Error('Invalid dataset table'); // pre-migration dataset_page
        if (table === 'sessions') return [makeSession()];
        return [];
      },
      pageSize: 100,
    });
    expect(result.sessions).toHaveLength(1);
    expect(result.userReferenceValues).toEqual([]);
    await expect(
      loadConsistent({
        version: async () => 7,
        page: async (table) => {
          if (table === 'userReferenceValues') throw new Error('offline');
          return [];
        },
      }),
    ).rejects.toThrow('offline');
  });
});

describe('equipment snapshot paging', () => {
  it('pages both new collections across pages and retries when the version moves', async () => {
    const clubA = makeEquipment({ inrangeLabel: '7i', name: 'Lab 7i A' });
    const clubB = makeEquipment({ inrangeLabel: 'PW', name: 'Lab PW' });
    const assignment = {
      shotId: crypto.randomUUID(),
      equipmentId: clubA.id,
      clubLabel: '7i',
    };
    let reads = 0;
    const result = await loadConsistent({
      version: async () => [0, 1, 1, 1][reads++] ?? 1,
      page: async (table, offset) => {
        if (table === 'equipment')
          return offset === 0 ? [clubA] : offset === 1 ? [clubB] : [];
        if (table === 'equipmentAssignments')
          return offset === 0 ? [assignment] : [];
        return [];
      },
      pageSize: 1,
    });
    expect(result.equipment.map((e) => e.id)).toEqual([clubA.id, clubB.id]);
    expect(result.equipmentAssignments).toEqual([assignment]);
    expect(reads).toBe(4);
  });
});

it('rejects case variants of the same shot in one equipment preview', () => {
  const shot = 'a0000000-0000-4000-8000-000000000001';
  expect(
    equipmentAssignmentPreviewSchema.safeParse({
      expectedVersion: 0,
      sessionId: crypto.randomUUID(),
      clubLabel: '7i',
      equipmentId: null,
      shotIds: [shot, shot.toUpperCase()],
    }).success,
  ).toBe(false);
});

describe('portable private backups', () => {
  it('accepts unchanged raw cells whose keys were reordered by PostgreSQL jsonb', async () => {
    const session = makeSession();
    const preview = await parseCsv(
      new TextEncoder().encode(
        csvFixture([{}]),
      ),
    );
    const source = preview.shots[0];
    if (!source) throw new Error('Missing fixture shot');
    const shot = makeShot({
      ...source,
      sessionId: session.id,
      raw: Object.fromEntries(Object.entries(source.raw).reverse()),
    });
    const data = {
      version: 1,
      sessions: [session],
      shots: [shot],
      imports: [{ id: crypto.randomUUID(), sessionId: session.id, ...preview }],
      events: [],
      equipment: [],
      equipmentAssignments: [],
      userReferenceValues: [],
      automaticGoalHistory: [],
    };
    expect((await parseBackup(serializeBackup(data))).shots[0]?.id).toBe(
      shot.id,
    );
  });
  it('validates original bytes, parser output and stable references in a round trip', async () => {
    const session = makeSession();
    const preview = await parseCsv(new TextEncoder().encode(csvFixture([{}])));
    const shot = makeShot({ ...preview.shots[0], sessionId: session.id });
    const dataset = {
      version: 1,
      sessions: [session],
      shots: [shot],
      imports: [{ id: crypto.randomUUID(), sessionId: session.id, ...preview }],
      events: [],
      equipment: [],
      equipmentAssignments: [],
      userReferenceValues: [],
      automaticGoalHistory: [],
    };
    const restored = await parseBackup(serializeBackup(dataset));
    expect(restored.shots[0]?.id).toBe(shot.id);
    expect(restored.imports[0]?.fileHash).toBe(preview.fileHash);
  });
  it('rejects unsupported versions, broken references and tampered originals', async () => {
    await expect(
      parseBackup('{"format":"shotwise","version":99}'),
    ).rejects.toThrow('version');
    const session = makeSession();
    await expect(
      parseBackup(
        serializeBackup({
          version: 0,
          sessions: [session],
          shots: [makeShot()],
          imports: [],
          events: [],
          equipment: [],
          equipmentAssignments: [],
          userReferenceValues: [],
          automaticGoalHistory: [],
        }),
      ),
    ).rejects.toThrow();
  });
});

describe('equipment backups', () => {
  async function baseDataset(count = 1): Promise<{
    dataset: Dataset;
    shot: Dataset['shots'][number];
  }> {
    const session = makeSession();
    const preview = await parseCsv(new TextEncoder().encode(csvFixture(Array.from({ length: count }, () => ({})))));
    const source = preview.shots[0];
    if (!source) throw new Error('Missing fixture shot');
    const shots = preview.shots.map((row) =>
      makeShot({ ...row, sessionId: session.id }),
    );
    const shot = shots[0]!;
    return {
      dataset: {
        version: 1,
        sessions: [session],
        shots,
        imports: [
          { id: crypto.randomUUID(), sessionId: session.id, ...preview },
        ],
        events: [],
        equipment: [],
        equipmentAssignments: [],
        userReferenceValues: [],
        automaticGoalHistory: [],
      },
      shot,
    };
  }
  it('writes v2 envelopes and round-trips equipment and assignments', async () => {
    const { dataset, shot } = await baseDataset();
    const club = makeEquipment({ inrangeLabel: shot.recordedClub });
    const assignment = {
      shotId: shot.id,
      equipmentId: club.id,
      clubLabel: shot.recordedClub,
    };
    const text = serializeBackup({
      ...dataset,
      equipment: [club],
      equipmentAssignments: [assignment],
    });
    expect(JSON.parse(text).version).toBe(3);
    const restored = await parseBackup(text);
    expect(restored.equipment).toEqual([club]);
    expect(restored.equipmentAssignments).toEqual([assignment]);
  });
  it('preserves automatic goal history in v3 and accepts legacy v2', async () => {
    const { dataset } = await baseDataset(10);
    const session = dataset.sessions[0]!;
    const event = {
      club: '7i',
      equipmentId: null,
      revision: 1,
      valueM: 120,
      reason: 'initial' as const,
      status: 'provisional' as const,
      recordedOn: session.date,
      formulaVersion: 'adaptive-1' as const,
      boundary: { date: session.date, time: session.time },
      evidence: [
        {
          sessionId: session.id,
          shotIds: dataset.shots.map((shot) => shot.id),
          date: session.date,
          time: session.time,
          n: 10,
          p80: 110,
        },
      ],
    };
    const text = serializeBackup({ ...dataset, automaticGoalHistory: [event] });
    expect((await parseBackup(text)).automaticGoalHistory).toEqual([event]);
    const v2 = { format: 'shotwise', version: 2, dataset: { ...dataset } };
    expect(
      (await parseBackup(JSON.stringify(v2))).automaticGoalHistory,
    ).toEqual([]);
    const v3 = JSON.parse(text);
    delete v3.dataset.automaticGoalHistory;
    await expect(parseBackup(JSON.stringify(v3))).rejects.toThrow(
      'Unsupported backup version',
    );
  });
  it('round-trips ADR-0008 refit (adaptive-2) events and rejects a lowering refit', async () => {
    const a = await baseDataset(10);
    const b = await baseDataset(10);
    const dataset: Dataset = {
      ...a.dataset,
      sessions: [...a.dataset.sessions, ...b.dataset.sessions],
      shots: [...a.dataset.shots, ...b.dataset.shots],
      imports: [...a.dataset.imports, ...b.dataset.imports],
    };
    const [s1, s2] = dataset.sessions;
    const evidenceOf = (session: (typeof dataset.sessions)[number]) => ({
      sessionId: session.id,
      shotIds: dataset.shots.filter((shot) => shot.sessionId === session.id).map((shot) => shot.id),
      date: session.date,
      time: session.time,
      n: 10,
      p80: 110,
    });
    const base = {
      club: '7i',
      equipmentId: null,
      revision: 1,
      valueM: 120,
      reason: 'initial' as const,
      status: 'established' as const,
      recordedOn: s2!.date,
      formulaVersion: 'adaptive-1' as const,
      boundary: { date: s2!.date, time: null },
      evidence: [evidenceOf(s1!), evidenceOf(s2!)],
    };
    // A refit may raise (or hold) an established goal and carries adaptive-2.
    const refit = { ...base, revision: 2, reason: 'refit' as const, valueM: 125, formulaVersion: 'adaptive-2' as const, unconstrainedValueM: 118 };
    const text = serializeBackup({ ...dataset, automaticGoalHistory: [base, refit] });
    expect((await parseBackup(text)).automaticGoalHistory).toEqual([base, refit]);
    // A refit that would lower the established goal is rejected.
    const lowering = { ...refit, revision: 3, valueM: 119 };
    const bad = serializeBackup({ ...dataset, automaticGoalHistory: [base, refit, lowering] });
    await expect(parseBackup(bad)).rejects.toThrow('invalid automatic goal transition');
    // Legacy adaptive-1 events still round-trip unchanged.
    const legacy = serializeBackup({ ...dataset, automaticGoalHistory: [base] });
    expect((await parseBackup(legacy)).automaticGoalHistory[0]).toMatchObject({
      formulaVersion: 'adaptive-1',
      reason: 'initial',
    });
  });
  it('maps legacy v1 envelopes to empty equipment collections', async () => {
    const { dataset } = await baseDataset();
    const legacy = {
      format: 'shotwise',
      version: 1,
      dataset: {
        version: dataset.version,
        sessions: dataset.sessions,
        shots: dataset.shots,
        imports: dataset.imports,
        events: dataset.events,
      },
    };
    const restored = await parseBackup(JSON.stringify(legacy));
    expect(restored.equipment).toEqual([]);
    expect(restored.equipmentAssignments).toEqual([]);
    expect(restored.shots).toHaveLength(1);
    expect(restored.sessions).toHaveLength(1);
    await expect(
      parseBackup(
        JSON.stringify({
          ...legacy,
          dataset: { ...dataset, equipment: [makeEquipment()] },
        }),
      ),
    ).rejects.toThrow('Unsupported backup version');
  });
  it('rejects v2 datasets without equipment arrays and invalid equipment references', async () => {
    const { dataset, shot } = await baseDataset();
    const withoutArrays = {
      format: 'shotwise',
      version: 2,
      dataset: {
        version: dataset.version,
        sessions: dataset.sessions,
        shots: dataset.shots,
        imports: dataset.imports,
        events: dataset.events,
      },
    };
    await expect(parseBackup(JSON.stringify(withoutArrays))).rejects.toThrow(
      'Unsupported backup version',
    );
    const club = makeEquipment();
    const duplicate = serializeBackup({
      ...dataset,
      equipment: [club, { ...club }],
      equipmentAssignments: [],
      userReferenceValues: [],
      automaticGoalHistory: [],
    });
    await expect(parseBackup(duplicate)).rejects.toThrow('duplicate');
    const orphanEquipment = serializeBackup({
      ...dataset,
      equipment: [club],
      equipmentAssignments: [
        { shotId: shot.id, equipmentId: crypto.randomUUID(), clubLabel: '7i' },
      ],
    });
    await expect(parseBackup(orphanEquipment)).rejects.toThrow('references');
    const orphanShot = serializeBackup({
      ...dataset,
      equipment: [club],
      equipmentAssignments: [
        {
          shotId: crypto.randomUUID(),
          equipmentId: club.id,
          clubLabel: '7i',
        },
      ],
    });
    await expect(parseBackup(orphanShot)).rejects.toThrow('references');
  });
  it('preserves assignments that no longer match a corrected club for review', async () => {
    const { dataset, shot } = await baseDataset();
    const club = makeEquipment({ inrangeLabel: '7i' });
    const corrected = makeShot({
      ...shot,
      review: { club: { kind: 'corrected', club: 'PW' } },
    });
    const mismatched = serializeBackup({
      ...dataset,
      shots: [corrected],
      equipment: [club],
      equipmentAssignments: [
        { shotId: corrected.id, equipmentId: club.id, clubLabel: '7i' },
      ],
    });
    const restored = await parseBackup(mismatched);
    const restoredShot = restored.shots[0];
    if (!restoredShot) throw new Error('Missing restored shot');
    expect(effectiveClub(restoredShot)).toBe('PW');
    expect(restored.equipmentAssignments).toEqual([
      { shotId: corrected.id, equipmentId: club.id, clubLabel: '7i' },
    ]);
  });
});

describe('repository error mapping', () => {
  const stubClient = (error: unknown) =>
    ({
      rpc: async () => ({ data: null, error }),
    }) as unknown as SupabaseClient<Database>;
  const input = async () => ({
    filename: 'a.csv',
    date: '2026-11-16',
    time: null,
    venue: '',
    notes: '',
    confirmedFull: true,
    allowSameDay: false,
    preview: await parseCsv(new TextEncoder().encode(csvFixture([{}]))),
  });

  it('reports timeouts with recovery guidance for the operation', async () => {
    const repo = createRepository(
      stubClient({
        code: '57014',
        message: 'canceling statement due to statement timeout',
        details: null,
        hint: null,
      }),
    );
    await expect(repo.importCsv(await input())).rejects.toThrow(
      'Import timed out before saving. Retry or choose a smaller export.',
    );
    await expect(
      repo.restore({
        version: 0,
        sessions: [],
        shots: [],
        imports: [],
        events: [],
        equipment: [],
        equipmentAssignments: [],
        userReferenceValues: [],
        automaticGoalHistory: [],
      }),
    ).rejects.toThrow(
      'Restore timed out before saving. Keep your backup file and retry.',
    );
    await expect(repo.load()).rejects.toThrow(
      'Shotwise timed out waiting for the server. Try again.',
    );
  });

  it('passes other database errors through unchanged', async () => {
    const repo = createRepository(
      stubClient({ code: 'P0001', message: 'Invalid import' }),
    );
    await expect(repo.importCsv(await input())).rejects.toThrow(
      'Invalid import',
    );
  });
});
