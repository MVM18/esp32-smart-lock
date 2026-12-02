export const STATUS_FRESH_MS = 30000;

export function commandState(command) {
  if (command === 'lock') return 'LOCKED';
  if (command === 'unlock') return 'UNLOCKED';
  return null;
}

export function nextLockCommand(state) {
  return state === 'UNLOCKED' ? 'lock' : 'unlock';
}
