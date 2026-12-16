# ADR 0012 — Private reference library

Use opt-in IndexedDB with one versioned document per Supabase project URL and authenticated user. File-only use requires repeated imports. Supabase would sync devices but would require upload rights, database access controls, conflict handling and backup changes. Browser storage avoids those costs. Use a separate permitted export for transfer. No migration.

A file-level permission covers all its records. Import replaces the preview as a unit to avoid silently extending one permission to another file. Revalidate on load, edit and save. Remember population choices only for the matching saved document. Sign-out unmounts the account view. This is application isolation, without encryption or protection against same-origin scripts or someone controlling the device. Use temporary previews on shared devices.

A published fact, permission to read an article, permission to retain a private record and permission to redistribute a table are different questions. No commercial figures ship. Prefer documented personal measurements or explicit permission covering retention and any transfer. The [Trackman software terms](https://www.trackman.com/legal/software-terms) alone do not establish reuse rights for a published benchmark collection. See [the file contract](../benchmark-private.md) for strict cohort matching and descriptive context.
