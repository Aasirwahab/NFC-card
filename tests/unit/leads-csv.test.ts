import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  LEAD_FIELDS_EXPORTED,
  LEAD_FIELDS_NEVER_EXPORTED,
  csvCell,
  leadsCsv,
  type LeadRow,
} from '@/lib/domain/leads-csv';

const row: LeadRow = {
  card_id: 'c1',
  event_sequence_number: 3,
  colour_tag: 'red',
  prospect_name: 'Tom',
  prospect_company: 'Acme',
  prospect_email: 't@x.co',
  prospect_phone: null,
  linkedin_url: null,
  prospect_website: null,
  problems: ['a', 'b'],
  custom_problems: null,
  registered_at: '2026-12-01T10:00:00Z',
  first_viewed_at: null,
  booked: true,
  prospect_submitted_email: null,
  prospect_submitted_phone: null,
  event_name: 'Expo',
  niche: 'Dental',
  prospect_form_answers: [
    { label: 'Budget?', value: 'Small' },
    { label: 'Role', value: '=cmd()' },
  ],
  preferred_channel: 'whatsapp',
  followup_sent_at: '2026-12-02T09:00:00Z',
  followup_outcome: 'replied',
  request: { channel: 'call', kind: 'call', created_at: '2026-12-01T11:00:00Z' },
};

describe('leadsCsv', () => {
  it('keeps the original columns first and appends the new ones', () => {
    const [header] = leadsCsv([row]).split('\r\n');
    expect(header).toBe(
      'card,colour,name,company,email,phone,linkedin,website,problems,registered_at,opened_at,booked,prospect_submitted_email,prospect_submitted_phone,event,category,prospect_answers,preferred_channel,followup_sent_at,followup_outcome,request',
    );
  });

  it('writes the new cells, flattening the prospect answers', () => {
    const line = leadsCsv([row]).split('\r\n')[1]!;
    expect(line).toContain(',Expo,Dental,Budget? Small; Role: =cmd(),whatsapp,');
    expect(line).toContain(',replied,call call 2026-12-01T11:00:00Z');
  });

  it('leaves new cells blank when absent, and never exports the private note', () => {
    const blank = {
      ...row,
      event_name: null,
      niche: null,
      prospect_form_answers: null,
      preferred_channel: null,
      followup_sent_at: null,
      followup_outcome: null,
      request: null,
      memorable_info: 'secret note',
    } as LeadRow;
    const csv = leadsCsv([blank]);
    expect(csv.endsWith(',yes,,,,,,,,,')).toBe(true);
    expect(csv).not.toContain('secret note');
  });

  it('guards formula injection', () => {
    expect(csvCell('=1+1')).toBe("'=1+1");
    const csv = leadsCsv([{ ...row, niche: '@evil', preferred_channel: '+x' }]);
    expect(csv).toContain("'@evil");
    const answers = leadsCsv([
      { ...row, prospect_form_answers: [{ label: '=SUM(1)', value: 'x' }] },
    ]);
    expect(answers).toContain("'=SUM(1): x");
    expect(csv).toContain("'+x");
  });
});

describe('every lead field has an export decision', () => {
  const dir = 'app/(app)/sessions/[id]/edit/';
  const shown = new Set(
    ['page.tsx', 'details-form.tsx', 'lead-summary.tsx', 'mark-booked.tsx', 'reach-by.tsx'].flatMap(
      (f) => [...readFileSync(dir + f, 'utf8').matchAll(/\bsession\.([a-z_]+)/g)].map((m) => m[1]!),
    ),
  );
  // Not read as session.x in those files, but shown on the lead profile.
  for (const extra of [
    'event_name',
    'request',
    'booked',
    'followup_sent_at',
    'prospect_form_answers',
  ])
    shown.add(extra);

  it('is a CSV column or on the never-exported list, never neither', () => {
    const decided = new Set<string>([
      ...LEAD_FIELDS_EXPORTED,
      ...Object.keys(LEAD_FIELDS_NEVER_EXPORTED),
    ]);
    const undecided = [...shown].filter((f) => !decided.has(f));
    expect(undecided).toEqual([]);
  });

  it('never lists a field as both, and keeps the private note out', () => {
    for (const f of LEAD_FIELDS_EXPORTED) expect(LEAD_FIELDS_NEVER_EXPORTED).not.toHaveProperty(f);
    expect(LEAD_FIELDS_NEVER_EXPORTED).toHaveProperty('memorable_info');
    expect(LEAD_FIELDS_EXPORTED).not.toContain('memorable_info');
  });
});
