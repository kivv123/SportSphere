import test from 'node:test';
import assert from 'node:assert/strict';
import { sliceForPreview } from './listPreview';

test('sliceForPreview returns full list without collapse when total <= limit', () => {
  const items = [1, 2, 3, 4, 5];
  const res = sliceForPreview(items, false, 6);
  assert.deepEqual(res.visible, [1, 2, 3, 4, 5]);
  assert.equal(res.total, 5);
  assert.equal(res.hasMore, false);
  assert.equal(res.hiddenCount, 0);
  assert.equal(res.isCollapsible, false);
});

test('sliceForPreview truncates to previewLimit when collapsed and expands cleanly', () => {
  const items = Array.from({ length: 18 }, (_, i) => `user-${i + 1}`);
  const collapsed = sliceForPreview(items, false, 6);
  assert.equal(collapsed.visible.length, 6);
  assert.equal(collapsed.total, 18);
  assert.equal(collapsed.hasMore, true);
  assert.equal(collapsed.hiddenCount, 12);
  assert.equal(collapsed.isCollapsible, true);

  const expanded = sliceForPreview(items, true, 6);
  assert.equal(expanded.visible.length, 18);
  assert.equal(expanded.hasMore, false);
  assert.equal(expanded.hiddenCount, 0);
  assert.equal(expanded.isCollapsible, true);
});
