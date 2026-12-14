import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roleRank, assertCanModifyTarget, ForbiddenError, canEdit, canManageUsers } from '../lib/authz.ts';
import type { AppUser } from '../lib/authTypes.ts';

const mk = (over: Partial<AppUser>): AppUser => ({
  id: 1, loginId: 'a', email: null, displayName: null, department: null,
  role: 'edit', disabled: false, lastLoginAt: null, ...over,
});

test('roleRank: admin>edit>view', () => {
  assert.ok(roleRank('admin') > roleRank('edit'));
  assert.ok(roleRank('edit') > roleRank('view'));
});

test('最後のadminを降格→Forbidden', () => {
  const actor = mk({ id: 1, role: 'admin' });
  const target = mk({ id: 2, role: 'admin' });
  assert.throws(() => assertCanModifyTarget(actor, target, 1, { role: 'edit' }), ForbiddenError);
});

test('最後のadminを削除/無効化→Forbidden', () => {
  const actor = mk({ id: 1, role: 'admin' });
  const target = mk({ id: 2, role: 'admin' });
  assert.throws(() => assertCanModifyTarget(actor, target, 1, { delete: true }), ForbiddenError);
  assert.throws(() => assertCanModifyTarget(actor, target, 1, { disable: true }), ForbiddenError);
});

test('自分自身の削除/降格→Forbidden', () => {
  const actor = mk({ id: 1, role: 'admin' });
  assert.throws(() => assertCanModifyTarget(actor, actor, 2, { delete: true }), ForbiddenError);
  assert.throws(() => assertCanModifyTarget(actor, actor, 2, { role: 'edit' }), ForbiddenError);
});

test('admin複数なら他adminの降格はOK', () => {
  const actor = mk({ id: 1, role: 'admin' });
  const target = mk({ id: 2, role: 'admin' });
  assert.doesNotThrow(() => assertCanModifyTarget(actor, target, 2, { role: 'edit' }));
});

test('再有効化(disable:false)は最後のadminでも許可', () => {
  const actor = mk({ id: 1, role: 'admin' });
  const target = mk({ id: 2, role: 'admin', disabled: true });
  assert.doesNotThrow(() => assertCanModifyTarget(actor, target, 1, { disable: false }));
});

test('canEdit: edit と admin は true、view は false', () => {
  assert.equal(canEdit('admin'), true);
  assert.equal(canEdit('edit'), true);
  assert.equal(canEdit('view'), false);
});

test('canManageUsers: admin だけ true', () => {
  assert.equal(canManageUsers('admin'), true);
  assert.equal(canManageUsers('edit'), false);
  assert.equal(canManageUsers('view'), false);
});
