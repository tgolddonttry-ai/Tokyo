const { test } = require('node:test');
const assert = require('node:assert/strict');
const { matchBatch } = require('../utils/inviteMatch');

const first = Object.freeze({ id: '1', joinedTimestamp: 100, bot: false });
const second = Object.freeze({ id: '2', joinedTimestamp: 101, bot: false });
const batch = Object.freeze([first, second]);
const unknown = { code: null, retry: false };
const delayed = { code: null, retry: true };

function snapshot(counts) {
  return new Map(Object.entries(counts));
}

test('matches one join or a whole batch to one increase without changing either snapshot', () => {
  const before = snapshot({ A: 0, B: 7 });
  const after = snapshot({ B: 9, A: 0, newUnused: 0 });
  assert.deepEqual(matchBatch(before, snapshot({ A: 1, B: 7 }), [first]), { code: 'A', retry: false });
  assert.deepEqual(matchBatch(before, after, batch), { code: 'B', retry: false });
  assert.deepEqual(before, snapshot({ A: 0, B: 7 }));
  assert.deepEqual(after, snapshot({ B: 9, A: 0, newUnused: 0 }));
});

test('retries unchanged and partial counters against the original baseline', () => {
  const before = snapshot({ A: 3 });
  assert.deepEqual(matchBatch(before, snapshot({ A: 3 }), batch), delayed);
  assert.deepEqual(matchBatch(before, snapshot({ A: 4 }), batch), delayed);
  assert.deepEqual(matchBatch(before, snapshot({ A: 5 }), batch), { code: 'A', retry: false });
});

test('never assigns individual members by join order when several counters increased', () => {
  const before = snapshot({ A: 3, vanity: 1 });
  assert.deepEqual(matchBatch(before, snapshot({ A: 4, vanity: 2 }), batch), unknown);
  assert.deepEqual(matchBatch(before, snapshot({ A: 5, vanity: 2 }), batch), unknown);
  assert.deepEqual(matchBatch(before, snapshot({ A: 3, vanity: 3 }), batch), { code: 'vanity', retry: false });
});

test('rejects excess uses and an empty batch', () => {
  assert.deepEqual(matchBatch(snapshot({ A: 2 }), snapshot({ A: 5 }), batch), unknown);
  assert.deepEqual(matchBatch(new Map(), new Map(), []), unknown);
});

test('rejects a missing code, a new used code or a reset counter even with an exact increase', () => {
  const before = snapshot({ A: 2, B: 1 });
  assert.deepEqual(matchBatch(before, snapshot({ A: 4 }), batch), unknown);
  assert.deepEqual(matchBatch(before, snapshot({ A: 4, B: 1, C: 1 }), batch), unknown);
  assert.deepEqual(matchBatch(before, snapshot({ A: 4, B: 0 }), batch), unknown);
  assert.deepEqual(matchBatch(new Map(), snapshot({ C: 2 }), batch), unknown);
});

test('an invalid count in either snapshot prevents attribution', () => {
  for (const invalid of [null, undefined, NaN, -1, 0.5, '0']) {
    const before = snapshot({ A: 1, B: 0 });
    const after = snapshot({ A: 3, B: 0 });
    assert.deepEqual(matchBatch(snapshot({ A: 1, B: invalid }), after, batch), unknown);
    assert.deepEqual(matchBatch(before, snapshot({ A: 3, B: invalid }), batch), unknown);
  }
});
