import { BackLink } from '@/components/back-link';
import styles from '../signal.module.css';

export function SetupHeading({ children }: { children: React.ReactNode }) {
  return (
    <header>
      <BackLink href="/settings">Setup</BackLink>
      <h1 className={styles.screenTitle}>{children}</h1>
    </header>
  );
}

export function PortfolioRing({ kept, total }: { kept: number; total: number }) {
  return (
    <span className={styles.portfolioRing} aria-hidden="true">
      <svg viewBox="0 0 80 80">
        {Array.from({ length: total }, (_, index) => (
          <circle
            key={index}
            cx="40"
            cy="40"
            r="35"
            pathLength="100"
            strokeDasharray={`${100 / total - 2} 100`}
            transform={`rotate(${(360 * index) / total - 90} 40 40)`}
            className={index < kept ? undefined : styles.ringTrack}
          />
        ))}
      </svg>
      <span className={styles.number}>
        {kept}/{total}
      </span>
    </span>
  );
}
