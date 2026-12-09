'use client';

import { Fragment, useState, type ReactNode } from 'react';
import styles from '../signal.module.css';

export function filterLeads<T extends { searchText: string }>(leads: T[], search: string): T[] {
  const query = search.trim().toLowerCase();
  return query ? leads.filter(({ searchText }) => searchText.toLowerCase().includes(query)) : leads;
}

export function LeadList({
  leads,
  showing,
  controls,
  attention,
  filtered,
}: {
  leads: { id: string; searchText: string; card: ReactNode }[];
  showing: string;
  controls: ReactNode;
  attention: ReactNode;
  filtered: boolean;
}) {
  const [search, setSearch] = useState('');
  const matches = filterLeads(leads, search);
  const searching = search.trim() !== '';

  return (
    <>
      <div className={styles.showing}>
        <h2 className={styles.label} aria-live="polite">
          {showing} · {matches.length}
        </h2>
        {controls}
      </div>
      {attention}
      {leads.length > 0 || search !== '' ? (
        <input
          type="search"
          enterKeyHint="search"
          className={styles.leadSearch}
          aria-label="Search leads by name or company"
          placeholder="Search name or company"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      ) : null}
      {matches.map(({ id, card }) => (
        <Fragment key={id}>{card}</Fragment>
      ))}
      {matches.length === 0 && (searching || filtered) ? (
        <p>{searching ? 'No leads match your search.' : 'No leads match this filter.'}</p>
      ) : null}
    </>
  );
}
