import { useEffect, useState } from 'react';
import { referenceLibrary, referenceText } from '../data/referenceLibrary';
import {
  parsePrivateReferenceFileText,
  type ParsePrivateReferenceFileResult,
  type PrivateReferenceFile,
} from '../domain/privateReferences';
import { PrivateReferenceImport } from './PrivateBenchmark';
import { Button } from './ds';

function download(file: PrivateReferenceFile) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(
    new Blob([referenceText(file)], { type: 'application/json' }),
  );
  link.download = 'shotwise-private-references.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// Mounted inside the authenticated user key in App, so a change of owner
// drops all transient state and invalidates the previous load.
export function useReferenceLibrary(owner: string) {
  const [file, setFile] = useState<PrivateReferenceFile | null>(null);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [problems, setProblems] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [stored, setStored] = useState(false);
  const [busy, setBusy] = useState(true);
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    let live = true;
    referenceLibrary(owner, { kind: 'load' })
      .then((entry) => {
        if (!live || !entry) return;
        setFile(entry.file);
        setChoices(entry.choices);
        setSaved(true);
        setStored(true);
      })
      .catch(() => {
        if (live) {
          setProblems([
            'Could not open saved references. You can still import for this visit.',
          ]);
          setStored(true);
        }
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [owner]);

  function replace(result: ParsePrivateReferenceFileResult) {
    setProblems(result.problems);
    if (!result.file) return;
    setAllowed(false);
    setSaved(false);
    setFile(result.file);
    setChoices({});
  }
  async function persist(next: PrivateReferenceFile | null) {
    setBusy(true);
    try {
      await referenceLibrary(
        owner,
        next ? { kind: 'save', file: next, choices } : { kind: 'delete' },
      );
      setSaved(!!next);
      setStored(!!next);
      setAllowed(false);
      if (!next) {
        setFile(null);
        setChoices({});
      }
      setProblems([]);
    } catch {
      setProblems([
        'Could not update browser storage. Export a copy before leaving.',
      ]);
    } finally {
      setBusy(false);
    }
  }
  function select(club: string, population: string) {
    setChoices((m) => ({ ...m, [club]: population }));
    if (file && saved)
      void referenceLibrary(owner, {
        kind: 'select',
        file,
        club,
        population,
      }).catch(() => setProblems(['Could not remember this selection.']));
  }
  const controls = busy ? (
    <p role="status">Opening private library…</p>
  ) : (
    <>
      <PrivateReferenceImport
        file={file}
        problems={problems}
        onImport={replace}
        onClear={() => {
          setFile(null);
          setChoices({});
          setAllowed(false);
          setSaved(false);
          setProblems([]);
        }}
      />
      {file && (
        <div className="bp-library">
          <div className="bp-import-row">
            <span role="status">
              {saved ? 'Saved in this browser' : 'Temporary preview'}
            </span>
            <Button small variant="secondary" onClick={() => download(file)}>
              Export references
            </Button>
          </div>
          <details>
            <summary>Edit or remove records</summary>
            {file.records.map((r, i) => (
              <form
                key={JSON.stringify(r)}
                onSubmit={(event) => {
                  event.preventDefault();
                  const text = new FormData(event.currentTarget).get('record');
                  try {
                    const records = [...file.records];
                    records[i] = JSON.parse(String(text));
                    replace(
                      parsePrivateReferenceFileText(
                        JSON.stringify({
                          ...file,
                          records: records.map((row) => ({
                            ...row,
                            clubKey: undefined,
                          })),
                        }),
                      ),
                    );
                  } catch {
                    setProblems(['Invalid record JSON.']);
                  }
                }}
              >
                <label>
                  {r.club} · {r.population.label} · {r.statistic} {r.metric}
                  <textarea
                    name="record"
                    rows={6}
                    defaultValue={JSON.stringify(
                      { ...r, clubKey: undefined },
                      null,
                      2,
                    )}
                  />
                </label>
                <Button small type="submit">
                  Preview edit
                </Button>
                {file.records.length > 1 && (
                  <Button
                    small
                    variant="secondary"
                    onClick={() =>
                      replace({
                        ok: true,
                        file: {
                          ...file,
                          records: file.records.filter(
                            (_, index) => index !== i,
                          ),
                        },
                        problems: [],
                      })
                    }
                  >
                    Remove from preview
                  </Button>
                )}
              </form>
            ))}
          </details>
          {!saved && (
            <>
              <label>
                <input
                  type="checkbox"
                  checked={allowed}
                  onChange={(e) => setAllowed(e.target.checked)}
                />{' '}
                I have permission to store these records on this private device.
              </label>
              <Button
                small
                disabled={!allowed}
                onClick={() => void persist(file)}
              >
                {stored ? 'Replace saved library' : 'Save in this browser'}
              </Button>
            </>
          )}
        </div>
      )}
      {stored && (
        <details>
          <summary>Manage saved library</summary>
          <p>
            Saved for this account on this browser only. Clearing the preview
            keeps the saved copy. Deleting removes it and closes the preview.
          </p>
          <Button small variant="secondary" onClick={() => void persist(null)}>
            Delete saved library
          </Button>
        </details>
      )}
    </>
  );
  return { file, choices, select, controls };
}
