import { SUPPORT_CONTACT_ENV, supportContactHref } from '@/lib/support';

/**
 * The grievance/contact destination, rendered from SUPPORT_CONTACT_URL.
 * Unconfigured, this renders an explicit "not yet configured" state — never
 * an invented address (P5: every support reference must lead somewhere real).
 * Server-rendered only: process.env is read at build/render time.
 */
export function SupportContact({ className }: { className?: string }) {
  const href = supportContactHref();
  if (href) {
    return (
      <a className={className} href={href}>
        contact our support team
      </a>
    );
  }
  return (
    <span className={className}>
      contact our support team (the support address is not yet configured — set{' '}
      {SUPPORT_CONTACT_ENV})
    </span>
  );
}
