import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

if (process.platform !== 'darwin') throw new Error('Esta prueba requiere macOS.');
const arch = process.argv[2];
if (!['x64', 'arm64'].includes(arch) || arch !== process.arch) {
  throw new Error('Ejecuta la prueba en un runner nativo de la arquitectura del instalador.');
}
const version = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'logyourtime-dmg-smoke-'));
const mount = path.join(temporary, 'volume');
const app = path.join(temporary, 'LogYourTime.app');
const reportPath = path.resolve(`release/smoke-${arch}.log`);
const started = Date.now();
let mounted = false;
let child;
let exited = false;
let output = '';
const report = message => {
  console.log(message);
  fs.appendFileSync(reportPath, `${message}\n`);
};

function* logs(root, depth = 0) {
  if (!fs.existsSync(root) || depth > 3) return;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const file = path.join(root, entry.name);
    if (entry.isDirectory()) yield* logs(file, depth + 1);
    else if (entry.isFile() && entry.name.endsWith('.log') && fs.statSync(file).mtimeMs >= started) yield file;
  }
}

try {
  fs.mkdirSync(mount);
  execFileSync('/usr/bin/hdiutil', ['attach', path.resolve(`release/LogYourTime-${version}-${arch}.dmg`), '-readonly', '-nobrowse', '-mountpoint', mount]);
  mounted = true;
  execFileSync('/usr/bin/ditto', [path.join(mount, 'LogYourTime.app'), app]);
  execFileSync('/usr/bin/hdiutil', ['detach', mount]);
  mounted = false;
  const framework = path.join(app, 'Contents/Frameworks/Electron Framework.framework');
  fs.accessSync(path.join(framework, 'Electron Framework'));
  for (const target of [app, framework]) {
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=2', target]);
  }
  const signature = spawnSync('/usr/bin/codesign', ['-d', '--entitlements', ':-', app], { encoding: 'utf8' });
  if (signature.status !== 0) throw new Error(`No se pudieron leer los permisos: ${signature.stderr}`);
  const plistPath = path.join(temporary, 'entitlements.plist');
  const start = signature.stdout.indexOf('<?xml');
  if (start < 0) throw new Error('No se encontraron los permisos de la firma ad hoc.');
  fs.writeFileSync(plistPath, signature.stdout.slice(start));
  const granted = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :com.apple.security.cs.disable-library-validation', plistPath], { encoding: 'utf8' }).trim();
  if (granted !== 'true') throw new Error('Falta el permiso necesario para cargar Electron Framework con firma ad hoc.');
  report(`Firma, framework y permisos verificados: ${arch}`);
  const executable = path.join(app, 'Contents/MacOS/LogYourTime');
  execFileSync('/usr/bin/lipo', ['-verify_arch', arch === 'x64' ? 'x86_64' : 'arm64', executable]);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  child = spawn(executable, [`--user-data-dir=${path.join(temporary, 'profile')}`, '--enable-logging=stderr'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { output += data; });
  child.on('error', error => { exited = true; output += error.stack; });
  child.on('exit', (code, signal) => { exited = true; output += `\nExit: ${code}, signal: ${signal}\n`; });
  let ready = false;
  for (let second = 0; second < 45; second++) {
    await delay(1000);
    const appLogs = [...logs(path.join(os.homedir(), 'Library/Logs'))]
      .map(file => fs.readFileSync(file, 'utf8')).join('\n');
    const combined = output + appLogs;
    if (exited) throw new Error(`La aplicación terminó durante el arranque.\n${combined}`);
    if (/Error no controlado|Promesa rechazada sin controlar|No se pudo cargar el renderer|Namespace DYLD|Library not loaded|not valid for use in process/i.test(combined)) {
      throw new Error(`Error de arranque.\n${combined}`);
    }
    ready = combined.includes('Ventana principal mostrada');
    if (ready && second >= 19) {
      report(combined);
      break;
    }
  }
  if (!ready) throw new Error(`No se confirmó la apertura de la ventana.\n${output}`);
  report(`DMG ${version} ${arch}: ventana abierta y proceso estable al menos 20 segundos.`);
} catch (error) {
  report(error.stack || String(error));
  process.exitCode = 1;
} finally {
  if (child && !exited) {
    child.kill('SIGTERM');
    for (let i = 0; i < 10 && !exited; i++) await delay(500);
    if (!exited) { child.kill('SIGKILL'); await delay(500); }
  }
  if (mounted) execFileSync('/usr/bin/hdiutil', ['detach', mount]);
  fs.rmSync(temporary, { recursive: true, force: true });
}
