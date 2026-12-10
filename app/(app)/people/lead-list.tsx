'use client';

import { ChevronDown, ChevronRight, Lock, Search, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { Avatar } from '../lead-card';
import {
  PREVIEW_ROWS,
  chipMatches,
  eventSections,
  filterLeads,
  groupChips,
  highlightParts,
  newestEventsFirst,
  type EventSection,
  type PeopleChip,
  type PeopleEvent,
  type PeopleLead,
} from '@/lib/rep/people';
import styles from '../signal.module.css';

export type PeopleViewState = {
  search: string;
  chip: PeopleChip;
  /** Section open or closed by the rep; unset sections follow the default (only the first is open). */
  open: Record<string, boolean>;
  expanded: Record<string, boolean>;
};

function Marked({ text, search }: { text: string; search: string }) {
  return highlightParts(text, search).map((part, index) =>
    part.match ? (
      <mark key={index} className={styles.mark}>
        {part.text}
      </mark>
    ) : (
      part.text
    ),
  );
}

function ResultCard({ lead, search }: { lead: PeopleLead; search: string }) {
  const query = search.trim().toLowerCase();
  const custom =
    lead.customProblems && query && lead.customProblems.toLowerCase().includes(query)
      ? lead.customProblems
      : null;
  const problems = custom ? [...lead.problems, custom] : lead.problems;
  return (
    <article className={`${styles.tile} ${styles.lead}`}>
      <div className={styles.leadTop}>
        <Avatar initials={lead.initials} />
        <div className="min-w-0">
          <h3 className="font-semibold wrap-anywhere">
            <Link className={styles.openLead} href={`/sessions/${lead.id}/edit`}>
              <bdi>
                <Marked text={lead.name} search={search} />
              </bdi>
            </Link>
          </h3>
          {lead.company ? (
            <p className="wrap-anywhere">
              <bdi>
                <Marked text={lead.company} search={search} />
              </bdi>
            </p>
          ) : null}
          <p className={styles.label}>
            {lead.status} · {lead.age}
          </p>
        </div>
      </div>
      {lead.note ? (
        <p className={styles.privateNote}>
          <Lock size={16} aria-hidden="true" />
          <span className="wrap-anywhere">
            <span className="sr-only">Private note: </span>
            <Marked text={lead.note} search={search} />
          </span>
        </p>
      ) : null}
      {problems.length ? (
        <ul className={styles.problems} aria-label="Problems">
          {problems.map((problem, index) => (
            <li key={`${index}-${problem}`}>
              <Marked text={problem} search={search} />
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}

function PersonRow({ lead }: { lead: PeopleLead }) {
  return (
    <li className={styles.personRow}>
      <Avatar initials={lead.initials} />
      <div className="min-w-0">
        <p className="font-semibold wrap-anywhere">
          <Link className={styles.openLead} href={`/sessions/${lead.id}/edit`}>
            <bdi>{lead.name}</bdi>
          </Link>
        </p>
        {lead.company ? (
          <p className={styles.personCompany}>
            <bdi>{lead.company}</bdi>
          </p>
        ) : null}
      </div>
      <p className={`${styles.label} ${styles.personStatus}`}>{lead.status}</p>
    </li>
  );
}

function EventBlock({
  section,
  open,
  expanded,
  onOpen,
  onExpand,
}: {
  section: EventSection;
  open: boolean;
  expanded: boolean;
  onOpen: () => void;
  onExpand: () => void;
}) {
  const bodyId = useId();
  const rest = section.leads.length - PREVIEW_ROWS;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section className={styles.eventBlock} aria-label={section.name}>
      <h3>
        <button
          type="button"
          className={styles.eventHead}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onOpen}
        >
          <span className={`${styles.label} ${styles.eventHeadName}`}>
            <bdi>{section.name}</bdi>
            {section.date ? ` ${section.date}` : ''}
          </span>
          <span className={styles.label}>{section.leads.length}</span>
          <Chevron size={16} aria-hidden="true" />
        </button>
      </h3>
      <div id={bodyId}>
        {open ? (
          <>
            <ul className={styles.flatRows}>
              {(expanded ? section.leads : section.leads.slice(0, PREVIEW_ROWS)).map((lead) => (
                <PersonRow key={lead.id} lead={lead} />
              ))}
            </ul>
            {rest > 0 ? (
              <button
                type="button"
                className={styles.showMore}
                aria-expanded={expanded}
                onClick={onExpand}
              >
                {expanded ? 'Show fewer' : `Show ${rest} more`}
                <span className="sr-only"> in {section.name}</span>
              </button>
            ) : null}
          </>
        ) : null}
      </div>
    </section>
  );
}

/** The People tab as a function of its state: search, one chip, and which sections are open. */
export function PeopleView({
  leads,
  events,
  state,
  onChange,
}: {
  leads: PeopleLead[];
  events: PeopleEvent[];
  state: PeopleViewState;
  onChange: (patch: Partial<PeopleViewState>) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const chipRow = useRef<HTMLDivElement>(null);
  const { search, chip } = state;
  const searching = search.trim() !== '';
  const scoped = leads.filter((lead) => chipMatches(lead, chip));
  const matches = searching ? filterLeads(scoped, search) : [];
  const sections = eventSections(scoped, events);
  const chips = [
    ...groupChips,
    ...newestEventsFirst(events, leads).map(({ id, name }) => ({
      key: `event:${id}` as const,
      label: name,
    })),
  ];
  const chipLabel = chips.find(({ key }) => key === chip)?.label ?? 'All';

  // A chip chosen by ?event= may start off-screen in the scrolling row.
  useEffect(() => {
    const pressed = chipRow.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (pressed && chipRow.current) chipRow.current.scrollLeft = pressed.offsetLeft - 16;
  }, []);

  return (
    <>
      {leads.length > 0 || searching ? (
        <div className={styles.peopleSearch}>
          <Search size={20} aria-hidden="true" />
          <input
            ref={input}
            type="search"
            enterKeyHint="search"
            aria-label="Search people, companies or what you talked about"
            placeholder="Search people or notes"
            value={search}
            onChange={(event) => onChange({ search: event.target.value })}
          />
          {search ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                onChange({ search: '' });
                input.current?.focus();
              }}
            >
              <X size={20} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}

      {leads.length > 0 ? (
        <div ref={chipRow} className={styles.chipRow} role="group" aria-label="Filter people">
          {chips.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              className={styles.chip}
              aria-pressed={key === chip}
              onClick={() => onChange({ chip: key })}
            >
              <bdi>{label}</bdi>
            </button>
          ))}
        </div>
      ) : null}

      {searching ? (
        <>
          <div className={styles.sectionHead}>
            <h2 className={styles.label} aria-live="polite">
              {matches.length} {matches.length === 1 ? 'match' : 'matches'}
            </h2>
            <p className={styles.label}>Name, note, problem</p>
          </div>
          {matches.map((lead) => (
            <ResultCard key={lead.id} lead={lead} search={search} />
          ))}
          <p className={styles.peopleNote}>
            {matches.length ? 'No other matches.' : 'No matches.'} Browse everyone by event.
          </p>
        </>
      ) : null}

      {leads.length === 0 ? (
        <p className={styles.peopleNote}>No people yet.</p>
      ) : (
        <>
          <h2 className={`${styles.label} ${styles.byEvent}`}>
            {chip === 'all' ? 'Everyone' : chipLabel}, by event
          </h2>
          {sections.length ? (
            <div className={styles.eventBlocks}>
              {sections.map((section, index) => (
                <EventBlock
                  key={section.id}
                  section={section}
                  open={state.open[section.id] ?? index === 0}
                  expanded={state.expanded[section.id] ?? false}
                  onOpen={() =>
                    onChange({
                      open: {
                        ...state.open,
                        [section.id]: !(state.open[section.id] ?? index === 0),
                      },
                    })
                  }
                  onExpand={() =>
                    onChange({
                      expanded: { ...state.expanded, [section.id]: !state.expanded[section.id] },
                    })
                  }
                />
              ))}
            </div>
          ) : (
            <p className={styles.peopleNote}>Nobody here yet.</p>
          )}
        </>
      )}
    </>
  );
}

export function LeadList({
  leads,
  events,
  chip,
}: {
  leads: PeopleLead[];
  events: PeopleEvent[];
  chip: PeopleChip;
}) {
  const [state, setState] = useState<PeopleViewState>({
    search: '',
    chip,
    open: {},
    expanded: {},
  });
  return (
    <PeopleView
      leads={leads}
      events={events}
      state={state}
      onChange={(patch) => setState((current) => ({ ...current, ...patch }))}
    />
  );
}
