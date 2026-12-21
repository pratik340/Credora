import styles from '@/components/dashboard/dashboard.module.css';

/**
 * Loading state: skeleton matching the loaded layout shape (score card +
 * strength card + factor card), per the required off-happy-path states.
 */
export default function DashboardLoading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <div className={styles.grid}>
        <div className={`${styles.card} loading-skeleton`}>
          <h2>Your credit score</h2>
          <p className={styles.bigNumber}>&nbsp;</p>
        </div>
        <div className={`${styles.card} loading-skeleton`}>
          <h2>Credora Profile Strength</h2>
          <p className={styles.bigNumber}>&nbsp;</p>
        </div>
      </div>
      <div className={`${styles.card} loading-skeleton`}>
        <h2>What drives your Profile Strength</h2>
      </div>
    </div>
  );
}
