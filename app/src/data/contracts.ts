import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './database.types';
import type { CsvPreview } from '../domain/csv';
import type {
  AutomaticGoalEvent,
  Dataset,
  Equipment,
  EquipmentAssignmentPreview,
  EquipmentSaveInput,
  Review,
  Session,
  UserReferenceValueRecord,
  UserReferenceValueSaveInput,
} from '../domain/model';
import type { WeatherSnapshot } from '../domain/weather';

export type ImportInput = {
  filename: string;
  date: string;
  time: string | null;
  venue: string;
  /** Optional registry venue id (app/src/domain/venues.ts); null/omitted for custom/unknown venues. */
  venueId?: string | null;
  notes: string;
  confirmedFull: boolean;
  allowSameDay: boolean;
  preview: CsvPreview;
};
export type ReviewChange = {
  shotId: string;
  expectedRevision: number;
  review: Review;
};
export type RevisionInput = { shotId: string; expectedRevision: number };
export class AutomaticGoalConflict extends Error {}

/**
 * The server rejected a weather write because the session metadata (or snapshot
 * revision) changed since the request — a stale in-flight result, not a generic
 * conflict. Preserved as a typed error through the repository adapter so callers
 * can distinguish it from the generic "changed on another device" message.
 */
export class WeatherConflict extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WeatherConflict';
  }
}

export interface Repository {
  load(): Promise<Dataset>;
  importCsv(
    input: ImportInput,
  ): Promise<{ sessionId: string; duplicate: boolean }>;
  review(changes: ReviewChange[]): Promise<void>;
  undo(shots: RevisionInput[]): Promise<void>;
  updateSession(session: Session): Promise<void>;
  saveEquipment(input: EquipmentSaveInput): Promise<Equipment>;
  assignEquipment(input: EquipmentAssignmentPreview): Promise<void>;
  saveUserReferenceValue(
    input: UserReferenceValueSaveInput,
  ): Promise<UserReferenceValueRecord>;
  deleteUserReferenceValue(id: string, expectedRevision: number): Promise<void>;
  appendAutomaticGoals(
    expectedVersion: number,
    events: AutomaticGoalEvent[],
    expectedOwner: string,
  ): Promise<void>;
  /**
   * Idempotent weather snapshot upsert. `revision` is null to create and the
   * previously read revision to update; a conflict rejects without changes.
   * Returns the stored snapshot (with its new revision).
   */
  saveSessionWeather(
    input: Omit<WeatherSnapshot, 'revision'> & { revision: number | null },
  ): Promise<WeatherSnapshot>;
  restore(dataset: Dataset): Promise<void>;
}
export type Backend =
  | {
      kind: 'configured';
      client: SupabaseClient<Database>;
      repository: Repository;
    }
  | { kind: 'unconfigured' };
