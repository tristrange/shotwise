import { proposeAutomaticGoals } from '../domain/adaptiveGoals';
import type { Dataset } from '../domain/model';
import { AutomaticGoalConflict, type Repository } from './contracts';

/** Run after a successful snapshot load. Goal maintenance has its own recovery path. */
export async function reconcileGoals(
  repository: Pick<Repository, 'appendAutomaticGoals' | 'load'>,
  initial: Dataset,
  owner: string,
  today: string,
  isCurrent: () => boolean,
): Promise<{ data: Dataset; pending: boolean }> {
  let data = initial;
  for (let attempt = 0; attempt < 2 && isCurrent(); attempt++) {
    try {
      const events = proposeAutomaticGoals(data, today);
      if (!events.length) return { data, pending: false };
      await repository.appendAutomaticGoals(data.version, events, owner);
      if (isCurrent()) data = await repository.load();
      return { data, pending: false };
    } catch (error) {
      if (!(error instanceof AutomaticGoalConflict) || attempt > 0 || !isCurrent()) break;
      try {
        data = await repository.load();
      } catch {
        break;
      }
    }
  }
  return { data, pending: true };
}
