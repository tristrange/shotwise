import { z } from 'zod';
import {
  parsePrivateReferenceFileText,
  privateReferenceFileSchema,
  type PrivateReferenceFile,
} from '../domain/privateReferences';

export function referenceText(file: PrivateReferenceFile) {
  // Drop derived keys and keep the portable format within the import limit.
  return JSON.stringify(privateReferenceFileSchema.parse(file));
}

const envelope = z.object({
  version: z.literal(1),
  text: z.string(),
  choices: z.record(z.string(), z.string()),
});
type Entry = z.infer<typeof envelope>;

export function readLibrary(value: unknown) {
  if (value === undefined) return null;
  const entry = envelope.parse(value);
  const result = parsePrivateReferenceFileText(entry.text);
  if (!result.file) throw new Error('Invalid saved library');
  return { file: result.file, choices: entry.choices };
}

type Action =
  | { kind: 'load' }
  | {
      kind: 'save';
      file: PrivateReferenceFile;
      choices: Record<string, string>;
    }
  | { kind: 'delete' }
  | {
      kind: 'select';
      file: PrivateReferenceFile;
      club: string;
      population: string;
    };

export async function referenceLibrary(owner: string, action: Action) {
  const key = [import.meta.env.VITE_SUPABASE_URL, owner];
  if (!key[0] || !owner) throw new Error('Missing account');
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('shotwise-private-references', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('libraries');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<ReturnType<typeof readLibrary>>(
      (resolve, reject) => {
        const tx = db.transaction(
          'libraries',
          action.kind === 'load' ? 'readonly' : 'readwrite',
        );
        const store = tx.objectStore('libraries');
        let result: ReturnType<typeof readLibrary> = null;
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error);
        if (action.kind === 'delete') store.delete(key);
        else if (action.kind === 'save') {
          const entry: Entry = {
            version: 1,
            text: referenceText(action.file),
            choices: action.choices,
          };
          readLibrary(entry);
          store.put(entry, key);
        } else {
          const read = store.get(key);
          read.onsuccess = () => {
            try {
              result = readLibrary(read.result);
              // A stale tab cannot recreate a deleted or replaced file.
              if (
                action.kind === 'select' &&
                result &&
                referenceText(action.file) === referenceText(result.file)
              ) {
                store.put(
                  {
                    ...read.result,
                    choices: {
                      ...result.choices,
                      [action.club]: action.population,
                    },
                  },
                  key,
                );
              }
            } catch {
              tx.abort();
            }
          };
        }
      },
    );
  } finally {
    db.close();
  }
}
