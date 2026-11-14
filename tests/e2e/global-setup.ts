import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { startMockServer } from '../../mock/server.mjs';
import { DEV_DIST, MOCK_PORT, ROOT } from './paths';

/** Builds the extension against the local mock and starts the mock for the run. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  execFileSync(process.execPath, [path.join(ROOT, 'scripts/build.mjs'), '--target=dev', `--outdir=${DEV_DIST}`], {
    env: { ...process.env, THUNDERCHECK_API_BASE: `http://127.0.0.1:${MOCK_PORT}` },
    stdio: 'inherit',
  });
  const server = await startMockServer(MOCK_PORT);
  return () => new Promise<void>((resolve) => server.close(() => resolve()));
}
