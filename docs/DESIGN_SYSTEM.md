# Range interface

Show the measurement first. Use units, comparisons and compact visual evidence. Keep actionable findings, missing-data states and the reason for withholding a score visible. Put detailed sample composition, provenance and methodology in touch-accessible disclosure. Avoid repeating filters already visible above a card.

## Building blocks

- [Tokens](../app/src/styles/tokens.css) own semantic surfaces, text, brand, data and status colours, typography (Instrument Sans and Newsreader), spacing and radii. Light defaults and dark overrides use the root theme attribute. [Theme selection](../app/src/theme.ts) follows system preference unless a saved choice overrides it. Check both themes and provide non-colour cues.
- Use [shared components](../app/src/components/ds/) for cards, metric grids, badges, form controls, empty/loading states, dialogs, disclosures and help popovers. [Base](../app/src/styles/base.css) and [component styles](../app/src/styles/ds.css) complement [screen layouts](../app/src/styles.css). Keep native labels, visible focus, keyboard operation and focus return. Aim for 44 px touch targets. Hover alone cannot carry essential information.
- Use [chart components](../app/src/components/charts/) for trends, distributions, dispersion and ratings. Preserve scale and unit, distinguish medians from tails and gaps from zeroes. Expose measured and omitted counts. Provide keyboard and table access to exact shots, including overlapping points. Keep large plots out of long tab sequences.

## Navigation and installation

[App navigation](../app/src/App.tsx) uses hashes for deep links. At widths up to 1000 px the sidebar gives way to Home, Clubs, Progress, Sessions and More along the bottom, with secondary navigation for Clubs and More. Preserve history, selected club and scroll behavior on back/forward. Wrap control groups and contain wide tables or plots within their own scrolling region. Test at 320 and 390 px for clipped actions and page-wide overflow.

On a supported browser open the deployed URL and use Install or Add to Home Screen (on iPhone use Share). The [manifest](../app/public/manifest.webmanifest) requests standalone presentation with relative start and scope for the Pages subpath. [HTML](../app/index.html) supplies Apple metadata and viewport-fit=cover. Mobile header and content account for top and side insets. Bottom navigation and content clearance include the home indicator inset. Check portrait and landscape with the keyboard open.

There is no service worker, managed offline shell or queued offline sync. An already loaded view can retain in-memory values and the saved private library is browser-local. Cold launch and reload are unreliable offline. Sign-in, fetching history, saving and weather retrieval require connectivity. On reconnect verify saved state before retrying. See [device acceptance](verification.md#device-acceptance).
