import { chromium, devices, webkit } from '@playwright/test';

const url = process.argv[2] ?? 'http://127.0.0.1:5173/caddie.html';
for (const { engine, device, label } of [
  {
    engine: chromium,
    device: devices['Desktop Chrome'],
    label: 'Chromium desktop',
  },
  {
    engine: webkit,
    device: devices['iPhone 13'],
    label: 'WebKit iPhone 13 emulation',
  },
]) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage(device);
    await page.goto(url);
    const results = await page.evaluate(async () => {
      const approachPath = '/src/domain/caddie/approach.ts';
      const scenarioPath = '/src/caddie/scenario.ts';
      const approach: typeof import('../src/domain/caddie/approach') =
        await import(approachPath);
      const scenario: typeof import('../src/caddie/scenario') = await import(
        scenarioPath
      );
      const hole = scenario.makeApproach(scenario.DEFAULT_SCENARIO);
      const aims = Array.from({ length: 49 }, (_, i) =>
        scenario.aimAt(hole, i - 24),
      );
      const timer = {
        measure(run: (iteration: number) => number) {
          for (let i = 0; i < 10; i += 1) run(i);
          const times: number[] = [];
          let checksum = 0;
          for (let i = 0; i < 40; i += 1) {
            const start = performance.now();
            checksum += run(i);
            times.push(performance.now() - start);
          }
          times.sort((a, b) => a - b);
          return {
            medianMs: ((times[19] ?? 0) + (times[20] ?? 0)) / 2,
            p95Ms: times[37],
            checksum,
          };
        },
      };
      return [
        { shotsPerVisit: 24, copies: 1 },
        { shotsPerVisit: 75, copies: 1 },
        { shotsPerVisit: 75, copies: 4 },
      ].map(({ shotsPerVisit, copies }) => {
        const base = scenario.demoModels(shotsPerVisit);
        const models = Array.from({ length: copies }, (_, i) =>
          base.map((model) => ({ ...model, clubId: `${model.clubId}-${i}` })),
        ).flat();
        const comparison = timer.measure((i) => {
          const aim = aims[i] ?? hole.centre;
          return models.reduce((sum, model) => {
            const result = approach.evaluateApproach(hole, aim, model);
            return sum + result.markers.length + result.frequencies.green;
          }, 0);
        });
        const search = timer.measure(
          () =>
            approach.optimizeApproach({
              hole,
              aims,
              models,
              objective: { kind: 'green' },
            })?.frequencies.green ?? 0,
        );
        return {
          clubs: models.length,
          pairsPerClub: 4 * shotsPerVisit,
          comparison,
          search,
        };
      });
    });
    console.log(
      JSON.stringify({ label, browser: browser.version(), results }, null, 2),
    );
  } finally {
    await browser.close();
  }
}
