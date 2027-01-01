// Dedicated cold-recovery service only. Install the common Agent/RPC gate
// before the original five-module graph, final Agent factory or CLI is loaded.
process.env.DSH_TAVERN_COLD_MIGRATION_REQUIRED = '1';
await import('./native-cli-mutation-cold-r3.candidate.mjs');
