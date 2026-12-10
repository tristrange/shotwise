import { parseBackup } from '../domain/backup';
import { csvExportsToDataset } from '../domain/caddie/readiness';
import type { Dataset } from '../domain/model';

const MAX_FILE_BATCH = 32 * 1024 * 1024;

export async function readReadinessFiles(
  files: readonly File[],
): Promise<Dataset> {
  const size = files.reduce((total, file) => total + file.size, 0);
  if (size > MAX_FILE_BATCH)
    throw new RangeError('Choose files totalling at most 32 MB.');
  if (files.length === 1 && files[0]?.name.toLowerCase().endsWith('.json'))
    return parseBackup(await files[0].text());
  if (files.some((file) => !file.name.toLowerCase().endsWith('.csv')))
    throw new Error('Choose dated Inrange CSVs or one Shotwise backup.');
  const inputs = await Promise.all(
    files.map(async (file) => ({
      name: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
    })),
  );
  return (await csvExportsToDataset(inputs)).data;
}
