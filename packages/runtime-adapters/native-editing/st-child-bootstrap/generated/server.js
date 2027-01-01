#!/usr/bin/env node
import { CommandLineParser } from './src/command-line.js';
import { serverDirectory } from './src/server-directory.js';

console.log(`Node version: ${process.version}. Running in ${process.env.NODE_ENV} environment. Server directory: ${serverDirectory}`);

// config.yaml will be set when parsing command line arguments
const cliArgs = new CommandLineParser().parse(process.argv);
globalThis.DATA_ROOT = cliArgs.dataRoot;
globalThis.COMMAND_LINE_ARGS = cliArgs;
process.chdir(serverDirectory);

// Fixed build-time same-child authority initialization; no source rewriting at startup.
if (Object.hasOwn(process.env, 'RPH_ST_NATIVE_EDITING_BINDING_V1')) {
    const { initializeStChildNativeEditing } = await import('./src/native-editing/child-bootstrap.mjs');
    const { configureStEditingAuthority } = await import('./src/native-editing/authority.mjs');
    initializeStChildNativeEditing({ configure: configureStEditingAuthority });
}


try {
    await import('./src/server-main.js');
} catch (error) {
    console.error('A critical error has occurred while starting the server:', error);
}
