import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { load } = require('js-yaml');
const read = file => fs.readFileSync(new URL(file, import.meta.url), 'utf8');

test('ad hoc test signing grants library validation exception without changing production entitlements', () => {
  const production = read('../resources/entitlements.mac.plist');
  const preview = read('../resources/entitlements.mac.test.plist');
  const config = JSON.parse(read('../package.json'));
  const workflow = load(read('../.github/workflows/macos-test.yml'));
  assert.doesNotMatch(production, /disable-library-validation/);
  assert.match(preview, /<key>com.apple.security.cs.disable-library-validation<\/key>\s*<true\/>/);
  assert.match(preview, /<key>com.apple.security.cs.allow-jit<\/key>\s*<true\/>/);
  assert.equal(config.build.mac.entitlements, 'resources/entitlements.mac.plist');
  assert.equal(config.build.mac.hardenedRuntime, true);
  assert.equal(config.build.mac.notarize, true);
  assert.equal(config.build.mac.forceCodeSigning, true);
  const steps = workflow.jobs.build.steps;
  const build = steps.findIndex(step => step.run?.includes('electron-builder --mac'));
  const smoke = steps.findIndex(step => step.run?.includes('smoke-packaged-mac.mjs'));
  const upload = steps.findIndex(step => step.uses?.startsWith('actions/upload-artifact'));
  assert.match(steps[build].run, /-c.mac.entitlements=resources\/entitlements.mac.test.plist/);
  assert.match(steps[build].run, /-c.mac.entitlementsInherit=resources\/entitlements.mac.test.plist/);
  assert.ok(build < smoke && smoke < upload);
  assert.deepEqual(workflow.jobs.build.strategy.matrix.include.map(row => row.arch).sort(), ['arm64', 'x64']);
  assert.equal(workflow.jobs['upload-r2'].needs, 'build');
  const publish = workflow.jobs['upload-r2'].steps.find(step => step.run?.includes('DEST='));
  assert.match(publish.run, /DEST="s3:\/\/\$\{R2_BUCKET\}\/mac\/"/);
  assert.doesNotMatch(publish.run, /\/testing\//);
});
