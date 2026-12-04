import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isStaff: true,
  audit: vi.fn(),
  update: vi.fn(),
  insert: vi.fn(),
  rows: [] as { id: string; email: string }[],
}));

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('@/lib/auth/staff', () => ({
  requireStaff: async () => {
    if (!mocks.isStaff) throw new Error('NOT_FOUND');
    return { userId: 's', email: 'staff@insignar.com' };
  },
}));
vi.mock('@/lib/ops/audit', () => ({ audit: mocks.audit }));
vi.mock('@/lib/db/service', () => ({
  serviceClient: () => ({
    from: () => ({
      update: (values: Record<string, unknown>) => {
        mocks.update(values);
        const chain = {
          eq: (col: string, v: string) => ({
            select: async () => ({
              data: mocks.rows.filter((r) => (r as Record<string, string>)[col] === v),
              error: null,
            }),
          }),
        };
        return chain;
      },
      insert: (values: Record<string, unknown>) => {
        mocks.insert(values);
        return {
          select: () => ({ single: async () => ({ data: { id: 'new-id' }, error: null }) }),
        };
      },
    }),
  }),
}));

import {
  approveAccessAction,
  inviteAccessAction,
  revokeAccessAction,
} from '@/app/(ops)/ops/access/actions';

const ID = '11111111-1111-4111-8111-111111111111';
const f = (o: Record<string, string>) => {
  const d = new FormData();
  for (const [k, v] of Object.entries(o)) d.set(k, v);
  return d;
};

beforeEach(() => {
  mocks.isStaff = true;
  mocks.audit.mockReset();
  mocks.update.mockReset();
  mocks.insert.mockReset();
  mocks.rows = [{ id: ID, email: 'rep@example.com' }];
});

describe('access actions', () => {
  it('refuse non-staff before touching the table', async () => {
    mocks.isStaff = false;
    await expect(approveAccessAction(f({ id: ID }))).rejects.toThrow('NOT_FOUND');
    await expect(revokeAccessAction(f({ id: ID }))).rejects.toThrow('NOT_FOUND');
    await expect(inviteAccessAction(f({ name: 'A', email: 'a@example.com' }))).rejects.toThrow(
      'NOT_FOUND',
    );
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('approve stamps approved_by with the staff email and audits', async () => {
    await expect(approveAccessAction(f({ id: ID }))).rejects.toThrow('done=approved');
    expect(mocks.update.mock.calls[0]![0]).toMatchObject({ approved_by: 'staff@insignar.com' });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'approve_access', actor: 'staff@insignar.com' }),
    );
  });

  it('revoke clears approval and audits', async () => {
    await expect(revokeAccessAction(f({ id: ID }))).rejects.toThrow('done=revoked');
    expect(mocks.update.mock.calls[0]![0]).toEqual({ approved_at: null, approved_by: null });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'revoke_access' }));
  });

  it('rejects a bad id and an unknown request without auditing', async () => {
    await expect(approveAccessAction(f({ id: 'nope' }))).rejects.toThrow('error=invalid');
    mocks.rows = [];
    await expect(approveAccessAction(f({ id: ID }))).rejects.toThrow('error=not_found');
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it('invite approves an existing request without creating a second row', async () => {
    await expect(inviteAccessAction(f({ name: 'Rep', email: 'REP@example.com' }))).rejects.toThrow(
      'done=invited',
    );
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('invite creates an approved row for a new email, lower-cased', async () => {
    mocks.rows = [];
    await expect(
      inviteAccessAction(f({ name: 'New Rep', email: 'New@Example.com' })),
    ).rejects.toThrow('done=invited');
    expect(mocks.insert.mock.calls[0]![0]).toMatchObject({
      name: 'New Rep',
      email: 'new@example.com',
      approved_by: 'staff@insignar.com',
    });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'invite_access' }));
  });

  it('invite rejects a malformed email', async () => {
    await expect(inviteAccessAction(f({ name: 'X', email: 'not-an-email' }))).rejects.toThrow(
      'error=invalid',
    );
  });
});
