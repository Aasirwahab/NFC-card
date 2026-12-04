'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireStaff } from '@/lib/auth/staff';
import { serviceClient } from '@/lib/db/service';
import { audit } from '@/lib/ops/audit';
import { inviteByEmail, inviteSchema, setApproval } from '@/lib/ops/access';

/**
 * Early access decisions. Each action re-checks the staff gate itself (a server
 * action is a public POST endpoint) and leaves a staff_audit_log row.
 */

const idSchema = z.object({ id: z.uuid() });

async function decide(formData: FormData, approve: boolean): Promise<void> {
  const staff = await requireStaff();
  const parsed = idSchema.safeParse({ id: formData.get('id') });
  if (!parsed.success) redirect('/ops/access?error=invalid');

  const changed = await setApproval(serviceClient(), parsed.data.id, approve, staff.email);
  if (!changed) redirect('/ops/access?error=not_found');

  await audit({
    actor: staff.email,
    action: approve ? 'approve_access' : 'revoke_access',
    meta: { requestId: parsed.data.id },
  });
  revalidatePath('/ops/access');
  redirect(`/ops/access?done=${approve ? 'approved' : 'revoked'}`);
}

export async function approveAccessAction(formData: FormData): Promise<void> {
  await decide(formData, true);
}

export async function revokeAccessAction(formData: FormData): Promise<void> {
  await decide(formData, false);
}

export async function inviteAccessAction(formData: FormData): Promise<void> {
  const staff = await requireStaff();
  const parsed = inviteSchema.safeParse({
    name: formData.get('name'),
    email: formData.get('email'),
  });
  if (!parsed.success) redirect('/ops/access?error=invalid');

  let id: string;
  try {
    id = await inviteByEmail(serviceClient(), parsed.data, staff.email);
  } catch (e) {
    console.error(JSON.stringify({ event: 'invite_failed', error: String(e) }));
    redirect('/ops/access?error=failed');
  }

  await audit({ actor: staff.email, action: 'invite_access', meta: { requestId: id } });
  revalidatePath('/ops/access');
  redirect('/ops/access?done=invited');
}
