import { z } from 'zod';
import {
  automaticGoalEventSchema,
  datasetSchema,
  parsedShotSchema,
  type Dataset,
} from './model';
import { weatherSnapshotSchema } from './weather';
import { fromBase64, PARSER_VERSION, parseCsv } from './csv';

export function serializeBackup(dataset: Dataset): string {
  return JSON.stringify(
    {
      format: 'shotwise',
      version: 4,
      exportedAt: new Date().toISOString(),
      dataset,
    },
    null,
    2,
  );
}
export async function parseBackup(text: string): Promise<Dataset> {
  if (text.length > 100 * 1024 * 1024)
    throw new Error('Backup exceeds the 100 MB browser restore limit.');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('This file is not valid JSON. Choose a Shotwise backup.');
  }
  // V4 requires the weather snapshot collection. Legacy v1–v3 backups
  // receive an empty collection.
  const current = z
    .object({
      format: z.literal('shotwise'),
      version: z.literal(4),
      dataset: datasetSchema.extend({
        sessionWeather: z.array(weatherSnapshotSchema),
      }),
    })
    .safeParse(value);
  let data: Dataset;
  if (current.success) {
    data = current.data.dataset;
  } else {
    const v3 = z
      .object({
        format: z.literal('shotwise'),
        version: z.literal(3),
        dataset: datasetSchema.omit({ sessionWeather: true }).extend({
          automaticGoalHistory: z.array(automaticGoalEventSchema),
        }),
      })
      .safeParse(value);
    if (v3.success) {
      data = { ...v3.data.dataset, sessionWeather: [] };
    } else {
      const v2 = z
        .object({
          format: z.literal('shotwise'),
          version: z.literal(2),
          dataset: datasetSchema.omit({
            automaticGoalHistory: true,
            sessionWeather: true,
          }),
        })
        .safeParse(value);
      if (v2.success) {
        data = {
          ...v2.data.dataset,
          automaticGoalHistory: [],
          sessionWeather: [],
        };
      } else {
        const legacy = z
          .object({
            format: z.literal('shotwise'),
            version: z.literal(1),
            dataset: datasetSchema
              .omit({
                equipment: true,
                equipmentAssignments: true,
                sessionWeather: true,
              })
              .strict(),
          })
          .safeParse(value);
        if (!legacy.success)
          throw new Error(
            'Unsupported backup version or invalid Shotwise data.',
          );
        data = {
          ...legacy.data.dataset,
          equipment: [],
          equipmentAssignments: [],
          sessionWeather: [],
        };
      }
    }
  }
  for (const rows of [
    data.sessions,
    data.shots,
    data.imports,
    data.events,
    data.equipment,
    data.userReferenceValues,
  ]) {
    if (new Set(rows.map((row) => row.id)).size !== rows.length)
      throw new Error('Backup contains duplicate record IDs.');
  }
  if (
    new Set(data.equipmentAssignments.map((row) => row.shotId)).size !==
    data.equipmentAssignments.length
  )
    throw new Error('Backup contains duplicate assignment shot IDs.');
  if (
    new Set(
      data.userReferenceValues.map(
        (row) => `${row.metric}:${row.club.toLowerCase()}`,
      ),
    ).size !== data.userReferenceValues.length
  )
    throw new Error('Backup contains duplicate club reference values.');
  const goalKeys = new Set<string>();
  for (const event of data.automaticGoalHistory) {
    const key = JSON.stringify([event.club, event.equipmentId, event.revision]);
    if (goalKeys.has(key))
      throw new Error('Backup contains duplicate automatic goal revisions.');
    goalKeys.add(key);
  }
  const sessions = new Set(data.sessions.map((s) => s.id));
  if (
    new Set(data.sessionWeather.map((w) => w.sessionId)).size !==
      data.sessionWeather.length ||
    data.sessionWeather.some((w) => !sessions.has(w.sessionId))
  )
    throw new Error('Backup has duplicate or dangling weather snapshots.');
  const shots = new Map(data.shots.map((s) => [s.id, s]));
  const equipment = new Set(data.equipment.map((e) => e.id));
  const goalSeries = new Map<string, typeof data.automaticGoalHistory>();
  for (const event of data.automaticGoalHistory) {
    const key = JSON.stringify([event.club, event.equipmentId]);
    const events = goalSeries.get(key) ?? [];
    events.push(event);
    goalSeries.set(key, events);
    if (
      (event.equipmentId !== null && !equipment.has(event.equipmentId)) ||
      event.evidence.some(
        (visit) =>
          !sessions.has(visit.sessionId) ||
          visit.shotIds.some(
            (id) => shots.get(id)?.sessionId !== visit.sessionId,
          ),
      )
    )
      throw new Error('Backup has broken automatic goal references.');
  }
  for (const events of goalSeries.values()) {
    events.sort((a, b) => a.revision - b.revision);
    const usedVisits = new Set<string>();
    for (let index = 0; index < events.length; index++) {
      const event = events[index]!;
      const previous = events[index - 1];
      const later = (
        visit: { date: string; time: string | null },
        boundary: { date: string; time: string | null },
      ) =>
        visit.date > boundary.date ||
        (visit.date === boundary.date &&
          visit.time !== null &&
          boundary.time !== null &&
          visit.time > boundary.time);
      if (
        event.revision !== index + 1 ||
        (!previous && event.reason !== 'initial')
      )
        throw new Error('Backup has an invalid automatic goal revision.');
      if (previous) {
        const sameBoundary =
          JSON.stringify(event.boundary) === JSON.stringify(previous.boundary);
        const laterBoundary =
          later(event.boundary, previous.boundary) ||
          (event.boundary.date === previous.boundary.date &&
            event.boundary.time === null &&
            previous.boundary.time !== null);
        const established =
          event.reason === 'established' &&
          previous.status === 'provisional' &&
          event.status === 'established' &&
          event.valueM === previous.valueM;
        const sortedP80 = event.evidence
          .map((visit) => visit.p80)
          .sort((a, b) => a - b);
        const median = sortedP80[1];
        const increase =
          event.reason === 'increase' &&
          event.valueM > previous.valueM &&
          previous.status === 'established' &&
          event.status === 'established' &&
          median !== undefined &&
          median >= previous.valueM + Math.max(3, previous.valueM * 0.03) &&
          // ADR-0007 §2: a chain-clamped increase keeps the raw median in
          // unconstrainedValueM and may record a lower clamped valueM.
          (event.valueM === Math.round(median) ||
            (event.unconstrainedValueM === Math.round(median) &&
              event.valueM <= event.unconstrainedValueM)) &&
          event.evidence.every(
            (visit) =>
              !usedVisits.has(visit.sessionId.toLowerCase()) &&
              later(visit, previous.boundary),
          );
        // ADR-0007 §1: recalibration is an explicit evidence-quality correction
        // of an established goal; its value may move in either direction.
        const recalibration =
          event.reason === 'recalibration' &&
          previous.status === 'established' &&
          event.status === 'established';
        // ADR-0007 §2: a constraint adjustment raises an established goal to
        // satisfy the iron-chain ordering; it never lowers one.
        const constraint =
          event.reason === 'constraint' &&
          previous.status === 'established' &&
          event.status === 'established' &&
          event.valueM >= previous.valueM;
        // ADR-0008: a bag-aware methodology refit never lowers a valid
        // established goal — the recorded value is max(fitted, previous) —
        // and preserves the independent raw estimate in unconstrainedValueM.
        const refit =
          event.reason === 'refit' &&
          previous.status === 'established' &&
          event.status === 'established' &&
          event.valueM >= previous.valueM &&
          event.formulaVersion === 'adaptive-2';
        if (
          (!sameBoundary && !laterBoundary) ||
          (!established && !increase && !recalibration && !constraint && !refit)
        )
          throw new Error('Backup has an invalid automatic goal transition.');
      }
      for (const visit of event.evidence)
        usedVisits.add(visit.sessionId.toLowerCase());
    }
  }
  if (
    data.imports.length !== sessions.size ||
    new Set(data.imports.map((i) => i.sessionId)).size !== sessions.size
  )
    throw new Error('Every session needs exactly one original import.');
  if (
    data.shots.some((s) => !sessions.has(s.sessionId)) ||
    data.imports.some((i) => !sessions.has(i.sessionId)) ||
    data.events.some((e) => !shots.has(e.shotId)) ||
    data.equipmentAssignments.some(
      (a) => !shots.has(a.shotId) || !equipment.has(a.equipmentId),
    )
  )
    throw new Error(
      'Backup has broken session, review, or equipment references.',
    );
  for (const original of data.imports) {
    if (original.parserVersion !== PARSER_VERSION)
      throw new Error('This backup uses an unsupported parser version.');
    let parsed;
    try {
      parsed = await parseCsv(fromBase64(original.originalBase64));
    } catch {
      throw new Error('An original CSV in this backup could not be verified.');
    }
    if (
      parsed.fileHash !== original.fileHash ||
      parsed.contentHash !== original.contentHash
    )
      throw new Error('Original CSV hash mismatch. The backup may be damaged.');
    const saved = data.shots
      .filter((s) => s.sessionId === original.sessionId)
      .sort((a, b) => a.rowIndex - b.rowIndex)
      .map((s) => parsedShotSchema.parse(s));
    const canonical = (shots: typeof saved) =>
      JSON.stringify(
        shots.map((s) => ({
          ...s,
          raw: Object.fromEntries(
            Object.entries(s.raw).sort(([a], [b]) => a.localeCompare(b)),
          ),
        })),
      );
    if (canonical(saved) !== canonical(parsed.shots))
      throw new Error('Saved shot measurements do not match the original CSV.');
  }
  return data;
}
