import { writeFileSync } from 'node:fs';
import { runPath } from '../../src/lib/index.mjs';

export async function attachAppMetadata(testInfo, manifest) {
  const path = runPath(testInfo, 'app-metadata-catalog.json');
  // Avoid pretty-printing and IPC-encoding an app-wide catalog as an attachment body.
  writeFileSync(path, JSON.stringify(manifest), 'utf8');
  await testInfo.attach('app-metadata-catalog', {
    path,
    contentType: 'application/json',
  });
}
