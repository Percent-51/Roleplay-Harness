import { createPackState, applyTake, applyPut } from '../reference/engine.mjs';
import { advanceWorld } from '../reference/scheduler.mjs';

const state = createPackState('station-large', {
  playerLocation: 'kitchen',
  npcLocations: { porter: 'gate', cook: 'kitchen', watchman: 'yard' }
});

const rounds = 500;
const started = performance.now();
let operations = 0;

for (let round = 0; round < rounds; round += 1) {
  advanceWorld(state, { minutes: 5 });
  operations += 1;
  const take = applyTake(state);
  operations += 1;
  if (take.toolResult.goal === 'completed') {
    applyPut(state);
    operations += 1;
  }
}

const elapsedMs = performance.now() - started;
const heapUsedMb = process.memoryUsage().heapUsed / (1024 * 1024);

console.log(JSON.stringify({
  world: 'station-large',
  rounds,
  operations,
  elapsedMs: Number(elapsedMs.toFixed(1)),
  operationsPerSecond: Math.round(operations / (elapsedMs / 1000)),
  heapUsedMb: Number(heapUsedMb.toFixed(1)),
  finalClock: state.run.clock,
  events: state.run.events.length
}, null, 2));
