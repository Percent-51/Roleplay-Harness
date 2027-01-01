import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateIntent, validateResolution, validateAction, validateEffect,
  validateEvent, validateObservation, validateBelief, validateToolResult,
  validateCommitReceipt, validateSaveFile
} from './validate.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixturesDir = join(root, 'fixtures');
const schemasDir = join(root, 'schemas');
const referenceDir = join(root, 'reference');

const validators = {
  intent: validateIntent,
  resolution: validateResolution,
  action: validateAction,
  effect: validateEffect,
  event: validateEvent,
  observation: validateObservation,
  belief: validateBelief,
  'tool-result': validateToolResult,
  'commit-receipt': validateCommitReceipt,
  'save-file': validateSaveFile
};

let failures = 0;

console.log('audit scope: schemas are parsed as JSON; fixtures are checked by hand-written validators.');
console.log('audit scope: full JSON Schema draft 2020-12 validation is NOT implemented here.\n');

for (const name of readdirSync(schemasDir).filter((file) => file.endsWith('.json')).sort()) {
  try {
    JSON.parse(readFileSync(join(schemasDir, name), 'utf8'));
    console.log(`schema ok   ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`schema FAIL ${name}: ${error.message}`);
  }
}

for (const name of readdirSync(fixturesDir).filter((file) => file.endsWith('.json')).sort()) {
  const prefix = Object.keys(validators).find((key) => name.startsWith(key));
  if (!prefix) {
    console.error(`fixture SKIP ${name}: no validator`);
    failures += 1;
    continue;
  }
  try {
    validators[prefix](JSON.parse(readFileSync(join(fixturesDir, name), 'utf8')));
    console.log(`fixture ok  ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`fixture FAIL ${name}: ${error.message}`);
  }
}

for (const name of readdirSync(referenceDir).filter((file) => file.startsWith('world-') && file.endsWith('.json')).sort()) {
  try {
    const world = JSON.parse(readFileSync(join(referenceDir, name), 'utf8'));
    if (!world.id || !world.places || !world.npcs || !world.objects) throw new Error('world seed missing required sections');
    console.log(`reference ok ${name} (${Object.keys(world.places).length} places, ${Object.keys(world.npcs).length} npcs, ${Object.keys(world.objects).length} objects)`);
  } catch (error) {
    failures += 1;
    console.error(`reference FAIL ${name}: ${error.message}`);
  }
}

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exitCode = 1;
} else {
  console.log('\nall schemas and fixtures valid');
}
