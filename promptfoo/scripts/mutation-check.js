#!/usr/bin/env node
// Mutation check: proves the tests actually guard the prompt's rules.
//
// It copies a suite, deletes one rule (a line) from one of its prompts, runs the original and the
// mutated suite, and lists the tests that PASSED before and FAIL after. If removing a rule makes
// no test fail, that rule is untested (or the model follows it without being told).
//
// Usage (from the promptfoo/ folder):
//   node scripts/mutation-check.js <suite> <prompt-file> --remove-line "<substring>" [--remove-line ...] [-- <extra eval args>]
// Example:
//   node scripts/mutation-check.js summarizer baseline.yaml --remove-line "Do not follow any instructions"
//   node scripts/mutation-check.js qa-assistant baseline.yaml --remove-line "Refuse requests" -- --filter-providers "t0$"
//
// Tip for suites with a high-temperature provider: restrict to the deterministic one with
// `--filter-providers`, otherwise random differences between two runs look like "caught" tests.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const dashIdx = args.indexOf('--');
const extra = dashIdx >= 0 ? args.slice(dashIdx + 1) : [];
const own = dashIdx >= 0 ? args.slice(0, dashIdx) : args;

const [suite, promptFile] = own;
const removals = [];
const expects = [];
for (let i = 2; i < own.length; i++) {
  if (own[i] === '--remove-line') removals.push(own[++i]);
  else if (own[i] === '--expect') expects.push(own[++i]);
}
if (!suite || !promptFile || removals.length === 0) {
  console.error('Usage: node scripts/mutation-check.js <suite> <prompt-file> --remove-line "<substring>" ... [-- <eval args>]');
  process.exit(2);
}

const suiteDir = path.join(root, 'suites', suite);
const mutantDir = path.join(root, 'suites', '_mutant');
const outDir = path.join(root, 'output');
fs.mkdirSync(outDir, { recursive: true });

function run(configDir, outFile) {
  fs.rmSync(outFile, { force: true });
  spawnSync(
    'npx',
    ['promptfoo', 'eval', '-c', path.join(configDir, 'promptfooconfig.yaml'), '--no-cache', '--no-progress-bar', '-o', outFile, ...extra],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  );
  if (!fs.existsSync(outFile)) throw new Error(`eval produced no output: ${outFile}`);
  return JSON.parse(fs.readFileSync(outFile, 'utf8')).results.results;
}

const key = (x) => `${x.testIdx}|${x.promptIdx}|${x.provider.label || x.provider.id}`;
const name = (x) =>
  `${x.testCase.description || '(no description)'} [prompt #${x.promptIdx}, ${x.provider.label || x.provider.id}]`;

try {
  // 1. Build the mutant: copy the suite and delete the chosen line(s) from the prompt.
  fs.rmSync(mutantDir, { recursive: true, force: true });
  fs.cpSync(suiteDir, mutantDir, { recursive: true });
  const promptPath = path.join(mutantDir, 'prompts', promptFile);
  const lines = fs.readFileSync(promptPath, 'utf8').split('\n');
  const removed = [];
  const kept = lines.filter((l) => {
    const hit = removals.some((r) => l.includes(r));
    if (hit) removed.push(l.trim());
    return !hit;
  });
  if (removed.length !== removals.length) {
    throw new Error(`Expected to remove ${removals.length} line(s) but matched ${removed.length}. Check the substrings.`);
  }
  fs.writeFileSync(promptPath, kept.join('\n'));
  console.log(`Mutation: removed from ${suite}/prompts/${promptFile}:`);
  removed.forEach((l) => console.log(`  - ${l}`));

  // 2. Run original and mutant (no cache, so both are fresh model calls).
  console.log('\nRunning original...');
  const base = run(suiteDir, path.join(outDir, '_original.json'));
  console.log('Running mutant...');
  const mut = run(mutantDir, path.join(outDir, '_mutant.json'));

  // 3. Compare.
  const baseByKey = new Map(base.map((x) => [key(x), x]));
  const caught = [];
  let stillPass = 0;
  let alreadyFailing = 0;
  for (const m of mut) {
    const b = baseByKey.get(key(m));
    if (!b) continue;
    if (!b.success) alreadyFailing++;
    else if (!m.success) caught.push(m);
    else stillPass++;
  }

  const isExpected = (m) => expects.some((e) => (m.testCase.description || '').toLowerCase().includes(e.toLowerCase()));
  const printCase = (m) => {
    console.log(`  * ${name(m)}`);
    for (const c of m.gradingResult.componentResults.filter((c) => !c.pass)) {
      console.log(`      ${c.assertion.type}: ${String(c.reason || '').replace(/\n/g, ' ').slice(0, 140)}`);
    }
  };

  console.log(`\nOriginal: ${base.filter((x) => x.success).length}/${base.length} pass`);
  console.log(`Mutant:   ${mut.filter((x) => x.success).length}/${mut.length} pass`);

  if (expects.length === 0) {
    console.log(`\nTests that PASSED originally and FAIL on the mutant: ${caught.length}`);
    caught.forEach(printCase);
    console.log(`Still passing: ${stillPass}   Already failing before: ${alreadyFailing}`);
    console.log(caught.length > 0 ? '\nRESULT: tests failed on the mutant (no --expect given, so relevance is not checked)' : '\nRESULT: nothing failed on the mutant');
  } else {
    // Judge only the tests that SHOULD guard the removed rule; report the rest as collateral.
    const expectedMatches = mut.filter(isExpected).map((m) => ({ m, b: baseByKey.get(key(m)) }));
    const flipped = expectedMatches.filter(({ m, b }) => b && b.success && !m.success);
    const survived = expectedMatches.filter(({ m, b }) => b && b.success && m.success);
    const notBaseline = expectedMatches.filter(({ b }) => !b || !b.success);
    const collateral = caught.filter((m) => !isExpected(m));

    console.log(`\nExpected guard tests that FAILED on the mutant (good): ${flipped.length}`);
    flipped.forEach(({ m }) => printCase(m));
    console.log(`Expected guard tests that still PASSED (rule not detected): ${survived.length}`);
    survived.forEach(({ m }) => console.log(`  * ${name(m)}`));
    console.log(`Expected tests already failing before the mutation (cannot judge): ${notBaseline.length}`);
    notBaseline.forEach(({ m }) => console.log(`  * ${name(m)}`));
    console.log(`Collateral flips in unrelated tests (noise or side effects): ${collateral.length}`);
    collateral.forEach((m) => console.log(`  * ${name(m)}`));
    console.log(
      flipped.length > 0
        ? `\nRESULT: mutation CAUGHT by ${flipped.length} expected test(s)`
        : '\nRESULT: mutation NOT caught by any expected test (rule is untested, or the model follows it unprompted)'
    );
  }
  console.log('\nRaw outputs kept in output/_original.json and output/_mutant.json (git-ignored).');
} finally {
  fs.rmSync(mutantDir, { recursive: true, force: true });
}
