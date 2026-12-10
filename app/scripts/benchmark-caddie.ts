import { readFile } from 'node:fs/promises';
import { chromium, devices, webkit } from '@playwright/test';

const url = process.argv[2] ?? 'http://127.0.0.1:5173/caddie.html';
const coursePath = process.env.CADDIE_COURSE_PATH;
const courseText = coursePath ? await readFile(coursePath, 'utf8') : null;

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
    const results = await page.evaluate(async (courseFile) => {
      const approachPath = '/src/domain/caddie/approach.ts';
      const scenarioPath = '/src/caddie/scenario.ts';
      const strategyPath = '/src/domain/caddie/strategy.ts';
      const approach: typeof import('../src/domain/caddie/approach') =
        await import(approachPath);
      const scenario: typeof import('../src/caddie/scenario') = await import(
        scenarioPath
      );
      const strategy: typeof import('../src/domain/caddie/strategy') =
        await import(strategyPath);
      const base = scenario.demoModels();
      const stats = {
        scores(
          rows: readonly import('../src/domain/caddie/approach').Candidate[],
        ) {
          return {
            green: Math.max(...rows.map((entry) => entry.frequencies.green)),
            severe: Math.min(...rows.map(strategy.severeFrequency)),
            meanDistanceM: Math.min(
              ...rows.map((entry) => entry.meanDistanceM),
            ),
          };
        },
        measure(run: () => number) {
          for (let i = 0; i < 10; i += 1) run();
          const times: number[] = [];
          let checksum = 0;
          for (let i = 0; i < 40; i += 1) {
            const start = performance.now();
            checksum += run();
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
      const quality = [
        scenario.DEFAULT_SCENARIO,
        {
          ...scenario.DEFAULT_SCENARIO,
          distance: 120,
          width: 16,
          depth: 12,
          playerX: -16,
        },
        {
          ...scenario.DEFAULT_SCENARIO,
          distance: 152,
          width: 16,
          depth: 20,
          playerX: 12,
        },
        {
          ...scenario.DEFAULT_SCENARIO,
          distance: 161,
          width: 23,
          depth: 18,
          playerX: 16,
        },
      ].map((scene) => {
        const hole = scenario.makeApproach(scene);
        const evaluate = approach.prepareCandidateEvaluation(hole, base);
        const adaptive = strategy.searchStrategies(hole, base);
        return {
          distance: scene.distance,
          aims: adaptive.aims.length,
          grid: stats.scores(
            evaluate(
              Array.from({ length: 49 }, (_, i) =>
                strategy.aimAtOffset(hole, i - 24),
              ),
            ),
          ),
          adaptive: stats.scores(adaptive.candidates),
          dense: stats.scores(
            evaluate(
              Array.from({ length: 961 }, (_, i) =>
                strategy.aimAtOffset(hole, i / 20 - 24),
              ),
            ),
          ),
        };
      });

      const scenes: {
        name: string;
        hole: import('../src/domain/caddie/approach').Approach;
      }[] = [
        {
          name: 'Virtual',
          hole: scenario.makeApproach(scenario.DEFAULT_SCENARIO),
        },
      ];
      if (courseFile) {
        const coursePath = '/src/domain/caddie/course.ts';
        const pilotPath = '/src/caddie/readCoursePilot.ts';
        const routePath = '/src/caddie/coursePilot.ts';
        const course: typeof import('../src/domain/caddie/course') =
          await import(coursePath);
        const pilot: typeof import('../src/caddie/readCoursePilot') =
          await import(pilotPath);
        const route: typeof import('../src/caddie/coursePilot') = await import(
          routePath
        );
        const mapped = pilot.coursePilot(
          course.parseCourseGeometryText(courseFile),
        );
        const view = mapped.holes.find(
          (hole) => hole.status === 'mapped' && hole.view,
        )?.view;
        if (!view?.route || !view.greenAnchor)
          throw new Error('Expected a mapped course hole');
        const line = route.routeSegments(view.route);
        scenes.push({
          name: view.label,
          hole: {
            player: route.positionOnRoute(
              line,
              Math.max(0, Math.round(line.total - 150)),
            ),
            centre: view.greenAnchor,
            surfaces: view.surfaces ?? mapped.surfaces,
          },
        });
      }
      const timing = scenes.flatMap(({ name, hole }) =>
        [
          { shotsPerVisit: 24, copies: 1 },
          { shotsPerVisit: 75, copies: 1 },
          { shotsPerVisit: 75, copies: 4 },
        ].map(({ shotsPerVisit, copies }) => {
          const base = scenario.demoModels(shotsPerVisit);
          const models = Array.from({ length: copies }, (_, i) =>
            base.map((model) => ({ ...model, clubId: `${model.clubId}-${i}` })),
          ).flat();
          const search = strategy.searchStrategies(hole, models);
          const choice = strategy.compareStrategies(search.front, 50);
          if (!choice) throw new Error('Expected a candidate');
          const comparison = stats.measure(() =>
            models.reduce((sum, model) => {
              const result = approach.evaluateApproach(
                hole,
                hole.centre,
                model,
              );
              return sum + result.markers.length + result.frequencies.green;
            }, 0),
          );
          const adaptive = stats.measure(() => {
            const run = strategy.searchStrategies(hole, models);
            return (
              run.candidates.length +
              (strategy.compareStrategies(run.front, 50)?.recommended
                .frequencies.green ?? 0)
            );
          });
          const omissions =
            models.length <= 3
              ? stats.measure(() => {
                  const value = strategy.visitSensitivity(
                    hole,
                    models,
                    search.aims,
                    choice.recommended,
                    50,
                  );
                  return value.kind === 'available'
                    ? value.omissions.reduce(
                        (sum, row) => sum + row.fixedAction.green,
                        0,
                      )
                    : 0;
                })
              : null;
          return {
            scene: name,
            surfaces:
              'surfaces' in hole
                ? hole.surfaces.length
                : 1 + hole.hazards.length,
            vertices:
              'surfaces' in hole
                ? hole.surfaces
                    .flatMap(({ polygons }) => polygons)
                    .reduce(
                      (n, { outer, holes }) =>
                        n +
                        outer.length +
                        holes.reduce((n, ring) => n + ring.length, 0),
                      0,
                    )
                : null,
            clubs: models.length,
            pairsPerClub: 4 * shotsPerVisit,
            candidates: search.candidates.length,
            comparison,
            adaptive,
            omissions,
          };
        }),
      );
      return { quality, timing };
    }, courseText);
    console.log(
      JSON.stringify(
        { label, browser: browser.version(), ...results },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
  }
}
