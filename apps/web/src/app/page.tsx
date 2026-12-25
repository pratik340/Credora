import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth/options';
import AppNav from '@/components/app/AppNav';

/**
 * The public homepage. Server component; the only client island is AppNav.
 * Copy rule (see the dashboard copy-lint): Credora never claims bureau
 * reproduction, promised improvement, or live integrations — every
 * statement here describes what the product actually does: user-entered
 * data, transparent rule-backed analysis, and user-owned data.
 */

const FEATURES = [
  {
    title: 'Your data, entered by you',
    body: 'Type in your own credit lines, payments, and enquiries — or explore with a clearly-labeled sample profile. Credora never connects to a credit bureau.',
  },
  {
    title: 'Transparent by design',
    body: 'Every number Credora shows links back to the rule that produced it. No black box — open the trace and read the reasoning.',
  },
  {
    title: 'Profile Strength',
    body: "A 0–100 measure built from Credora's own published rules — not a credit score, and never a stand-in for one.",
  },
  {
    title: 'Simulator scratch pad',
    body: 'Ask what-if before you act: model a payment change or a new enquiry and see how the analysis responds, without touching your profile.',
  },
  {
    title: 'Action plan',
    body: 'A personalized plan of concrete steps, generated from your profile and tracked to completion.',
  },
  {
    title: 'Your data stays yours',
    body: 'Export everything as JSON, or delete it permanently from Data & privacy. Your profile is never shared.',
  },
] as const;

const IMPROVEMENT_GUIDANCE = [
  'Keep every EMI and card payment on time — history builds from the first month.',
  'Use a small share of any card limit you have; low utilization reads as low risk.',
  'Avoid applying for several credit lines close together.',
  'Check your Data quality notes — fixing them makes your analysis more accurate.',
] as const;

function ProductVisual() {
  return (
    <div className="relative mx-auto w-full max-w-md">
      <div className="rounded-card border border-surface-border bg-surface p-6 shadow-panel">
        <p className="text-xs font-semibold uppercase tracking-widest text-ink-500">
          Profile Strength
        </p>
        <div className="mt-2 flex items-end gap-3">
          <span className="text-5xl font-bold tracking-tight text-ink-900">—</span>
          <span className="mb-1 inline-block rounded-full bg-brand-50 px-3 py-0.5 text-xs font-semibold tracking-widest text-brand-700">
            RULE-BACKED
          </span>
        </div>
        <ul className="mt-5 list-none space-y-3">
          {['Payment history', 'Credit utilization', 'Credit mix & age', 'Recent hard enquiries'].map(
            (factor, index) => (
              <li key={factor}>
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium text-ink-700">{factor}</span>
                  <span className="text-xs text-ink-400">weighted</span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-surface-muted">
                  <div
                    className="h-1.5 rounded-full bg-brand-500"
                    style={{ width: `${[78, 55, 64, 40][index]}%` }}
                    aria-hidden="true"
                  />
                </div>
              </li>
            ),
          )}
        </ul>
        <p className="mt-5 border-t border-dashed border-surface-border pt-3 font-mono text-xs text-ink-500">
          Every number links to its rule — open the trace on any card.
        </p>
      </div>
    </div>
  );
}

export default async function Home() {
  const session = await getServerSession(authOptions);
  const signedIn = Boolean(session);

  return (
    <div className="flex min-h-screen flex-col bg-surface-muted text-ink-900">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      <header className="border-b border-surface-border bg-surface">
        <AppNav signedIn={signedIn} />
      </header>

      <main id="main-content" className="flex-1 focus:outline-none">
        {/* Hero */}
        <section className="mx-auto grid w-full max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 md:grid-cols-2 md:py-20">
          <div>
            <p className="text-sm font-semibold uppercase tracking-widest text-brand-500">
              India-first credit health
            </p>
            <h1 className="mt-3 text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
              Understand your credit profile — clearly.
            </h1>
            <p className="mt-4 max-w-prose text-lg text-ink-600">
              Identify issues and act with personalized, explainable recommendations. You enter
              your own details, or explore with a clearly-labeled sample profile — Credora never
              connects to a credit bureau.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              {signedIn ? (
                <a
                  href="/dashboard"
                  className="rounded-control bg-brand-500 px-5 py-2.5 font-semibold text-surface shadow-card transition-colors hover:bg-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                >
                  Open your dashboard
                </a>
              ) : (
                <>
                  <a
                    href="/register"
                    className="rounded-control bg-brand-500 px-5 py-2.5 font-semibold text-surface shadow-card transition-colors hover:bg-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                  >
                    Get Started
                  </a>
                  <a
                    href="/login"
                    className="rounded-control border border-surface-border bg-surface px-5 py-2.5 font-semibold text-ink-700 transition-colors hover:border-brand-300 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
                  >
                    Sign In
                  </a>
                </>
              )}
            </div>
          </div>
          <ProductVisual />
        </section>

        {/* Feature highlights */}
        <section className="border-y border-surface-border bg-surface">
          <div className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-6">
            <h2 className="text-2xl font-bold tracking-tight">What Credora does</h2>
            <p className="mt-2 max-w-prose text-ink-600">
              A transparent, explainable view of the credit profile you describe — and a plan for
              what to do next.
            </p>
            <ul className="mt-8 grid list-none gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((feature) => (
                <li
                  key={feature.title}
                  className="rounded-card border border-surface-border bg-surface-muted p-5"
                >
                  <h3 className="font-semibold text-ink-900">{feature.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-600">{feature.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Understanding and improving the profile */}
        <section className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-6">
          <div className="grid gap-10 md:grid-cols-2">
            <div>
              <h2 className="text-2xl font-bold tracking-tight">
                How understanding your profile works
              </h2>
              <ol className="mt-6 list-none space-y-5">
                {[
                  {
                    step: '1',
                    title: 'Describe your credit profile',
                    body: 'Enter your accounts, payments, and enquiries — or start from the clearly-labeled sample profile.',
                  },
                  {
                    step: '2',
                    title: 'Read the rule-backed analysis',
                    body: 'Profile Strength and every supporting number arrive with the rule that produced them, in plain language.',
                  },
                  {
                    step: '3',
                    title: 'Act and track',
                    body: 'Follow your action plan, then watch progress snapshots show how your profile changed over time.',
                  },
                ].map((item) => (
                  <li key={item.step} className="flex gap-4">
                    <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-brand-50 text-sm font-bold text-brand-700">
                      {item.step}
                    </span>
                    <div>
                      <h3 className="font-semibold text-ink-900">{item.title}</h3>
                      <p className="mt-1 text-sm leading-relaxed text-ink-600">{item.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            <div className="rounded-card border border-surface-border bg-surface p-6 shadow-card">
              <h2 className="text-2xl font-bold tracking-tight">Habits that help any profile</h2>
              <p className="mt-2 text-sm text-ink-600">
                General guidance Credora applies in its rules — always shown with your own numbers,
                never instead of them.
              </p>
              <ul className="mt-5 list-none space-y-3">
                {IMPROVEMENT_GUIDANCE.map((item) => (
                  <li key={item} className="flex gap-2.5 text-sm leading-relaxed text-ink-700">
                    <span aria-hidden="true" className="mt-0.5 text-brand-500">
                      →
                    </span>
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-surface-border bg-surface">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-lg font-bold tracking-tight text-ink-900">Credora</p>
            <p className="mt-1 text-sm text-ink-500">
              Understand your credit profile, identify issues, act with clear guidance.
            </p>
          </div>
          <nav aria-label="Footer" aria-hidden="false">
            <ul className="flex list-none flex-wrap gap-x-6 gap-y-2 text-sm">
              <li>
                <a href="/" className="text-ink-600 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
                  Home
                </a>
              </li>
              <li>
                <a href="/dashboard" className="text-ink-600 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
                  Dashboard
                </a>
              </li>
              <li>
                <a href="/settings" className="text-ink-600 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
                  Data & privacy
                </a>
              </li>
              <li>
                <a href="/terms" className="text-ink-600 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
                  Terms of use
                </a>
              </li>
              <li>
                <a href="/privacy" className="text-ink-600 hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
                  Privacy notice
                </a>
              </li>
            </ul>
          </nav>
        </div>
      </footer>
    </div>
  );
}
