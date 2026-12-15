import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { configureNetworkFamily, describeNetworkError, NETWORK_ATTEMPT_TIMEOUT_MS } from '../src/main/services/networkPolicy.js';

test('prefiere IPv4 y da a cada intento de conexión tiempo suficiente', () => {
  const calls = [];
  configureNetworkFamily({
    dns: { setDefaultResultOrder: value => calls.push(['order', value]) },
    net: {
      setDefaultAutoSelectFamily: value => calls.push(['auto', value]),
      setDefaultAutoSelectFamilyAttemptTimeout: value => calls.push(['timeout', value]),
    },
  });
  assert.deepEqual(calls, [['order', 'ipv4first'], ['auto', true], ['timeout', NETWORK_ATTEMPT_TIMEOUT_MS]]);
  assert.ok(NETWORK_ATTEMPT_TIMEOUT_MS >= 1000);
});

test('describe un AggregateError sin mensaje con su código y los intentos', () => {
  const error = new AggregateError([
    Object.assign(new Error(''), { code: 'ETIMEDOUT', address: '2606:4700::1', port: 443 }),
    Object.assign(new Error(''), { code: 'ETIMEDOUT', address: '172.67.0.1', port: 443 }),
  ], '');
  error.code = 'ETIMEDOUT';
  assert.equal(describeNetworkError(error), 'ETIMEDOUT (ETIMEDOUT 2606:4700::1:443, ETIMEDOUT 172.67.0.1:443)');
  assert.equal(describeNetworkError({ message: '', code: 'ECONNRESET' }), 'ECONNRESET');
  assert.equal(describeNetworkError(new Error('Network Error')), 'Network Error');
});

test('la política de red se instala antes que cualquier servicio', () => {
  const index = readFileSync(new URL('../src/main/index.js', import.meta.url), 'utf8');
  const imports = [...index.matchAll(/^import .*$/gm)].map(match => match[0]);
  assert.equal(imports[1], "import './services/installNetworkPolicy.js';");
  const client = readFileSync(new URL('../src/main/services/apiClient.js', import.meta.url), 'utf8');
  assert.match(client, /if \(!error\.message\) error\.message = describeNetworkError\(error\);/);
});
