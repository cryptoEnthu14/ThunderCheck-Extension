import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
/** The version being built (package.json): the manifest version and the X-Client version. */
export const VERSION: string = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
export const E2E_DIR = path.join(ROOT, '.e2e');
export const DEV_DIST = path.join(E2E_DIR, 'dist-dev');
export const PROD_DIST = path.join(E2E_DIR, 'dist-prod');
export const MOCK_PORT = Number(process.env.E2E_MOCK_PORT ?? 18787);
export const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`;
