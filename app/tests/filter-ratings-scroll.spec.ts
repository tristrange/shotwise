import { test as base, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { localStack } from './local';
import { csvFixture } from '../src/domain/fixtures';
import { localToday, shiftDate } from '../src/domain/model';
import { parseCsv } from '../src/domain/csv';
import { createRepository } from '../src/data/repository';

const stack = localStack();
const admin = createClient(stack.API_URL, stack.SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
type Account = {
  id: string;
  email: string;
  password: string;
  repository: ReturnType<typeof createRepository>;
};
const test = base.extend<{ account: Account }>({
  account: async ({ browserName }, use) => {
    const email = `shotwise-${browserName}-${crypto.randomUUID()}@example.test`;
    const password = crypto.randomUUID() + 'Aa1!';
    const result = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (result.error || !result.data.user)
      throw new Error('Could not provision local acceptance user.');
    const client = createClient(stack.API_URL, stack.PUBLISHABLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const login = await client.auth.signInWithPassword({ email, password });
    if (login.error) throw login.error;
    await use({
      id: result.data.user.id,
      email,
      password,
      repository: createRepository(client),
    });
    await admin.auth.admin.deleteUser(result.data.user.id);
  },
});

async function login(page: Page, account: Account) {
  await page.goto('/');
  await page.getByLabel('Email', { exact: true }).fill(account.email);
  await page.getByLabel('Password', { exact: true }).fill(account.password);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Overview', exact: true }),
  ).toBeVisible();
}

/**
 * A bag with enough reviewed shots per club that every performance mode keeps
 * the club cards (and the page tall), plus five reviewed mishits per club
 * that the likely-mishit filter removes. A personal carry goal per club gives
 * each club a distance reference, so the canonical rating is a full composite.
 * An older session makes All-time change the content above the controls.
 */
async function seedBag(account: Account) {
  const clubs: Record<string, number> = { D: 250, '5i': 180, '7i': 160, PW: 125 };
  const rows: Record<string, string>[] = [];
  for (const [club, base] of Object.entries(clubs)) {
    for (let i = 0; i < 30; i++) {
      const carry = base - 20 + (i % 12) - 4;
      rows.push({
        Club: club,
        'Carry Dist. Range (m)': String(Math.round(carry * 0.8)),
        'Flat Carry Dist. Range (m)': String(Math.round(carry * 0.82)),
        'Flat Carry Dist. Premium (m)': String(carry),
        'Ball Speed (kph)': String(Math.round(carry * 1.35)),
        'Ball Speed (kph) Premium': String(Math.round(carry * 1.4)),
        'From Centre (m)': String((i % 9) - 4),
      });
    }
    // Reviewed mishits: short, slow, offline — the likely-mishit filter removes them.
    for (let i = 0; i < 5; i++) {
      rows.push({
        Club: club,
        'Carry Dist. Range (m)': '35',
        'Flat Carry Dist. Range (m)': '36',
        'Flat Carry Dist. Premium (m)': String(38 + i),
        'Ball Speed (kph)': '88',
        'Ball Speed (kph) Premium': '90',
        'From Centre (m)': '14',
      });
    }
  }
  const result = await account.repository.importCsv({
    filename: 'bag.csv',
    date: localToday(),
    time: null,
    venue: 'Main range',
    notes: '',
    confirmedFull: false,
    allowSameDay: false,
    preview: await parseCsv(new TextEncoder().encode(csvFixture(rows))),
  });
  // Review every shot of the new session: full swing; the last five rows per
  // club are mishits, everything else typical contact.
  const loaded = await account.repository.load();
  const sessionShots = loaded.shots.filter((s) => s.sessionId === result.sessionId);
  const byClub = new Map<string, typeof sessionShots>();
  for (const shot of sessionShots) {
    const club = shot.recordedClub;
    byClub.set(club, [...(byClub.get(club) ?? []), shot]);
  }
  const changes = sessionShots.map((shot) => {
    const clubShots = byClub.get(shot.recordedClub) ?? [];
    const mishit = clubShots.indexOf(shot) >= clubShots.length - 5;
    return {
      shotId: shot.id,
      expectedRevision: shot.revision,
      review: {
        ...shot.review,
        intent: 'full' as const,
        contact: (mishit ? 'mishit' : 'typical') as 'mishit' | 'typical',
        // Confirm the recorded club so the sequence rule's wrong-club
        // suspicion can never drop these rows from club views.
        club: { kind: 'confirmed' } as const,
      },
    };
  });
  await account.repository.review(changes);
  // A personal carry goal per club gives the distance category a reference.
  for (const [club, goal] of Object.entries(clubs)) {
    await account.repository.saveUserReferenceValue({
      id: crypto.randomUUID(),
      club,
      metric: 'carry',
      valueM: goal,
      note: null,
      basis: 'premium-flat',
      source: 'manual',
      referenceType: 'goal',
      statistic: 'p80',
      recordedOn: localToday(),
      equipmentId: null,
      revision: null,
    });
  }
  // An older session so All-time changes the hero/metrics above the controls.
  const oldRows = Array.from({ length: 14 }, (_, i) => ({
    Club: '9i',
    'Carry Dist. Range (m)': String(110 + (i % 5)),
    'Flat Carry Dist. Range (m)': String(112 + (i % 5)),
    'Flat Carry Dist. Premium (m)': String(128 + (i % 5)),
    'Ball Speed (kph)': '190',
    'Ball Speed (kph) Premium': '195',
    'From Centre (m)': '3',
  }));
  await account.repository.importCsv({
    filename: 'old.csv',
    date: shiftDate(localToday(), -90),
    time: null,
    venue: 'Old range',
    notes: '',
    confirmedFull: false,
    allowSameDay: false,
    preview: await parseCsv(new TextEncoder().encode(csvFixture(oldRows))),
  });
}

function cardFor(page: Page, club: string) {
  return page
    .getByRole('list', { name: 'Your clubs' })
    .getByRole('listitem')
    .filter({ has: page.locator('.club-badge', { hasText: new RegExp(`^${club}$`, 'i') }) });
}

/** Caption format of the signed difference under a filtered ring. */
function signedDelta(shown: number, canonical: number) {
  const d = shown - canonical;
  return d === 0 ? '±0' : d > 0 ? `+${d}` : `−${-d}`;
}

/**
 * Asserts the ring shows the filtered-view diagnostic with the canonical
 * overall rating in its accessible name, and that the caption underneath is
 * the signed difference vs the canonical rating (both composites are full 4/4
 * in this fixture, so the difference is comparable). Returns the parsed
 * filtered/canonical values.
 */
async function expectFilteredRing(ring: ReturnType<Page['locator']>) {
  const label = (await ring.getAttribute('aria-label')) ?? '';
  const m = label.match(/filtered-view rating (\d+) of 100; overall rating (\d+) of 100/);
  expect(m, `ring aria-label should quote both ratings: ${label}`).not.toBeNull();
  return { shown: Number(m![1]), canonical: Number(m![2]), label };
}

test('club card ring shows the filter-responsive diagnostic with the canonical rating as reference', async ({
  page,
  account,
}) => {
  await seedBag(account);
  await login(page, account);
  const card = cardFor(page, '7i');
  const ring = card.locator('.ds-score-ring');
  await expect(ring).toBeVisible();
  // No filter active: the canonical overall rating is shown, no filtered marker.
  await expect(ring).toHaveAttribute('aria-label', /^7i overall rating \d+ of 100/);
  await expect(card.locator('.club-ring-sub')).toHaveCount(0);
  const canonicalLabel = await ring.getAttribute('aria-label');
  const canonicalValue = await ring.locator('.ring-value').textContent();
  const shotsBefore = await card.locator('.club-shots').textContent();

  // Likely-mishit exclusion active: the ring switches to the filtered view and
  // quotes the canonical overall rating in its accessible name; the caption
  // underneath is the signed difference vs that canonical rating.
  await page
    .getByRole('button', { name: 'Hide likely mishits', exact: true })
    .click();
  await expect(card.locator('.club-shots')).not.toHaveText(shotsBefore!);
  const filtered = await expectFilteredRing(ring);
  expect(filtered.canonical).toBe(Number(canonicalValue));
  expect(canonicalLabel).toContain(`overall rating ${canonicalValue} of 100`);
  await expect(card.locator('.club-ring-sub')).toHaveText(
    signedDelta(filtered.shown, filtered.canonical),
  );

  // The breakdown does not repeat the ring's overall score and carries no
  // filtered-view paragraph; the filtered-view explanation, the all-shots
  // comparison and the reliability exception live in the info popover.
  await card.getByRole('button', { name: /7i/ }).first().click();
  const breakdown = card.locator('.rating-breakdown');
  await expect(breakdown).not.toContainText('Overall');
  await expect(breakdown).not.toContainText('filtered view');
  // Directional measurements use the compact "P80 offline · x% of carry" wording.
  await expect(breakdown).toContainText(/P80 offline · \d+% of carry/);
  const help = breakdown.getByRole('button', {
    name: 'Rating breakdown: filters, sample sizes, evidence and uncertainty',
  });
  await help.click();
  const popover = breakdown.locator('.ds-help-popover');
  await expect(popover).toContainText('Filtered view');
  await expect(popover).toContainText(`all-shots overall ${canonicalValue}`);
  await expect(popover).toContainText('kept from all shots in the window');
  // The calculation methodology lives in the same popover — no separate disclosure.
  await expect(popover).toContainText('How this rating is calculated');
  await expect(breakdown.locator('details')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Removing the filter restores the canonical ring exactly.
  await page
    .getByRole('button', { name: 'Hide likely mishits', exact: true })
    .click();
  await expect(ring).toHaveAttribute('aria-label', canonicalLabel!);
  await expect(card.locator('.club-ring-sub')).toHaveCount(0);
  await expect(card.locator('.club-shots')).toHaveText(shotsBefore!);

  // Typical contact filter behaves the same way.
  await page.getByRole('button', { name: 'Typical', exact: true }).click();
  const filteredTypical = await expectFilteredRing(ring);
  expect(filteredTypical.canonical).toBe(Number(canonicalValue));
  await expect(card.locator('.club-ring-sub')).toHaveText(
    signedDelta(filteredTypical.shown, filteredTypical.canonical),
  );
  // Recent / All-time still applies on top of the active filter.
  await page.getByRole('button', { name: 'All-time', exact: true }).click();
  await expect(ring).toHaveAttribute('aria-label', /filtered-view rating/);
  await page.getByRole('button', { name: 'Recent', exact: true }).click();
  await expect(ring).toHaveAttribute('aria-label', /filtered-view rating/);
  // Back to All: canonical ring again.
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect(ring).toHaveAttribute('aria-label', canonicalLabel!);
});

test('club profiles show the filtered ring and keep canonical rating in the breakdown', async ({
  page,
  account,
}) => {
  await seedBag(account);
  await login(page, account);
  // Open Club profiles — a sidebar button on desktop, behind the Clubs tab on phones.
  const direct = page
    .getByRole('button', { name: 'Club profiles', exact: true })
    .filter({ visible: true });
  if ((await direct.count()) > 0) {
    await direct.first().click();
  } else {
    await page.getByRole('button', { name: 'Clubs', exact: true }).click();
    await page.getByRole('button', { name: 'Club profiles', exact: true }).click();
  }
  const profile = page.locator('.club-profile').first();
  await expect(profile).toBeVisible();
  await page
    .getByRole('button', { name: 'Hide likely mishits', exact: true })
    .click();
  const ring = profile.locator('.ds-score-ring');
  const filtered = await expectFilteredRing(ring);
  // The caption under the profile ring is the signed difference vs canonical
  // (the full comparison rides along as sr-only text on the same element).
  const caption = profile
    .locator('.club-profile-ring-basis')
    .first()
    .locator('span[aria-hidden="true"]');
  await expect(caption).toHaveText(signedDelta(filtered.shown, filtered.canonical));
  await expect(profile.locator('.club-profile-ring-basis').first()).toContainText(
    `overall rating (all shots) ${filtered.canonical} of 100`,
  );
  // The filtered-view explanation lives in the breakdown's info popover; the
  // breakdown itself repeats neither the ring's overall score nor that text.
  const pBreakdown = profile.locator('.rating-breakdown');
  await expect(pBreakdown).not.toContainText('Overall');
  await expect(pBreakdown).not.toContainText('filtered view');
  const pHelp = pBreakdown.getByRole('button', {
    name: 'Rating breakdown: filters, sample sizes, evidence and uncertainty',
  });
  await pHelp.click();
  await expect(pBreakdown.locator('.ds-help-popover')).toContainText('Filtered view');
  await page.keyboard.press('Escape');
  await page
    .getByRole('button', { name: 'Hide likely mishits', exact: true })
    .click();
  await expect(ring).toHaveAttribute('aria-label', /overall rating \d+ of 100/);
  await expect(ring).not.toHaveAttribute('aria-label', /filtered-view/);
});

test('filter changes update the view in place: no viewport jump, no drift, expanded cards stay open', async ({
  page,
  account,
}) => {
  await seedBag(account);
  await login(page, account);
  const list = page.getByRole('list', { name: 'Your clubs' });
  await expect(list).toBeVisible();

  const position = () =>
    page.evaluate(() => {
      const el = document.querySelector('.main-content .card-controls');
      const rect = el?.getBoundingClientRect();
      return {
        y: Math.round(window.scrollY * 100) / 100,
        controlsTop: rect ? Math.round(rect.top * 100) / 100 : null,
        maxScroll:
          document.documentElement.scrollHeight - window.innerHeight,
      };
    });

  // Scroll so the shared filter controls sit near the top of the viewport.
  await page.evaluate(() => {
    document
      .querySelector('.main-content .card-controls')
      ?.scrollIntoView({ block: 'start', behavior: 'instant' });
    window.scrollBy(0, -70);
  });
  await page.waitForTimeout(200);
  const initial = await position();
  expect(initial.controlsTop).not.toBeNull();
  // The page must stay tall enough that the target scroll offset is reachable
  // (a shorter document clamps at its end — that is not a jump).
  expect(initial.maxScroll).toBeGreaterThan(initial.y + 200);

  const steps: [string, () => Promise<void>][] = [
    ['Typical', () => page.getByRole('button', { name: 'Typical', exact: true }).click()],
    ['Strong-strike', () => page.getByRole('button', { name: 'Strong-strike', exact: true }).click()],
    ['All', () => page.getByRole('button', { name: 'All', exact: true }).click()],
    [
      'mishits on',
      () => page.getByRole('button', { name: 'Hide likely mishits', exact: true }).click(),
    ],
    [
      'mishits off',
      () => page.getByRole('button', { name: 'Hide likely mishits', exact: true }).click(),
    ],
    ['All-time', () => page.getByRole('button', { name: 'All-time', exact: true }).click()],
    ['Recent', () => page.getByRole('button', { name: 'Recent', exact: true }).click()],
    ['basis', () => page.getByTitle('Change measurement basis').click()],
  ];
  for (const [label, action] of steps) {
    const before = await position();
    await action();
    await page.waitForTimeout(250);
    const after = await position();
    // The visible position of the filter controls is preserved: scrollY may
    // move (content above the controls changed height), but the controls'
    // viewport position must not.
    expect(
      Math.abs((after.controlsTop ?? 0) - (before.controlsTop ?? 0)),
      `controls moved when pressing ${label}`,
    ).toBeLessThanOrEqual(1);
  }

  // Repeated filter changes must not accumulate scroll drift: cycling back to
  // the initial filter state returns the controls to their initial position.
  await page.getByRole('button', { name: 'Typical', exact: true }).click();
  await page.waitForTimeout(250);
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await page.waitForTimeout(250);
  await page.getByRole('button', { name: 'Typical', exact: true }).click();
  await page.waitForTimeout(250);
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await page.waitForTimeout(250);
  const settled = await position();
  expect(Math.abs((settled.controlsTop ?? 0) - (initial.controlsTop ?? 0))).toBeLessThanOrEqual(1);

  // An expanded club card keeps its state across filter changes.
  const card = cardFor(page, '7i');
  const header = card.getByRole('button', { name: /7i/ }).first();
  await header.click();
  await expect(header).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('button', { name: 'Typical', exact: true }).click();
  await page.waitForTimeout(250);
  await expect(header).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await page.waitForTimeout(250);
  await expect(header).toHaveAttribute('aria-expanded', 'true');
});
