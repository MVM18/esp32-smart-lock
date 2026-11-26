import test from 'node:test';
import assert from 'node:assert/strict';
import { commandState, nextLockCommand } from '../lib/lock-state.mjs';

test('toggle alternates unlock and lock across successive successful requests', () => {
  for (const initialState of ['LOCKED', null]) {
    let state = initialState;
    const commands = [];
    const states = [];
    for (let click = 0; click < 4; click++) {
      const command = nextLockCommand(state);
      commands.push(command);
      state = commandState(command);
      states.push(state);
    }
    assert.deepEqual(commands, ['unlock', 'lock', 'unlock', 'lock']);
    assert.deepEqual(states, ['UNLOCKED', 'LOCKED', 'UNLOCKED', 'LOCKED']);
  }
});

test('missing or unrecognized commands do not invent a requested state', () => {
  assert.equal(commandState(undefined), null);
  assert.equal(commandState('toggle'), null);
});
