// Start the Vite dev server and the Electron window together. Electron starts the backend.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.join(import.meta.dirname, '..');
const frontend = path.join(root, 'frontend');
const vitePath = createRequire(path.join(frontend, 'package.json')).resolve('vite');
const { createServer } = await import(pathToFileURL(vitePath));

const server = await createServer({ root: frontend });
try {
  await server.listen();
} catch (err) {
  console.error(`The page server could not start: ${err.message}\nFrostSweep needs port 5173. Stop the program that uses it and try again.`);
  process.exit(1);
}
server.printUrls();

const electronExe = createRequire(import.meta.url)('electron');
const electron = spawn(electronExe, ['.', ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' });
electron.on('error', (err) => {
  console.error(`Electron could not start: ${err.message}`);
  process.exit(1);
});
electron.on('exit', code => process.exit(code ?? 1));
