// electron-builder only logs a line when extraResources is missing. Stop the build instead.
const fs = require('node:fs');
const path = require('node:path');

exports.default = async function beforePack({ electronPlatformName, packager }) {
  const name = electronPlatformName === 'win32' ? 'frostsweep-backend.exe' : 'frostsweep-backend';
  const file = path.join(packager.projectDir, 'backend', 'dist', 'frostsweep-backend', name);
  if (!fs.existsSync(file)) {
    throw new Error(`Backend program not found: ${file}\nRun "npm run build:backend" on this operating system first.`);
  }
};
