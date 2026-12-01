// Reproducible ADR-0006 consistency examples, computed by the production scorer.
// Run from app/: npx tsx ../docs/adr/adr-0006-worked-examples.mjs
import { consistencyScore, directionScore, RATINGS_VERSION } from '../../app/src/domain/ratings.ts';
import { quantile } from '../../app/src/domain/statistics.ts';

const fmt = (value) => value === null ? '—' : value.toFixed(1);
const pct = (value) => `${(value * 100).toFixed(1)}%`;

// Illustrative measured carries, in metres. These are synthetic, not benchmarks.
const examples = [
  ['Beginner', [25, 45, 50, 60, 65, 75, 85, 90, 100, 105, 110, 115]],
  ['Intermediate', [105, 110, 115, 118, 120, 122, 124, 126, 128, 130, 132, 135]],
  ['Experienced', [145, 147, 148, 149, 150, 151, 152, 153, 154, 155, 156, 158]],
  ['High variability', [2, 5, 10, 15, 20, 25, 35, 55, 80, 110, 130, 150]],
];
console.log(`# Consistency examples (${RATINGS_VERSION})`);
console.log('\n| Synthetic 7i population | n | Median carry (m) | Relative IQR | Consistency |');
console.log('| --- | ---: | ---: | ---: | ---: |');
for (const [label, carries] of examples) {
  const median = quantile(carries, 0.5);
  const relIqr = (quantile(carries, 0.75) - quantile(carries, 0.25)) / median;
  console.log(`| ${label} | ${carries.length} | ${fmt(median)} | ${pct(relIqr)} | ${fmt(consistencyScore(relIqr, 'hybrid-iron'))} |`);
}
console.log('\n| Relative IQR | Driver / wood | Iron / hybrid | Wedge |');
console.log('| ---: | ---: | ---: | ---: |');
for (const value of [0, 0.04, 0.1, 0.25, 0.4, 0.75, 1, 1.5]) {
  console.log(`| ${pct(value)} | ${fmt(consistencyScore(value, 'driver-wood'))} | ${fmt(consistencyScore(value, 'hybrid-iron'))} | ${fmt(consistencyScore(value, 'wedge'))} |`);
}
console.log('\n| Relative lateral P80 | Iron / hybrid direction |');
console.log('| ---: | ---: |');
for (const value of [0.05, 0.1, 0.18, 0.25, 0.4]) {
  console.log(`| ${pct(value)} | ${fmt(directionScore(value, 'hybrid-iron'))} |`);
}
