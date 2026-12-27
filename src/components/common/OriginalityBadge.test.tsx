import React from 'react';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { OriginalityBadge, showOriginalityNotice } from './OriginalityBadge';

test('only confirmed Joy Market items get the badge, preserving the four opt-outs', () => {
  const badge = (id: string, isOriginal?: boolean) => renderToStaticMarkup(<OriginalityBadge product={{ id, isOriginal }} />);
  for (const id of ['jm-356402', 'jm-18101', 'jm-366218', 'jm-126996']) {
    assert.equal(badge(id, true), '');
    assert.equal(badge(id, false), '');
    assert.equal(showOriginalityNotice({ id, isOriginal: false }), false);
  }
  assert.match(badge('jm-79536', true), /اصالت کالا/);
  assert.equal(badge('jm-79536'), '');
  assert.equal(badge('other', true), '');
  assert.ok(showOriginalityNotice({ id: 'other', isOriginal: false }));
});
