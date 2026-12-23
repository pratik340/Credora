/**
 * Draft-status banner for the legal pages. The notice and Terms are drafts
 * pending legal review — locked decision for P5 PR-C — and every page says
 * so in place, before any substantive content.
 */
export function DraftStatusBanner() {
  return (
    <p className="draft-banner" role="note">
      <strong>Draft — not yet in effect.</strong> This document is a draft pending legal review.
      It must be reviewed and approved by a qualified legal adviser before Credora launches to
      users or relies on it in production. It is published here for review only.
    </p>
  );
}
