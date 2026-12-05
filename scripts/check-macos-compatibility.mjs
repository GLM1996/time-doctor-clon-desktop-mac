import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function deploymentVersions(output) {
  return [...output.matchAll(/cmd LC_(BUILD_VERSION|VERSION_MIN_MACOSX)\b([\s\S]*?)(?=Load command|$)/g)]
    .flatMap(match => {
      // LC_BUILD_VERSION also contains compiler/tool versions. Only minos is the deployment target.
      const pattern = match[1] === 'BUILD_VERSION'
        ? /^\s*minos\s+(\d+(?:\.\d+){0,2})\s*$/m
        : /^\s*version\s+(\d+(?:\.\d+){0,2})\s*$/m;
      const version = match[2].match(pattern);
      return version ? [version[1]] : [];
    });
}

export function newerThan(version, maximum) {
  const a = version.split('.').map(Number);
  const b = maximum.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return false;
}

function* files(root) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const name = path.join(root, entry.name);
    if (entry.isDirectory()) yield* files(name);
    else if (entry.isFile()) yield name;
  }
}

function loadCommands(file) {
  // otool interprets a trailing '(GPU)' / '(Renderer)' as an archive member.
  // Inspect an identical copy with a plain name instead of changing the signed app.
  if (!file.endsWith(')')) return execFileSync('/usr/bin/otool', ['-l', file], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'logyourtime-otool-'));
  try {
    const copy = path.join(directory, 'binary');
    fs.copyFileSync(file, copy);
    return execFileSync('/usr/bin/otool', ['-l', copy], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

export function verify(root = 'release', arch) {
  if (process.platform !== 'darwin') throw new Error('La verificación de binarios requiere macOS y otool.');
  const maximum = JSON.parse(fs.readFileSync('package.json', 'utf8')).build.mac.minimumSystemVersion;
  const magic = new Set(['feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe', 'bebafeca', 'cafebabf', 'bfbafeca']);
  let checked = 0;
  if (arch && !['x64', 'arm64'].includes(arch)) throw new Error('Arquitectura inválida');
  for (const dir of arch ? [arch === 'x64' ? 'mac' : 'mac-arm64'] : ['mac', 'mac-arm64']) {
    const app = path.join(root, dir, 'LogYourTime.app');
    const minimum = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :LSMinimumSystemVersion', path.join(app, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();
    if (newerThan(minimum, maximum)) throw new Error(`${app}: requiere macOS ${minimum}`);
    let binaries = 0;
    for (const file of files(app)) {
      const fd = fs.openSync(file, 'r');
      const header = Buffer.alloc(4);
      try { fs.readSync(fd, header, 0, 4, 0); } finally { fs.closeSync(fd); }
      if (!magic.has(header.toString('hex'))) continue;
      const versions = deploymentVersions(loadCommands(file));
      if (!versions.length) throw new Error(`${file}: no se pudo determinar la versión mínima de macOS`);
      for (const version of versions) {
        if (newerThan(version, maximum)) throw new Error(`${file}: requiere macOS ${version}; máximo permitido ${maximum}`);
      }
      binaries++;
    }
    if (!binaries) throw new Error(`${app}: no se encontraron binarios Mach-O`);
    checked += binaries;
  }
  console.log(`${checked} binarios verificados para macOS ${maximum} y posteriores (${arch || 'Intel y Apple Silicon'}).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) verify('release', process.argv[2]);
