import styles from './auth.module.css';

/** Page frame for the five auth screens: centered card, responsive width. */
export function AuthCard({ children }: { children: React.ReactNode }) {
  return (
    <main className={styles.page}>
      <div className={styles.card}>{children}</div>
    </main>
  );
}
