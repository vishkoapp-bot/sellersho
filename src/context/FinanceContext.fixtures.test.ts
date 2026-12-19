import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seedFinanceState } from './FinanceContext';

test('finance fixtures are available only in mock mode', () => {
  const fixtures = [{ id: 'fixture-1' }];

  assert.deepEqual(seedFinanceState(true, fixtures), fixtures);
  assert.deepEqual(seedFinanceState(false, fixtures), []);
});
