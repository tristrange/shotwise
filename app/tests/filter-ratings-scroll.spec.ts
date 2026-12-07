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
  // quotes the canonical overall rating as the discreet secondary reference.
  await page
    .getByRole('button', { name: 'Hide likely mishits', exact: true })
    .click();
  await expect(card.locator('.club-shots')).not.toHaveText(shotsBefore!);
  await expect(ring).toHaveAttribute(
    'aria-label',
    /^7i filtered-view rating \d+ of 100; overall rating \d+ of 100/,
  );
  await expect(card.locator('.club-ring-sub')).toHaveText(/^overall \d+$/);
  // The canonical reference under the ring matches the unfiltered rating.
  const sub = await card.locator('.club-ring-sub').textContent();
  expect(sub).toBe(`overall ${canonicalValue}`);
  expect(canonicalLabel).toContain(`overall rating ${canonicalValue} of 100`);

  // The breakdown discloses the filtered view and the reliability exception.
  await card.getByRole('button', { name: /7i/ }).first().click();
  const breakdown = card.locator('.rating-breakdown');
  await expect(breakdown.locator('.rating-overall')).toContainText('filtered view');
  await expect(breakdown.locator('.rating-overall')).toContainText(
    `all-shots overall ${canonicalValue}`,
  );
  await expect(breakdown).toContainText('reliability kept from all shots in the window');
  await expect(breakdown).toContainText('from all shots in the window');

  // Removing the filter restores the canonical ring exactly.
  await page
    .getByRole('button', { name: 'Hide likely mishits', exact: true })
    .click();
  await expect(ring).toHaveAttribute('aria-label', canonicalLabel!);
  await expect(card.locator('.club-ring-sub')).toHaveCount(0);
  await expect(card.locator('.club-shots')).toHaveText(shotsBefore!);

  // Typical contact filter behaves the same way.
  await page.getByRole('button', { name: 'Typical', exact: true }).click();
  await expect(ring).toHaveAttribute(
    'aria-label',
    /^7i filtered-view rating \d+ of 100; overall rating \d+ of 100/,
  );
  await expect(card.locator('.club-ring-sub')).toHaveText(`overall ${canonicalValue}`);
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
  await expect(ring).toHaveAttribute(
    'aria-label',
    /filtered-view rating \d+ of 100; overall rating \d+ of 100/,
  );
  await expect(profile.locator('.club-profile-ring-basis').first()).toContainText(
    /filtered view · overall \d+/,
  );
  await expect(profile.locator('.rating-overall')).toContainText('filtered view');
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
