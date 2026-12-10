'use client';

import { ChevronDown } from 'lucide-react';
import { Fragment, useId, useState, type ReactNode } from 'react';
import { compareBookingStarts, leadGroups, type LeadGroup } from '@/lib/rep/board';
import styles from '../signal.module.css';

type Lead = {
  id: string;
  eventId: string;
  group: LeadGroup | null;
  searchText: string;
  askedAt: number;
  booked: boolean;
  bookedAt: number;
  card: ReactNode;
};

export function filterLeads<T extends { searchText: string }>(leads: T[], search: string): T[] {
  const query = search.trim().toLowerCase();
  return query ? leads.filter(({ searchText }) => searchText.toLowerCase().includes(query)) : leads;
}

const PREVIEW_COUNT = 5;

function LeadRows({ leads }: { leads: Lead[] }) {
  return leads.map(({ id, card }) => <Fragment key={id}>{card}</Fragment>);
}

function LeadGroupSection({
  kind,
  label,
  leads,
}: {
  kind: LeadGroup;
  label: string;
  leads: Lead[];
}) {
  const [expanded, setExpanded] = useState(false);
  const moreId = useId();

  if (!leads.length) return null;
  const visibleCount = kind === 'reply-now' ? leads.length : PREVIEW_COUNT;

  return (
    <section id={kind} className={styles.leadGroup} aria-label={label}>
      <h3 className={styles.label}>
        {label} · {leads.length}
      </h3>
      <LeadRows leads={leads.slice(0, visibleCount)} />
      {leads.length > visibleCount ? (
        <>
          <button
            type="button"
            className={styles.leadDisclosure}
            aria-expanded={expanded}
            aria-controls={moreId}
            onClick={() => setExpanded(!expanded)}
          >
            <span>
              {expanded ? 'Show fewer' : `Show all (${leads.length})`}
              <span className="sr-only"> in {label}</span>
            </span>
            <ChevronDown size={16} aria-hidden="true" />
          </button>
          <div id={moreId} className={styles.leadGroup} hidden={!expanded}>
            {expanded ? <LeadRows leads={leads.slice(visibleCount)} /> : null}
          </div>
        </>
      ) : null}
    </section>
  );
}

function LeadDisclosure({
  label,
  count,
  children,
}: {
  label: string;
  count: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details className={styles.leadArchive} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className={styles.leadDisclosure}>
        <bdi>{label}</bdi>
        <span className={styles.label}>{count}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      {open ? <div className={styles.leadGroup}>{children}</div> : null}
    </details>
  );
}

export function LeadList({
  leads,
  eventId,
  earlierEvents,
  now,
}: {
  leads: Lead[];
  eventId?: string;
  earlierEvents: { id: string; name: string }[];
  now: number;
}) {
  const [search, setSearch] = useState('');
  const searching = search.trim() !== '';
  const archive = new Map(earlierEvents.map(({ id }) => [id, [] as Lead[]]));
  const groups: Record<LeadGroup, Lead[]> = {
    'reply-now': [],
    'needs-you': [],
    waiting: [],
    hot: [],
    saved: [],
  };
  const writing: Lead[] = [];
  let scopedCount = 0;

  for (const lead of leads) {
    if (eventId && lead.eventId !== eventId) continue;
    scopedCount++;
    const earlier = archive.get(lead.eventId);
    if (
      lead.group === 'reply-now' ||
      lead.group === 'hot' ||
      (lead.booked && (lead.group === 'waiting' || lead.group === 'needs-you'))
    )
      groups[lead.group].push(lead);
    else if (earlier) earlier.push(lead);
    else if (lead.group) groups[lead.group].push(lead);
    else writing.push(lead);
  }

  groups['reply-now'].sort((a, b) => a.askedAt - b.askedAt);
  groups.waiting.sort(
    (a, b) =>
      Number(b.booked) - Number(a.booked) || compareBookingStarts(a.bookedAt, b.bookedAt, now),
  );

  const matches = searching ? filterLeads(leads, search) : [];
  const archives = earlierEvents.flatMap(({ id, name }) => {
    const rows = archive.get(id);
    return rows?.length ? [{ id, name, rows }] : [];
  });

  return (
    <>
      <h2 className={styles.label} aria-live="polite">
        {searching ? `Search results · ${matches.length}` : `Leads · ${scopedCount}`}
      </h2>
      {leads.length > 0 || search !== '' ? (
        <input
          type="search"
          enterKeyHint="search"
          className={styles.leadSearch}
          aria-label="Search people, companies or what you talked about"
          placeholder="Search people or notes"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      ) : null}
      {searching ? (
        matches.length ? (
          <LeadRows leads={matches} />
        ) : (
          <p>No leads match your search.</p>
        )
      ) : (
        <>
          {eventId && leads.length > 0 && !scopedCount ? <p>No leads for this event yet.</p> : null}
          {leadGroups.map(({ key, label }) => (
            <LeadGroupSection key={key} kind={key} label={label} leads={groups[key]} />
          ))}
          {writing.length ? (
            <LeadDisclosure label="Preparing pages" count={writing.length}>
              <LeadRows leads={writing} />
            </LeadDisclosure>
          ) : null}
          {archives.length ? (
            <LeadDisclosure
              label="Earlier events"
              count={archives.reduce((sum, { rows }) => sum + rows.length, 0)}
            >
              {archives.map(({ id, name, rows }) => (
                <LeadDisclosure key={id} label={name} count={rows.length}>
                  <LeadRows leads={rows} />
                </LeadDisclosure>
              ))}
            </LeadDisclosure>
          ) : null}
        </>
      )}
    </>
  );
}
