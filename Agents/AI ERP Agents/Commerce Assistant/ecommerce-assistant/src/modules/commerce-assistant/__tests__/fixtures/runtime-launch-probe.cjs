/*!
 * Copyright (c) Microsoft Corporation.
 * All rights reserved. See LICENSE in the project root for license information.
 */

// Test-only preload: observe the real yarn launcher without running a build or server.
const path = require('path');
if (path.basename(process.argv[1] || '') === 'commerce-runtime.js') {
    require('child_process').spawnSync = (_executable, args, options) => {
        if (!['build', 'start'].includes(process.argv[2]) || path.basename(args[0]) !== 'runner.js') {
            throw new Error('Unexpected runtime probe target.');
        }
        console.log(`RUNTIME_LAUNCH_PROBE ${JSON.stringify({ args: args.slice(1), nodeOptions: options.env.NODE_OPTIONS })}`);
        return { status: 0 };
    };
}
