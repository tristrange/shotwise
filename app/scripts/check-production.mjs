import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Check every emitted chunk, including lazy routes and copied public assets.
for (const path of readdirSync('dist', { recursive: true, withFileTypes: true })) {
  if (!path.isFile()) continue;
  const file = join(path.parentPath, path.name);
  if (
    /caddie\.html|NormalizationLab|CaddieLab/i.test(path.name) ||
    /Caddie Lab|#normalization-lab|Loading normalization lab|DATAFORDELER_APIKEY|wms\.datafordeler\.dk/.test(
      readFileSync(file, 'utf8'),
    )
  ) {
    throw new Error('Development-only content in production output: ' + file);
  }
}
