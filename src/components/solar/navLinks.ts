// Shared by Navbar.tsx and NavbarMobileMenu.tsx (split, perf 13 Nov 2026).

/** "Check my savings" lands on the Bill Analyser: in place on the homepage, the calculator page anywhere else. */
export const savingsHref = (pathname: string) => (pathname === '/' ? '/#calculator' : '/solar-calculator');
/** On the homepage the calculator is the analyser on the page (DECISIONS.md R6); everywhere else, unchanged. */
export const onPage = (pathname: string, href: string) => (pathname === '/' && href === '/solar-calculator' ? '/#calculator' : href);


/**
 * Nav items are real <a href> links (15 Nov 2026) so crawlers can follow them;
 * they were <button onClick> and passed no link equity. A plain primary click
 * gets the old in-page behaviour (smooth scroll, menu close). Any modified
 * click (new tab, new window, download) is left to the browser.
 */
export const isPlainClick = (e: {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
}) => !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/**
 * The primary nav (Stage 1, 12 Dec 2026, Cal's order): Residential,
 * Commercial, Pricing, Grants and SEAI, Reviews, Counties, Contact. Labels
 * and targets only: every target is an existing page or an anchor on one, so
 * no URL is added, moved or retired. Calculator, Financing, Blog and About
 * stay linked from the footer and the phone menu's "More" row.
 *
 * Reviews has no page of its own (the site publishes no reviews until real,
 * permissioned ones exist), so it lands on the real-installs gallery. Cal to
 * confirm, see STAGE1-REPORT.md.
 */
export const PRIMARY_NAV = [
  { label: 'Residential', href: '/services', description: 'Solar panels, batteries and EV charging for your home' },
  { label: 'Commercial', href: '/commercial-solar-grant', description: 'Business solar and the doubled SEAI business grant' },
  { label: 'Pricing', href: '/services#pricing', description: 'Our packages, before and after the grant' },
  { label: 'Grants and SEAI', href: '/#grant-info', description: 'What SEAI pays a home or a business' },
  { label: 'Reviews', href: '/#our-work', description: 'Real roofs we have fitted' },
  { label: 'Counties', href: '/counties', description: 'Where we install' },
  { label: 'Contact', href: '/contact', description: 'Phone, WhatsApp or email, 24/7' },
] as const;

export const SECONDARY_NAV = [
  { label: 'Calculator', href: '/solar-calculator' },
  { label: 'Financing', href: '/financing' },
  { label: 'Blog', href: '/blog' },
  { label: 'About', href: '/about' },
] as const;
