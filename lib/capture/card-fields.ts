import { z } from 'zod';

/**
 * The card's fields and how they are cleaned. Kept free of the model SDK so the browser
 * can use it too (QR codes are cleaned the same way as a photographed card). PURE.
 */

export const outputSchema = z.object({
  name: z.string().max(120).nullable(),
  title: z.string().max(120).nullable(),
  company: z.string().max(160).nullable(),
  email: z.string().max(254).nullable(),
  phone: z.string().max(40).nullable(),
  website: z.string().max(200).nullable(),
});

export type CardFields = {
  name: string | null;
  title: string | null;
  company: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
};

export const NO_CARD: CardFields = {
  name: null,
  title: null,
  company: null,
  email: null,
  phone: null,
  website: null,
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

function text(value: string | null, max: number): string | null {
  const v = value?.replace(/\s+/g, ' ').trim();
  return v ? v.slice(0, max) : null;
}

/** Clean what the model returned. PURE; exported for tests. */
export function cleanCard(raw: z.infer<typeof outputSchema>): CardFields {
  const email = text(raw.email, 254)?.toLowerCase() ?? null;
  const phone = text(raw.phone, 40);
  const website = text(raw.website, 200)
    ?.replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
    .toLowerCase();

  return {
    name: text(raw.name, 120),
    title: text(raw.title, 120),
    company: text(raw.company, 160),
    email: email && EMAIL.test(email) ? email : null,
    phone:
      phone &&
      /\d{6,}/.test(phone.replace(/\D/g, '').padEnd(6, 'x')) &&
      phone.replace(/\D/g, '').length >= 6
        ? phone
        : null,
    website: website && /^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/.test(website) ? website : null,
  };
}
