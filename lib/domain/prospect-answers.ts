import { z } from 'zod';
import { comparable } from '@/lib/capture/reconcile';

export function normaliseProspectContact(
  value: string,
): { email: string | null; phone: string | null } | null {
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  const email = value.trim().toLowerCase();
  if (email.length <= 254 && z.email().safeParse(email).success) {
    return { email, phone: null };
  }
  const phone = value.trim().replace(/[\s().-]/g, '');
  if (!/^(?:0|(?:\+|00)440?)7[1-57-9]\d{8}$/.test(phone)) return null;
  return { email: null, phone: `+44${comparable('phone', phone)}` };
}

export const prospectAnswersSchema = z
  .object({
    contact: z
      .string()
      .trim()
      .max(254)
      .refine((value) => normaliseProspectContact(value) !== null),
    consent: z.literal(true),
    answers: z.record(z.string().max(33), z.string().max(300)),
  })
  .strict();
