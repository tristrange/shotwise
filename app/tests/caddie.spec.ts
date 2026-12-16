import { expect, test } from '@playwright/test';
import { join } from 'node:path';

const screenshotDir = process.env.CADDIE_SCREENSHOT_DIR;

test('plans a virtual approach and keeps displayed landing markers and frequencies in sync', async ({
  page,
  isMobile,
  browserName,
}) => {
  await page.goto('/caddie.html');
  await expect(page.getByRole('heading', { name: 'Caddie Lab' })).toBeVisible();
  await expect(page.getByText('Synthetic demo')).toBeVisible();

  const map = page.getByRole('img', {
    name: 'Virtual hole with ball, aim and first-landing markers',
  });
  const markers = map.locator('[data-outcome]');
  const checkFrequencies = async () => {
    await expect(markers).toHaveCount(96);
    for (const outcome of ['green', 'bunker', 'water', 'other']) {
      const count = await map.locator(`[data-outcome="${outcome}"]`).count();
      await expect(page.getByTestId(`frequency-${outcome}`)).toHaveText(
        `${Math.round((100 * count) / 96)}%`,
      );
    }
  };
  await checkFrequencies();
  if (screenshotDir) {
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.screenshot({
      path: join(
        screenshotDir,
        isMobile ? 'virtual-mobile.png' : 'virtual-desktop.png',
      ),
      fullPage: true,
      animations: 'disabled',
      scale: 'css',
    });
  }

  const step = page.getByRole('button', { name: 'Aim 1 metre right' });
  await step.scrollIntoViewIfNeeded();
  const top = await page.evaluate(() => window.scrollY);
  const markerX = await markers.first().getAttribute('cx');
  if (isMobile) await step.tap();
  else await step.click();
  await expect(page.getByRole('slider', { name: 'Aim offset' })).toHaveValue(
    '1',
  );
  expect(await markers.first().getAttribute('cx')).not.toBe(markerX);
  expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(top, 0);
  await checkFrequencies();

  const distance = page.getByRole('slider', {
    name: 'Distance to green centre',
  });
  await distance.press('ArrowRight');
  await expect(page.getByText('146 m to green centre')).toBeVisible();
  await page.getByLabel('Demo club').selectOption('9i');
  await checkFrequencies();

  await page.getByText('Edit virtual hole', { exact: true }).click();
  await page.getByLabel('Water side').selectOption('off');
  await expect(page.getByTestId('frequency-water')).toHaveText('0%');
  await page.getByRole('slider', { name: 'Green depth' }).press('ArrowRight');
  await page.getByRole('slider', { name: 'Ball position' }).press('ArrowLeft');
  await page.getByText('Edit virtual hole', { exact: true }).click();
  await checkFrequencies();

  const risk = page.getByRole('slider', { name: 'Risk preference' });
  await risk.scrollIntoViewIfNeeded();
  const riskTop = await page.evaluate(() => window.scrollY);
  await risk.press('End');
  await expect(risk).toHaveValue('100');
  expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(riskTop, 0);
  const suggestion = page.getByRole('button', { name: /^Suggested/ });
  if (isMobile) await suggestion.tap();
  else await suggestion.click();
  await expect(suggestion).toHaveAttribute('aria-pressed', 'true');
  await checkFrequencies();
  await page.getByText(/^Evidence · /).click();
  await expect(
    page.getByText('Strategy changed', { exact: true }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Landing area' }).click();
  await expect(
    page.getByRole('img', { name: 'Landing area and first-landing markers' }),
  ).toBeVisible();
  if (isMobile) await page.setViewportSize({ width: 320, height: 720 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
    `${browserName} horizontal overflow`,
  ).toBe(await page.evaluate(() => document.documentElement.clientWidth));
});

test('maps a local course and uses the same surfaces for rendering and outcomes', async ({
  page,
  isMobile,
}) => {
  const bundle = process.env.CADDIE_COURSE_PATH;
  test.skip(!bundle, 'Set CADDIE_COURSE_PATH to run the Furesø F4 field test.');
  if (!bundle) return;
  await page.goto('/caddie.html');
  await page.getByText('Local course file', { exact: true }).click();
  await page.getByLabel('Load course geometry').setInputFiles(bundle);
  await expect(page.getByRole('heading', { name: /Furesø.*F4/ })).toBeVisible();
  await expect(page.getByText('Synthetic demo')).toBeVisible();
  await expect(
    page.getByText('Experimental map', { exact: false }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: /OpenStreetMap/ })).toBeVisible();

  const zoom = page.getByRole('img', {
    name: 'Landing area and first-landing markers',
  });
  await expect(
    zoom.locator('[data-surface="green"] path').first(),
  ).toHaveAttribute('fill-rule', 'evenodd');
  await expect(zoom.locator('[data-surface="other-green"]')).toHaveCount(1);
  await expect(zoom.locator('[data-outcome]')).toHaveCount(96);
  const surfaceMismatches = await zoom.evaluate((svg) => {
    const surfaces = Array.from(
      svg.querySelectorAll<SVGGElement>('[data-surface]'),
    );
    return Array.from(
      svg.querySelectorAll<SVGCircleElement>('[data-outcome]'),
    ).filter((marker) => {
      const point = new DOMPoint(
        marker.cx.baseVal.value,
        marker.cy.baseVal.value,
      );
      const kinds = new Set(
        surfaces.flatMap((surface) =>
          Array.from(
            surface.querySelectorAll<SVGPathElement>('path[class]'),
          ).some((path) => path.isPointInFill(point))
            ? [surface.dataset.surface]
            : [],
        ),
      );
      const fairway = kinds.delete('fairway');
      if (kinds.delete('other-green')) kinds.add('other');
      const outcome =
        kinds.size > 1
          ? 'unknown'
          : ([...kinds][0] ?? (fairway ? 'other' : 'unknown'));
      return marker.dataset.outcome !== outcome;
    }).length;
  });
  expect(surfaceMismatches).toBe(0);
  for (const outcome of ['green', 'bunker', 'water', 'other', 'unknown']) {
    const count = await zoom.locator(`[data-outcome="${outcome}"]`).count();
    await expect(page.getByTestId(`frequency-${outcome}`)).toHaveText(
      `${Math.round((100 * count) / 96)}%`,
    );
  }
  if (screenshotDir) {
    await page.getByText('Local course file', { exact: true }).click();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.screenshot({
      path: join(
        screenshotDir,
        isMobile ? 'furesoe-f4-mobile.png' : 'furesoe-f4-desktop.png',
      ),
      fullPage: true,
      animations: 'disabled',
      scale: 'css',
    });
  }

  await page.getByRole('button', { name: 'Hole view' }).click();
  const map = page.getByRole('img', { name: /Furesø.*F4 with ball/ });
  const player = page.getByTestId('map-player');
  const readBall = async () => [
    await player.getAttribute('cx'),
    await player.getAttribute('cy'),
  ];
  const initial = await readBall();
  await page
    .getByRole('slider', { name: 'Ball along route' })
    .press('ArrowLeft');
  expect(await readBall()).not.toEqual(initial);
  const moved = await readBall();
  await map.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  const bounds = await map.boundingBox();
  if (!bounds) throw new Error('Map has no screen bounds');
  const centre = { x: bounds.width / 2, y: bounds.height / 2 };
  if (isMobile) await map.tap({ position: centre });
  else await map.click({ position: centre });
  expect(await readBall()).not.toEqual(moved);
  expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(before, 0);
  await page.getByText('Map target & source', { exact: true }).click();
  await page
    .getByRole('slider', { name: 'Target east or west' })
    .press('ArrowRight');
  await expect(page.getByRole('link', { name: /ODbL/ })).toBeVisible();
  if (isMobile) await page.setViewportSize({ width: 320, height: 720 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => document.documentElement.clientWidth),
  );
  await page.getByLabel('Hole', { exact: true }).selectOption('virtual');
  await expect(
    page.getByRole('heading', { name: 'Virtual approach' }),
  ).toBeVisible();
});

test('shows local CSV readiness and reverses a whole-session intent declaration', async ({
  page,
  hasTouch,
}) => {
  await page.goto('/caddie.html');
  await page.getByText('Personal evidence readiness', { exact: true }).click();
  const header =
    'Shot #,Club,Carry Dist. Range (m),From Centre (m),Target (m),Prox to Hole (m)';
  const rows = Array.from(
    { length: 10 },
    (_, index) => `${index + 1},7i,100,0,100,0`,
  );
  const input = page.getByLabel(
    'Load dated Inrange CSVs or one Shotwise backup',
  );
  await input.setInputFiles(
    [1, 2, 3].map((day) => ({
      name: `session-2026-12-0${day}.csv`,
      mimeType: 'text/csv',
      buffer: Buffer.from(
        [
          header,
          ...rows.map((row) =>
            row.replace(',100,0,100,0', `,${100 + day},0,100,${day}`),
          ),
        ].join('\n'),
      ),
    })),
  );
  await expect(
    page.getByText('Verified prediction withheld', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('Exploratory range-ball basis', { exact: true }),
  ).toBeVisible();
  await page
    .getByLabel('Admission policy')
    .selectOption('confirmed-incl-block-unassigned');
  const club = page.locator('.readiness-row', { hasText: '7i' });
  await expect(club.getByText('0 pairs', { exact: true })).toBeVisible();
  const summary = page.getByText('Confirm a full-swing practice block', {
    exact: true,
  });
  if (hasTouch) await summary.tap();
  else await summary.click();
  await expect(
    page.getByRole('button', { name: 'Confirm full intent' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Confirm full intent' }).click();
  await expect(club.getByText('10 pairs', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Remove confirmation/ }).click();
  await expect(club.getByText('0 pairs', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Clear files' }).click();
  await expect(club).toHaveCount(0);
});

const cityPilot = process.env.CADDIE_CITY_PILOT;
if (cityPilot) {
  test('loads the reviewed City Golf pilot and withholds unmapped strategies', async ({
    page,
  }, testInfo) => {
    await page.goto('/caddie.html');
    await page.getByText('Local course file', { exact: true }).click();
    await page.getByLabel('Load course geometry').setInputFiles(cityPilot);
    await expect(
      page.getByRole('heading', { name: /City Golf Copenhagen.*9$/ }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /GeoDanmark/ })).toBeVisible();
    await expect(page.getByLabel('Course hole')).toHaveValue('9');
    await expect(page.locator('[data-outcome]')).toHaveCount(96);
    await expect(
      page.locator('[data-outcome="unknown"]').first(),
    ).toBeAttached();
    await page.getByText('Map target & source', { exact: true }).click();
    await expect(page.getByText(/No assigned tee colour/)).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'CC BY 4.0', exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath('city-review.png'),
      fullPage: true,
    });
    await page.getByLabel('Course hole').selectOption('1');
    await expect(page.getByText(/Hole 1 is unmapped/)).toBeVisible();
    await expect(page.locator('[data-outcome]')).toHaveCount(0);
  });
}
