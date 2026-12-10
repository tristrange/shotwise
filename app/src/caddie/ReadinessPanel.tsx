import { useMemo, useState, type ChangeEvent } from 'react';
import { Badge, Button, Disclosure, Select } from '../components/ds';
import {
  READINESS_POLICIES,
  type ReadinessBlock,
  type ReadinessPolicy,
} from '../domain/caddie/readiness';
import { effectiveClub, type Dataset } from '../domain/model';
import { readReadinessFiles } from './readinessFiles';
import { clubReadinessView } from './readinessView';

const policies = [
  { value: 'confirmed-physical', label: 'Confirmed intent + physical club' },
  {
    value: 'confirmed-incl-block-unassigned',
    label: 'Confirmed intent + blocks',
  },
  { value: 'assessed-full', label: 'Include assessed intent' },
] satisfies { value: ReadinessPolicy; label: string }[];

export function ReadinessPanel() {
  const [data, setData] = useState<Dataset>();
  const [blocks, setBlocks] = useState<ReadinessBlock[]>([]);
  const [sessionId, setSessionId] = useState('');
  const [blockClub, setBlockClub] = useState('');
  const [policy, setPolicy] = useState<ReadinessPolicy>('assessed-full');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const rows = useMemo(
    () => (data ? clubReadinessView(data, blocks) : []),
    [data, blocks],
  );
  const sessions = useMemo(
    () =>
      data?.sessions
        .filter(({ archived }) => !archived)
        .sort((a, b) => b.date.localeCompare(a.date)) ?? [],
    [data],
  );
  const selection = sessions.find(({ id }) => id === sessionId) ?? sessions[0];
  const sessionClubs =
    data && selection
      ? [
          ...new Set(
            data.shots
              .filter((shot) => shot.sessionId === selection.id)
              .map(effectiveClub),
          ),
        ]
      : [];
  const selectedClub = sessionClubs.includes(blockClub) ? blockClub : '';
  const sessionOptions = sessions.map(({ id, date, time, venue }, index) => ({
    value: id,
    label: [
      date,
      time,
      venue ||
        (sessions.filter((session) => session.date === date).length > 1
          ? `Visit ${index + 1}`
          : ''),
    ]
      .filter(Boolean)
      .join(' · '),
  }));

  async function load(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length) return;
    setBusy(true);
    setError('');
    try {
      const loaded = await readReadinessFiles(files);
      setData(loaded);
      setBlocks([]);
      setSessionId('');
      setBlockClub('');
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : 'These files could not be read.',
      );
    } finally {
      setBusy(false);
    }
  }

  function addBlock() {
    if (!data || !selection) return;
    const shotIds = data.shots
      .filter(
        (shot) =>
          shot.sessionId === selection.id &&
          (!selectedClub || effectiveClub(shot) === selectedClub),
      )
      .map(({ id }) => id);
    const id = `${selection.id}:${selectedClub}`;
    const label = `${sessionOptions.find((option) => option.value === selection.id)?.label ?? selection.date} · ${selectedClub || 'All clubs'}`;
    if (shotIds.length)
      setBlocks((current) => [
        ...current.filter((block) => block.id !== id),
        { id, label, shotIds, intent: 'full' },
      ]);
  }

  return (
    <div className="readiness-panel">
      <label className="local-file">
        Load dated Inrange CSVs or one Shotwise backup
        <input
          type="file"
          accept=".csv,.json"
          multiple
          onChange={load}
          disabled={busy}
        />
      </label>
      {busy && <p role="status">Reading practice evidence…</p>}
      {error && <p role="alert">{error}</p>}
      {!data && (
        <p>
          Files stay in this tab. A backup includes saved intent and equipment
          reviews.
        </p>
      )}
      {data && (
        <>
          <div className="readiness-head">
            <Badge tone="warn">Exploratory range-ball basis</Badge>
            <Badge tone="neutral">Verified prediction withheld</Badge>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setData(undefined);
                setBlocks([]);
                setError('');
              }}
            >
              Clear files
            </Button>
          </div>
          <Select
            label="Admission policy"
            value={policy}
            onChange={setPolicy}
            options={policies}
          />
          <p className="readiness-policy-count">
            {rows.filter((row) => row.tiers[policy].eligible).length} of{' '}
            {rows.length} club populations meet the sample gate.
          </p>
          <div className="readiness-rows">
            {rows.map((row) => {
              const tier = row.tiers[policy];
              return (
                <details key={row.id} className="readiness-row">
                  <summary>
                    <span>
                      <strong>{row.label}</strong>
                      <small>{row.equipment}</small>
                    </span>
                    <span>
                      <strong>{tier.paired} pairs</strong>
                      <small>{tier.qualifyingVisits} qualifying dates</small>
                    </span>
                    <Badge tone={tier.eligible ? 'pos' : 'neutral'}>
                      {tier.eligible ? 'Exploratory' : 'Withheld'}
                    </Badge>
                  </summary>
                  <dl className="readiness-counts">
                    <div>
                      <dt>Available pairs</dt>
                      <dd>{tier.availablePairs}</dd>
                    </div>
                    <div>
                      <dt>Dates with pairs</dt>
                      <dd>{tier.availableDates}</dd>
                    </div>
                    <div>
                      <dt>Basis mismatch</dt>
                      <dd>{tier.incompatible}</dd>
                    </div>
                    <div>
                      <dt>Missing pair</dt>
                      <dd>{tier.missing}</dd>
                    </div>
                    <div>
                      <dt>Confirmed full</dt>
                      <dd>{tier.confirmed}</dd>
                    </div>
                    <div>
                      <dt>Block full</dt>
                      <dd>{tier.blockFull}</dd>
                    </div>
                    <div>
                      <dt>Assessed full</dt>
                      <dd>{tier.assessed}</dd>
                    </div>
                    <div>
                      <dt>Partial</dt>
                      <dd>{tier.partial}</dd>
                    </div>
                    <div>
                      <dt>Unknown intent</dt>
                      <dd>{tier.unknown}</dd>
                    </div>
                    <div>
                      <dt>Mishit retained</dt>
                      <dd>{tier.mishits}</dd>
                    </div>
                    <div>
                      <dt>Uncertain contact</dt>
                      <dd>{tier.uncertainContact}</dd>
                    </div>
                  </dl>
                  {row.reason && <p>{row.reason}</p>}
                </details>
              );
            })}
          </div>
          {selection && (
            <Disclosure
              className="caddie-details"
              summary="Confirm a full-swing practice block"
            >
              <div className="control-pair">
                <Select
                  label="Practice session"
                  value={selection.id}
                  onChange={setSessionId}
                  options={sessionOptions}
                />
                <Select
                  label="Block club"
                  value={selectedClub}
                  onChange={setBlockClub}
                  options={[
                    { value: '', label: 'Whole session' },
                    ...sessionClubs.map((club) => ({
                      value: club,
                      label: club,
                    })),
                  ]}
                />
              </div>
              <p>
                Use this when the block was intended as full swings. Individual
                intent overrides still apply.
              </p>
              <Button variant="secondary" onClick={addBlock}>
                Confirm full intent
              </Button>
              {blocks.length > 0 && (
                <ul className="readiness-blocks">
                  {blocks.map((block) => (
                    <li key={block.id}>
                      {block.label}
                      <Button
                        variant="secondary"
                        onClick={() =>
                          setBlocks((current) =>
                            current.filter(({ id }) => id !== block.id),
                          )
                        }
                        aria-label={`Remove confirmation for ${block.label}`}
                      >
                        Remove
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </Disclosure>
          )}
          <Disclosure
            className="caddie-details"
            summary="About the admission policies"
          >
            <p>
              Exploratory readiness uses range carry and From Centre under a
              tentative same-endpoint interpretation. Dates come from the backup
              or the CSV filenames. A candidate fit requires at least 30 pairs
              across three dates with five pairs each. Range compatibility and
              on-course transfer still need validation.
            </p>
            <ul className="readiness-policy-list">
              {READINESS_POLICIES.map((id) => (
                <li key={id}>
                  {policies.find((policy) => policy.value === id)?.label} ·{' '}
                  {rows.filter((row) => row.tiers[id].eligible).length}{' '}
                  populations
                </li>
              ))}
            </ul>
          </Disclosure>
        </>
      )}
    </div>
  );
}
