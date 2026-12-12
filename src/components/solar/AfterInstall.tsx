import { Activity, ShieldCheck, Plus } from 'lucide-react';
import { SOLAR_DATA } from '@/lib/solar-data';

/**
 * "After the install" (Stage 1, 12 Dec 2026). Cal: "the customer should also
 * feel us selling them the 20 year future." A short, honest section on Home
 * and on the Residential page (/services): the relationship after the panels
 * go up.
 *
 * The rules it keeps: no product or service is named or launched, nothing is
 * priced, no virtual power plant or earnings talk, and every line is true
 * today (monitoring is in every package, the warranties are real). The words
 * are for Cal to approve line by line, see STAGE1-REPORT.md "20-year thread".
 *
 * A server component: no client JS. One icon style, black on yellow.
 *
 * Cal's rule (12 Dec): take away as much as we add. On Home the points are
 * folded into "Why Solar Ireland" (HomeTrust, AfterInstallPoints) and the
 * two warranty facts move into "Looked after"; on /services this section
 * replaces the old System Monitoring and Maintenance & Cleaning tiles.
 */
export const AFTER_INSTALL_POINTS = [
  {
    icon: Activity,
    title: 'Watched',
    body: 'Every system comes with monitoring, so you see what your roof makes each day on your phone.',
  },
  {
    icon: ShieldCheck,
    title: 'Looked after',
    body: `A ${SOLAR_DATA.system.panelWarranty}-year panel warranty and our 5-year workmanship warranty. If something is not right, you ring the team that fitted it.`,
  },
  {
    icon: Plus,
    title: 'Grows with your home',
    body: 'Add a battery or an EV charger later and it works with the system you have. Thinking about electric heating? We plan around it on the call.',
  },
] as const;

/** The three points alone, for folding into an existing section. */
export function AfterInstallPoints({ className = '' }: { className?: string }) {
  return (
    // Phones: icon beside the words, no card, so the fold-in adds as little
    // height as it can (Cal: the homepage ends shorter). Cards from 640.
    <ul className={`grid gap-5 sm:gap-4 sm:grid-cols-3 ${className}`}>
      {AFTER_INSTALL_POINTS.map(({ icon: Icon, title, body }) => (
        <li key={title} className="flex gap-3.5 sm:block sm:rounded-2xl sm:border sm:border-white/[0.08] sm:bg-white/[0.02] sm:p-5">
          <span className="shrink-0 inline-flex w-9 h-9 sm:w-10 sm:h-10 items-center justify-center rounded-xl bg-amber-400 text-black" aria-hidden="true">
            <Icon size={18} strokeWidth={1.75} />
          </span>
          <div className="min-w-0">
            <h4 className="text-base font-semibold text-white sm:mt-3">{title}</h4>
            <p className="mt-1 sm:mt-1.5 text-[15px] leading-relaxed text-gray-300">{body}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function AfterInstall({ variant = 'home' }: { variant?: 'home' | 'page' }) {
  const home = variant === 'home';
  return (
    <section
      id="after-the-install"
      className={home ? 'h-sec' : 'py-16 sm:py-20 border-t border-white/[0.04]'}
      aria-labelledby="after-install-title"
    >
      <div className={home ? 'h-wrap' : 'max-w-6xl xl:max-w-[74rem] 2xl:max-w-[78rem] mx-auto px-4 sm:px-6 lg:px-8'}>
        <div className="max-w-2xl">
          <p className="inline-flex items-center gap-2.5 text-[15px] font-semibold text-amber-400">
            <span className="inline-block w-3 h-3 rounded-full border-2 border-amber-400" aria-hidden="true" />
            After the install
          </p>
          <h2 id="after-install-title" className="mt-3 text-3xl sm:text-4xl font-bold tracking-tight text-white">
            We stay with your home.
          </h2>
          <p className="mt-4 text-base sm:text-lg text-gray-300 leading-relaxed">
            Panels work for decades, so the job does not end when the scaffolding comes down. The team that fits your
            system is the team you ring in the years after.
          </p>
        </div>
        <ul className="mt-10 grid gap-6 sm:grid-cols-3">
          {AFTER_INSTALL_POINTS.map(({ icon: Icon, title, body }) => (
            <li key={title} className="rounded-2xl border border-white/[0.08] bg-white/[0.02] p-6">
              <span className="inline-flex w-11 h-11 items-center justify-center rounded-xl bg-amber-400 text-black" aria-hidden="true">
                <Icon size={22} strokeWidth={1.75} />
              </span>
              <h3 className="mt-4 text-lg font-semibold text-white">{title}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-gray-300">{body}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
