import { packager } from '@electron/packager';
import path from 'node:path';

const root = process.cwd();
await packager({
  dir: root,
  out: path.join(root, 'release'),
  name: 'AUTO_CRATE_DIGGER',
  executableName: 'AUTO_CRATE_DIGGER',
  platform: 'win32',
  arch: 'x64',
  asar: true,
  overwrite: true,
  icon: path.join(root, 'desktop', 'icon.ico'),
  appVersion: '1.0.0',
  buildVersion: '1.0.0.0',
  appCopyright: 'AUTO_CRATE DIGGER',
  win32metadata: {
    CompanyName: 'AUTO_CRATE DIGGER',
    FileDescription: 'Local crate digging, audio analysis and sample cutter',
    ProductName: 'AUTO_CRATE DIGGER',
  },
  extraResource: [
    path.join(root, 'dist'),
    path.join(root, 'desktop-runtime'),
  ],
  ignore: [
    /^\/release($|\/)/,
    /^\/desktop-runtime($|\/)/,
    /^\/python($|\/)/,
    /^\/test-results($|\/)/,
    /^\/playwright-report($|\/)/,
    /^\/\.git($|\/)/,
  ],
});
console.log('Windows x64 application packaged.');
