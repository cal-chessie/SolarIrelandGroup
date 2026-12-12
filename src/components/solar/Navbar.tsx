'use client';

import { useState, useEffect, useCallback, type ComponentType, type MouseEvent } from 'react';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { isPlainClick, onPage, PRIMARY_NAV, savingsHref } from './navLinks';
import type { MobileMenuProps } from './NavbarMobileMenu';

// Desktop nav: Cal's seven (navLinks.ts PRIMARY_NAV).
const desktopNavLinks: { label: string; href: string; isBookSurvey: boolean }[] = PRIMARY_NAV.map((l) => ({ label: l.label, href: l.href, isBookSurvey: false }));

function HamburgerIcon({ isOpen }: { isOpen: boolean }) {
  return (
    <div className="relative w-6 h-6 flex items-center justify-center">
      <span
        className={`absolute h-[1.5px] bg-white rounded-full origin-center transition-all duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] ${
          isOpen ? 'rotate-45 w-5' : 'w-[18px] -translate-y-1.5'
        }`}
      />
      <span
        className={`absolute h-[1.5px] bg-white rounded-full w-4 transition-all duration-200 ease-[cubic-bezier(0.4,0,0.2,1)] ${
          isOpen ? 'opacity-0 scale-x-0' : 'opacity-100 scale-x-100'
        }`}
      />
      <span
        className={`absolute h-[1.5px] bg-white rounded-full origin-center transition-all duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] ${
          isOpen ? '-rotate-45 w-5' : 'w-3.5 translate-y-1.5'
        }`}
      />
    </div>
  );
}

// The phone menu is its own chunk (NavbarMobileMenu.tsx). One import per page
// load, shared by every caller.
let menuModule: Promise<{ default: ComponentType<MobileMenuProps> }> | null = null;
function loadMenuModule() {
  if (!menuModule) {
    menuModule = import('./NavbarMobileMenu').catch((err) => {
      menuModule = null; // a failed fetch retries on the next touch
      throw err;
    });
  }
  return menuModule;
}

export default function Navbar() {
  const [isOpen, setIsOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const pathname = usePathname();

  // Perf (13 Nov 2026): the phone menu loads when the browser is idle, or at
  // once when the hamburger is touched, focused or clicked. `armed` waits two
  // frames after it mounts, so a tap that lands before the chunk still gets
  // the slide-in instead of a snap.
  const [MobileMenu, setMobileMenu] = useState<ComponentType<MobileMenuProps> | null>(null);
  const [armed, setArmed] = useState(false);
  const loadMenu = useCallback(() => {
    loadMenuModule().then(
      (m) => setMobileMenu(() => m.default),
      () => {},
    );
  }, []);
  useEffect(() => {
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(loadMenu, { timeout: 3000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = setTimeout(loadMenu, 1500);
    return () => clearTimeout(t);
  }, [loadMenu]);
  useEffect(() => {
    if (!MobileMenu) return;
    let r2 = 0;
    const r1 = requestAnimationFrame(() => {
      r2 = requestAnimationFrame(() => setArmed(true));
    });
    return () => {
      cancelAnimationFrame(r1);
      cancelAnimationFrame(r2);
    };
  }, [MobileMenu]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // The links navigate as plain documents (full load, as the old
  // window.location.href did: GA's page_location is set once per load). On
  // the homepage a link whose target is a section there scrolls to it instead.
  const scrollOnHome = (e: MouseEvent<HTMLAnchorElement>, target: string) => {
    if (pathname !== '/' || !target.startsWith('/#') || !isPlainClick(e)) return;
    const el = document.getElementById(target.slice(2));
    if (!el) return;
    e.preventDefault();
    el.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <nav
        aria-label="Site navigation"
        className={`fixed top-0 left-0 right-0 z-30 transition-all duration-300 ${
          scrolled
            ? 'bg-black/95 border-b border-white/[0.06] shadow-lg shadow-black/20'
            : 'bg-transparent border-b border-transparent'
        }`}
      >
        <div className="max-w-6xl xl:max-w-[74rem] 2xl:max-w-[78rem] mx-auto px-4 sm:px-6 lg:px-8 h-[72px] xl:h-20 flex items-center justify-between gap-4 xl:gap-8">
          {/* Logo */}
          <a
            href="/"
            aria-label="Solar Ireland Group home"
            onClick={(e) => {
              if (pathname === '/' && isPlainClick(e)) {
                e.preventDefault();
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            }}
            className="flex items-center gap-2 shrink-0 active:scale-95 transition-transform"
          >
            <Image
              src="/logo-sm.webp"
              alt="Solar Ireland Group"
              className="h-10 w-auto sm:h-12 xl:h-14"
              width={44}
              height={50}
              // Eager at low priority, not `priority` (13 Nov 2026). Its head
              // preload sat ahead of the hero image's (the LCP); React also
              // auto-preloads any eager <img> unless fetchPriority is "low".
              // The <img> is at the top of the HTML, so it still loads at once.
              loading="eager"
              fetchPriority="low"
            />
            {/* The header logo text is "Solar Ireland Group" (Cal, 11 Nov 2026:
                "i actually like solar ireland group", then "just the header").
                The rest of the site's visible brand stays "Solar Ireland". It
                is six letters longer: at lg the text stays text-lg and the
                gaps stay tight so the CTA still fits at 1024. */}
            {/* 12 Dec (Cal: "CAN WE CALL IT JUST SOLAR IRELAND"): the wordmark reads Solar Ireland, Ireland in amber. Page titles and schema keep their existing names (rankings untouched). */}
            {/* Stage 1 (Cal: "the header logo looks like an empty ring"):
                the wordmark now shows on phones too, beside the ring. At lg
                it drops to text-base so the seven links and the CTA fit. */}
            <span className="font-bold text-white text-[17px] sm:text-lg lg:text-base xl:text-2xl tracking-wide leading-none whitespace-nowrap">
              Solar <span className="text-amber-400">Ireland</span>
            </span>
          </a>

          {/* Desktop nav - 7 links */}
          <div className="hidden lg:flex items-center gap-3.5 xl:gap-6">
            {desktopNavLinks.map((link) => {
              // Every desktop link is a page, so the active state is the path.
              // (Section anchors are the phone menu's, see NavbarMobileMenu.)
              const isActive = !link.href.includes('#') && (pathname === link.href || pathname.startsWith(link.href + '/'));
              return (
                // href is always the real page, so every page links it for
                // crawlers. On the homepage Calculator still scrolls to the
                // analyser there (onPage, DECISIONS.md R6).
                <a
                  key={link.label}
                  href={link.isBookSurvey ? savingsHref(pathname) : link.href}
                  onClick={(e) => scrollOnHome(e, link.isBookSurvey ? savingsHref(pathname) : onPage(pathname, link.href))}
                  aria-current={isActive ? 'page' : undefined}
                  className={`text-xs font-medium uppercase tracking-wider transition-colors relative py-1 whitespace-nowrap ${
                    link.isBookSurvey
                      ? 'text-amber-400 font-semibold'
                      : link.href === '/portal'
                      ? 'text-amber-400 font-semibold'
                      : isActive
                      ? 'text-white'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  {link.label}
                  {isActive && !link.isBookSurvey && link.href !== '/portal' && (
                    <span className="absolute -bottom-1 left-0 right-0 h-px bg-amber-400 transition-all duration-300" />
                  )}
                  {link.isBookSurvey && (
                    <span className="absolute -bottom-1 left-0 right-0 h-px bg-amber-400/60 transition-all duration-300" />
                  )}
                  {link.href === '/portal' && (
                    <span className="absolute -bottom-1 left-0 right-0 h-px bg-amber-400/60 transition-all duration-300" />
                  )}
                </a>
              );
            })}
          </div>

          {/* Desktop CTA buttons */}
          <div className="hidden lg:flex items-center gap-3">
            {/* The row needs ~1100px but the desktop nav starts at 1024, which
                clipped the survey CTA. The secondary CTA waits for xl. */}
            <a
              href={savingsHref(pathname)}
              onClick={(e) => scrollOnHome(e, savingsHref(pathname))}
              className="bg-amber-400 hover:bg-amber-300 text-black font-bold text-xs px-4 xl:px-5 py-2.5 min-h-[40px] inline-flex items-center rounded-full uppercase tracking-wider active:scale-95 transition-all whitespace-nowrap"
            >
              Check my savings
            </a>
          </div>

          {/* Hamburger */}
          <button
            onClick={() => {
              loadMenu();
              setIsOpen(!isOpen);
            }}
            onPointerEnter={loadMenu}
            onTouchStart={loadMenu}
            onFocus={loadMenu}
            className="lg:hidden w-10 h-10 rounded-full bg-white/[0.05] flex items-center justify-center text-white hover:bg-white/[0.08] transition-colors active:scale-90"
            aria-label={isOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={isOpen}
            aria-controls="mobile-menu"
          >
            <HamburgerIcon isOpen={isOpen} />
          </button>
        </div>
      </nav>

      {MobileMenu && (
        <MobileMenu isOpen={isOpen && armed} onClose={() => setIsOpen(false)} pathname={pathname} />
      )}
    </>
  );
}
