import test from 'node:test';
import assert from 'node:assert/strict';
import { pruneOfflineQueue, pruneOfflineQueueDetailed } from '../src/main/services/offlineQueuePolicy.js';
import { holdPendingSession } from '../src/main/services/pendingSessionPolicy.js';

// DESK-03: las sesiones retenidas por un 401 no se podan y los descartes se cuentan.
const DAY = 86400000;
const now = Date.parse('2026-12-15T12:00:00.000Z');
const at = days => new Date(now - days * DAY).toISOString();
const held = item => Boolean(item.heldAt);

test('DESK-03: una sesión retenida sobrevive a la antigüedad máxima', () => {
  const vacation = holdPendingSession({ localId: 'vacaciones', createdAt: at(20) }, new Error('401'), now - 19 * DAY);
  const old = { localId: 'vieja', createdAt: at(20) };
  const report = pruneOfflineQueueDetailed([vacation, old], { now, maxOfflineDays: 7, isProtected: held });
  assert.deepEqual(report.items.map(item => item.localId), ['vacaciones']);
  assert.equal(report.dropped, 1);
});

test('DESK-03: el límite de tamaño nunca expulsa sesiones retenidas', () => {
  const items = [
    { localId: 'h1', createdAt: at(1), heldAt: at(1) },
    { localId: 'a', createdAt: at(1) },
    { localId: 'b', createdAt: at(1) },
    { localId: 'h2', createdAt: at(1), heldAt: at(1) },
    { localId: 'c', createdAt: at(1) },
  ];
  const report = pruneOfflineQueueDetailed(items, { now, maxItems: 2, isProtected: held });
  assert.deepEqual(report.items.map(item => item.localId), ['h1', 'b', 'h2', 'c']);
  assert.equal(report.dropped, 1);
});

test('DESK-03: avisa de las sesiones que caducan en menos de 24 h', () => {
  const report = pruneOfflineQueueDetailed([
    { localId: 'pronto', createdAt: at(6.5) },
    { localId: 'reciente', createdAt: at(1) },
  ], { now, maxOfflineDays: 7 });
  assert.equal(report.expiringSoon, 1);
  assert.equal(report.dropped, 0);
});

test('DESK-03: holdPendingSession conserva la primera fecha de retención', () => {
  const first = holdPendingSession({ localId: 'x' }, new Error('401'), now - DAY);
  const again = holdPendingSession(first, new Error('401'), now);
  assert.equal(again.heldAt, new Date(now - DAY).toISOString());
});

test('DESK-03: pruneOfflineQueue mantiene su contrato anterior', () => {
  const result = pruneOfflineQueue([{ createdAt: at(10) }, { createdAt: at(1) }], { now, maxOfflineDays: 7 });
  assert.equal(result.length, 1);
});
