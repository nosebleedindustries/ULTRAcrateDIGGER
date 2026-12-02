import { spawnSync } from 'node:child_process';
import path from 'node:path';

const root = process.cwd();
const result = spawnSync('makensis', [
  `-DAPP_DIR=${path.join(root, 'release', 'AUTO_CRATE_DIGGER-win32-x64')}`,
  `-DOUTPUT=${path.join(root, '..', 'AUTO_CRATE_DIGGER_Setup.exe')}`,
  path.join(root, 'desktop', 'installer.nsi'),
], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
