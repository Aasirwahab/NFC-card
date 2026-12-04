'use client';

import { useEffect, useState } from 'react';
import { ProspectContactForm } from '@/components/prospect-contact-form';
import styles from '@/components/prospect-request.module.css';
import type { ContactForm } from '@/lib/domain/contact-form-view';
import { ApiError, apiGet, apiSend } from '@/lib/http/client';

export function LeaveDetails({ code, first, config }: {
  code: string;
  first: string;
  config: ContactForm;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const path = `/api/landing/${encodeURIComponent(code)}/answers`;

  useEffect(() => {
    let active = true;
    void apiGet<{ saved: boolean }>(path).then((state) => {
      if (active) setSaved(state.saved);
    }).catch(() => {});
    return () => { active = false; };
  }, [path]);

  async function submit() {
    setBusy(true);
    setError('');
    const { contact, ...answers } = values;
    try {
      await apiSend(path, 'POST', { contact, answers, consent: true });
      setValues({});
      setSaved(true);
      setOpen(false);
    } catch (caught) {
      const status = caught instanceof ApiError ? caught.status : 0;
      const reason = caught instanceof ApiError ? caught.message : '';
      setError(
        reason === 'answers_given' ? 'Details have already been shared from another browser.' :
        status === 400 ? 'Check your answers and enter an email address or UK mobile number.' :
        status === 409 ? 'This page has changed. Reload it and try again.' :
        status === 429 ? 'Too many attempts. Please try again later.' :
        'Could not save your details. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.section} aria-label="Leave your details">
      {saved && <p className={styles.label} role="status">Your details were shared with {first}.</p>}
      <button type="button" className={styles.link} aria-expanded={open}
        aria-controls="leave-details-form" disabled={busy} onClick={() => setOpen(!open)}>
        {open ? 'Close contact form' : saved ? 'Update your details' : 'Leave your details'}
      </button>
      <form id="leave-details-form" hidden={!open} onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}>
        {open ? <ProspectContactForm config={config} first={first} values={values}
          busy={busy} onChange={(key, value) => setValues((current) => ({ ...current, [key]: value }))}
        /> : null}
        {error ? <p className="text-crit mt-2 text-sm" role="alert">{error}</p> : null}
      </form>
    </section>
  );
}
