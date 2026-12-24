#!/usr/bin/env node
/*
 * Build the hosted Saldo site into site/public (static assets) and site/dist/worker.js.
 * Run from the expense-tracker folder:  node site/build.mjs
 */
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SITE_DIR, '..');
const PUBLIC_DIR = path.join(SITE_DIR, 'public');
const DIST_DIR = path.join(SITE_DIR, 'dist');
const GENERATED_DIR = path.join(SITE_DIR, 'src', 'generated');

function cleanDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}
function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}
function sizeKB(file) {
  return Math.round(fs.statSync(file).size / 1024) + ' KB';
}

cleanDir(PUBLIC_DIR);
cleanDir(DIST_DIR);
cleanDir(GENERATED_DIR);

/* 1. App files */
for (const name of ['index.html', 'styles.css', 'core.js', 'app.js']) {
  copyFile(path.join(ROOT, name), path.join(PUBLIC_DIR, name));
}
for (const name of ['manifest.webmanifest', 'icon-192.png', 'icon-512.png']) {
  copyFile(path.join(SITE_DIR, 'src', 'static', name), path.join(PUBLIC_DIR, name));
}

/* 2. Core module for the Worker (core.js is a classic browser script; add an ESM export) */
const coreCode = fs.readFileSync(path.join(ROOT, 'core.js'), 'utf8');
fs.writeFileSync(path.join(GENERATED_DIR, 'core.mjs'), coreCode + '\nexport default SaldoCore;\n');

/* 3. Worker bundle (auth SDK + core) */
await build({
  entryPoints: [path.join(SITE_DIR, 'src', 'worker.js')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  mainFields: ['browser', 'module', 'main'],
  conditions: ['workerd', 'worker', 'browser'],
  outfile: path.join(DIST_DIR, 'worker.js'),
  logLevel: 'warning'
});

const workerFile = path.join(DIST_DIR, 'worker.js');
console.log('Saldo site built:');
console.log('  worker: ' + path.relative(ROOT, workerFile) + ' (' + sizeKB(workerFile) + ')');
console.log('  assets: ' + path.relative(ROOT, PUBLIC_DIR) + ' (' + fs.readdirSync(PUBLIC_DIR).sort().join(', ') + ')');
