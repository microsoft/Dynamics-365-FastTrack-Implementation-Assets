/*!
 * Copyright (c) Microsoft Corporation.
 * All rights reserved. See LICENSE in the project root for license information.
 */

// Keep environment assignments cross-platform without a shell or extra dependency.
const { spawnSync } = require('child_process');
const path = require('path');

const mode = process.argv[2];
const env = { ...process.env };
let entry;
let args;
if (mode === 'production') {
    env.NODE_ENV = 'production';
    entry = path.join(__dirname, 'build', 'server.js');
    args = [];
} else if (mode === 'build' || mode === 'start') {
    env.NODE_OPTIONS = ['--max_old_space_size=4096 --openssl-legacy-provider', env.NODE_OPTIONS].filter(Boolean).join(' ');
    const manifestPath = require.resolve('@msdyn365-commerce/bootloader/package.json');
    const manifest = require(manifestPath);
    const bin = typeof manifest.bin === 'string' ? manifest.bin : manifest.bin.msdyn365b;
    entry = path.resolve(path.dirname(manifestPath), bin);
    args = mode === 'build' ? ['build', '--use-eslint'] : ['start', 'local', '--use-eslint'];
} else {
    throw new Error('Expected build, start or production.');
}

const result = spawnSync(process.execPath, [entry, ...args, ...process.argv.slice(3)], { cwd: __dirname, env, stdio: 'inherit' });
if (result.error) {
    throw result.error;
}
process.exitCode = result.status === null ? 1 : result.status;
