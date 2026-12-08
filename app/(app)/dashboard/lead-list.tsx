'use client';

import { Fragment, useState, type ReactNode } from 'react';
import styles from '../signal.module.css';

export function LeadList({
  leads,
  showing,
  controls,
  filtered,
}: {
  leads: { id: string; searchText: string; card: ReactNode }[];
  showing: string;
  controls: ReactNode;
  filtered: boolean;
}) {
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const matches = leads.filter(({ searchText }) => searchText.includes(query));

  return (
    <>
      <div className={styles.showing}>
        <h2 className={styles.label} aria-live="polite">
          {showing} · {matches.length}
        </h2>
        {controls}
      </div>
      {leads.length > 0 ? (
        <input
          type="search"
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
      {matches.length === 0 && (query || filtered) ? (
        <p>{query ? 'No leads match your search.' : 'No leads match this filter.'}</p>
      ) : null}
    </>
  );
}
