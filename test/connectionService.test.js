import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { shouldApplyProbeResult } from '../src/main/services/connectivityProbePolicy.js';

const source = readFileSync(new URL('../src/main/services/connectionService.js', import.meta.url), 'utf8')
  .replace(/^import[\s\S]*?;\r?\n/gm, '')
  .replace('export default new ConnectionService();', 'globalThis.ConnectionService = ConnectionService;');

function setup() {
  let healthy = true, listener, delay;
  const context = vm.createContext({
    BrowserWindow: { getAllWindows: () => [] }, IPC_CHANNELS: {},
    logger: { info() {}, warn() {}, debug() {} },
    shouldApplyProbeResult, createSingleFlightRunner: () => async fn => fn(),
    apiClient: { healthCheck: async () => healthy, onConnectionChange: fn => { listener = fn; } },
    setTimeout: (fn, ms) => { delay = ms; return 1; }, clearTimeout() {},
  });
  vm.runInContext(source, context);
  const service = new context.ConnectionService();
  return { service, health: value => { healthy = value; }, signal: value => listener(value), delay: () => delay, context };
}

test('requires three failures, verifies quickly, and recovers on the first healthy probe', async () => {
  const { service, health, delay } = setup();
  service.running = true;
  await service.checkNow();
  assert.equal(service.getStatus(), true);
  health(false);
  for (let i = 0; i < 2; i++) {
    await service.checkNow();
    assert.equal(service.getStatus(), true);
    assert.equal(delay(), 3000);
  }
  await service.checkNow();
  assert.equal(service.getStatus(), false);
  assert.equal(delay(), 10000);
  health(true);
  await service.checkNow();
  assert.equal(service.getStatus(), true);
  assert.equal(service.failedChecks, 0);
  assert.equal(delay(), 30000);
});

test('offline hints verify the server without immediately changing status', async () => {
  const { service } = setup();
  service.connected = true;
  let checks = 0;
  service.checkNow = () => { checks++; };
  service.handleNetworkHint(false);
  assert.equal(service.getStatus(), true);
  assert.equal(checks, 1);
});

test('fresh API success overrides an in-flight failed probe and resets failures', async () => {
  const { service, signal, context } = setup();
  service.start();
  await service.checkNow();
  service.failedChecks = 2;
  let finish;
  context.apiClient.healthCheck = () => new Promise(resolve => { finish = resolve; });
  const pending = service.checkNow();
  signal(true);
  finish(false);
  await pending;
  assert.equal(service.getStatus(), true);
  assert.equal(service.failedChecks, 0);
});
