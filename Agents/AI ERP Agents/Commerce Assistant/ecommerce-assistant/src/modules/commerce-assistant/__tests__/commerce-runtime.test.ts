/*!
 * Copyright (c) Microsoft Corporation.
 * All rights reserved. See LICENSE in the project root for license information.
 */

import { readFileSync } from 'fs';
import * as path from 'path';
import { runInNewContext } from 'vm';

const root = path.resolve(__dirname, '../../../..');
const source = readFileSync(path.join(root, 'commerce-runtime.js'), 'utf8');
const manifestPath = path.join(root, 'node_modules', '@msdyn365-commerce', 'bootloader', 'package.json');
const sdkEntry = path.resolve(path.dirname(manifestPath), 'scripts/runner.js');

const launch = (mode: string, extra: string[], inheritedOptions?: string): { spawnSync: jest.Mock; exitCode?: number } => {
    const spawnSync = jest.fn().mockReturnValue({ status: 0 });
    const mockRequire = Object.assign(
        (name: string): unknown => {
            if (name === 'child_process') {
                return { spawnSync };
            }
            if (name === 'path') {
                return path;
            }
            if (name === manifestPath) {
                return { bin: { msdyn365b: './scripts/runner.js' } };
            }
            throw new Error(`Unexpected launcher dependency: ${name}`);
        },
        { resolve: jest.fn().mockReturnValue(manifestPath) }
    );
    const childProcess = {
        argv: ['node', 'commerce-runtime.js', mode, ...extra],
        env: { NODE_ENV: 'development', NODE_OPTIONS: inheritedOptions },
        execPath: 'node.exe',
        exitCode: undefined as number | undefined
    };
    runInNewContext(source, { require: mockRequire, __dirname: root, process: childProcess }, { filename: 'commerce-runtime.js' });
    return { spawnSync, exitCode: childProcess.exitCode };
};

describe('Commerce runtime launcher argument forwarding', () => {
    it.each(['build', 'start'])('preserves inherited certificate/preload options after defaults for %s', mode => {
        const inherited = '--use-system-ca --require="fixture with spaces.cjs" --max-old-space-size=512';
        const result = launch(mode, [], inherited);
        expect(result.spawnSync.mock.calls[0][2].env.NODE_OPTIONS).toBe(`--max_old_space_size=4096 --openssl-legacy-provider ${inherited}`);
    });
    it.each<[string, string[], string[]]>([
        ['build', ['--warnings'], [sdkEntry, 'build', '--use-eslint', '--warnings']],
        ['start', ['--inspect-brk'], [sdkEntry, 'start', 'local', '--use-eslint', '--inspect-brk']],
        ['production', ['--port', '4000'], [path.join(root, 'build', 'server.js'), '--port', '4000']],
        ['build', [], [sdkEntry, 'build', '--use-eslint']],
        ['start', [], [sdkEntry, 'start', 'local', '--use-eslint']],
        ['production', [], [path.join(root, 'build', 'server.js')]]
    ])('forwards caller arguments after fixed arguments in %s mode: %p', (mode, extra, expected) => {
        const result = launch(mode, extra);
        expect(result.spawnSync).toHaveBeenCalledTimes(1);
        expect(result.spawnSync).toHaveBeenCalledWith('node.exe', expected, expect.objectContaining({ cwd: root, stdio: 'inherit' }));
        const options = result.spawnSync.mock.calls[0][2];
        expect(options.shell).toBeUndefined();
        if (mode === 'production') {
            expect(options.env.NODE_ENV).toBe('production');
        } else {
            expect(options.env.NODE_OPTIONS).toBe('--max_old_space_size=4096 --openssl-legacy-provider');
        }
        expect(result.exitCode).toBe(0);
    });

    it('preserves argument boundaries without invoking a shell', () => {
        const extra = ['--label', 'two words', 'literal;value', 'path with spaces'];
        const result = launch('build', extra);
        expect(result.spawnSync.mock.calls[0][1]).toEqual([sdkEntry, 'build', '--use-eslint', ...extra]);
        expect(result.spawnSync.mock.calls[0][2].shell).toBeUndefined();
    });
});
