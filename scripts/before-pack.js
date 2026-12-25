// electron-builder only logs a line when extraResources is missing. Stop the build instead.
const fs = require('node:fs');
const path = require('node:path');

/**
 * The licences of the page's packages: those it depends on, with what they need in turn, and Tailwind,
 * whose base styles are in its CSS. A package without a text stops the build.
 */
function pageLicences(frontend) {
  const folder = name => path.join(frontend, 'node_modules', name);
  const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
  const names = [...Object.keys(read(path.join(frontend, 'package.json')).dependencies), 'tailwindcss'];
  for (const name of names) {  // it grows while it is gone through
    names.push(...Object.keys(read(path.join(folder(name), 'package.json')).dependencies ?? {}).filter(n => !names.includes(n)));
  }
  return names.sort().map(name => {
    const file = fs.readdirSync(folder(name)).find(f => /^(licen[cs]e|copying)/i.test(f));
    if (!file) throw new Error(`The package ${name} is in the page and has no licence text.`);
    const line = '='.repeat(80);
    const title = `${name} ${read(path.join(folder(name), 'package.json')).version}`;
    return `${line}\n${title}\n${line}\n\n${fs.readFileSync(path.join(folder(name), file), 'utf8').trim()}\n\n`;
  });
}

exports.pageLicences = pageLicences;
exports.default = async function beforePack({ electronPlatformName, packager }) {
  const name = electronPlatformName === 'win32' ? 'frostsweep-backend.exe' : 'frostsweep-backend';
  const file = path.join(packager.projectDir, 'backend', 'dist', 'frostsweep-backend', name);
  if (!fs.existsSync(file)) {
    throw new Error(`Backend program not found: ${file}\nRun "npm run build:backend" on this operating system first.`);
  }
  const dist = path.join(packager.projectDir, 'backend', 'dist');
  const python = path.join(dist, 'python-licences.txt');
  if (!fs.existsSync(python)) {
    throw new Error(`The licences of the backend's packages were not found: ${python}\nRun "npm run build:backend" first.`);
  }
  fs.writeFileSync(path.join(dist, 'THIRD-PARTY-NOTICES.txt'), [
    'FrostSweep contains the software below, each part under its own licence.\n\n',
    ...pageLicences(path.join(packager.projectDir, 'frontend')), fs.readFileSync(python, 'utf8'),
  ].join(''));
};
