import { expect, test } from '@playwright/test';
import { join } from 'node:path';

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

  const screenshotDir = process.env.CADDIE_SCREENSHOT_DIR;
  if (screenshotDir) {
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.screenshot({
      path: join(
        screenshotDir,
        isMobile ? 'caddie-mobile.png' : 'caddie-desktop.png',
      ),
      fullPage: true,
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
  const select = page.getByLabel('Demo club');
  await select.selectOption('9i');
  await expect(
    page.getByRole('button', { name: '9i', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await checkFrequencies();

  await page.getByText('Edit hole', { exact: true }).click();
  await page.getByLabel('Water side').selectOption('off');
  await expect(page.getByTestId('frequency-water')).toHaveText('0%');
  await changeScenario();
  await checkFrequencies();

  async function changeScenario() {
    await page.getByRole('slider', { name: 'Green depth' }).press('ArrowRight');
    await page
      .getByRole('slider', { name: 'Ball position' })
      .press('ArrowLeft');
    await page.getByText('Edit hole', { exact: true }).click();
  }

  await page.getByLabel('Search objective').selectOption('green');
  const search = page.getByRole('button', { name: 'Find club & aim' });
  if (isMobile) await search.tap();
  else await search.click();
  await expect(
    page.getByRole('status', { name: 'Strategy result' }),
  ).toHaveText(/iron · /);
  const recommendation = await page
    .getByRole('status', { name: 'Strategy result' })
    .textContent();
  const optimizedOffset = await page
    .getByRole('slider', { name: 'Aim offset' })
    .inputValue();
  await search.click();
  await expect(
    page.getByRole('status', { name: 'Strategy result' }),
  ).toHaveText(recommendation ?? '');
  await expect(page.getByRole('slider', { name: 'Aim offset' })).toHaveValue(
    optimizedOffset,
  );
  await checkFrequencies();

  await page.getByRole('button', { name: 'Landing area' }).click();
  await expect(
    page.getByRole('img', { name: 'Landing area and first-landing markers' }),
  ).toBeVisible();
  const widths = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth,
  }));
  expect(widths.page, `${browserName} horizontal overflow`).toBe(
    widths.viewport,
  );
});
