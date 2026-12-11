import { VENUES, findVenue } from '../domain/venues';

/**
 * Venue selection for imports and session edits (roadmap W0, ADR-0010).
 *
 * A recognized registry venue can be selected, or a free-text custom venue.
 * Selecting a recognized venue also fills the free-text venue label with its
 * display name so legacy text stays meaningful; the text remains editable and
 * the structured venueId stays the stable reference. The owner's last used
 * venue is remembered by the caller (localStorage), never assigned to
 * historical sessions automatically.
 */
export function VenuePicker({
  venueId,
  venue,
  onChange,
  disabled = false,
}: {
  venueId: string | null | undefined;
  venue: string;
  onChange: (next: { venueId: string | null; venue: string }) => void;
  disabled?: boolean;
}) {
  const selected = venueId ? findVenue(venueId) : null;
  const mode = selected ? selected.id : venue.trim() ? 'custom' : '';
  return (
    <>
      <label>
        Recognized venue
        <select
          value={mode}
          disabled={disabled}
          onChange={(e) => {
            const value = e.target.value;
            if (value === 'custom' || value === '') {
              onChange({ venueId: null, venue });
            } else {
              const venueRecord = findVenue(value);
              onChange({
                venueId: venueRecord?.id ?? null,
                venue: venueRecord?.displayName ?? venue,
              });
            }
          }}
        >
          <option value="">Not a recognized venue</option>
          {VENUES.map((v) => (
            <option key={v.id} value={v.id}>
              {v.displayName}
            </option>
          ))}
          {venueId && !selected && <option value={venueId}>{venueId}</option>}
          {mode === 'custom' && (
            <option value="custom">Custom (text below)</option>
          )}
        </select>
      </label>
      <label>
        Venue
        <input
          value={venue}
          disabled={disabled}
          placeholder="e.g. Copenhagen Driving Range"
          onChange={(e) =>
            onChange({ venueId: venueId ?? null, venue: e.target.value })
          }
        />
      </label>
    </>
  );
}

/** localStorage key for the owner's last selected venue at import time. */
export const LAST_VENUE_STORAGE_KEY = 'shotwise.lastVenueId';

export function rememberLastVenue(venueId: string | null): void {
  try {
    if (venueId) window.localStorage.setItem(LAST_VENUE_STORAGE_KEY, venueId);
    else window.localStorage.removeItem(LAST_VENUE_STORAGE_KEY);
  } catch {
    // Storage unavailable (private mode): remembering is best-effort only.
  }
}

export function recallLastVenue(): string | null {
  try {
    const value = window.localStorage.getItem(LAST_VENUE_STORAGE_KEY);
    return value && findVenue(value) ? value : null;
  } catch {
    return null;
  }
}
