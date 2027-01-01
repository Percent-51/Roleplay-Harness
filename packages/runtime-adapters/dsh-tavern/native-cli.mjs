import { pathToFileURL } from 'node:url';

// Only the parent holding this ChildProcess handle can request normal native shutdown.
process.on('message', message => {
  if (message === 'shutdown-managed-dsh-tavern') process.emit('SIGTERM');
});
const cli = process.argv.splice(2, 1)[0];
if (!cli) throw new Error('Explicit official CLI entry required');
const { runCli } = await import(pathToFileURL(cli).href);
await runCli();
