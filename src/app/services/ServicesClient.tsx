'use client';

import { useState, useRef, useEffect, type ReactNode } from 'react';
import { motion } from '@/lib/motion';
import Link from 'next/link';
import {
  Sparkles,
  Sun,
  Battery,
  Car,
  FileText,
  BarChart3,
  Home,
  ChevronRight,
  Check,
  Star,
  Phone,
  ArrowRight,
  Zap,
  Shield,
  Euro,
  Clock,
  ChevronDown,
  ExternalLink,
} from 'lucide-react';
import Navbar from '@/components/solar/Navbar';
import { installCostEur, homeGrant, fmtEur } from '@/lib/estimate';

// Stage 1: the battery price comes from the one pricing model, a 5 to 13 kWh
// battery fitted with panels (0% VAT), the same figures the battery guide
// quotes. It was a typed "€4,000 – €8,000" that matched nothing.
const BATTERY_FROM = installCostEur(0, 5) - installCostEur(0);
const BATTERY_TO = installCostEur(0, 13) - installCostEur(0);
import Footer from '@/components/solar/Footer';
import WhatsAppChat from '@/components/solar/WhatsAppChat';
import PageIntake from '@/components/solar/PageIntake';
import AfterInstall from '@/components/solar/AfterInstall';
import ScrollProgress from '@/components/solar/ScrollProgress';
import { ndmgDoubledLine, ndmgDoubledLive, SOLAR_DATA } from '@/lib/solar-data';
import IntakeLink from '@/components/intake/IntakeLink';
import { buildWhatsAppUrl } from '@/lib/whatsapp';

const fadeUp = {
  hidden: { opacity: 0, y: 24 },
  visible: { opacity: 1, y: 0 },
};

const stagger = {
  visible: { transition: { staggerChildren: 0.1 } },
};

const mainServices = [
  {
    id: 'solar-pv',
    icon: Sun,
    title: 'Solar PV Installation',
    tagline: 'Residential Solar Panels',
    price: '€8,200-€12,400',
    grant: 'Before SEAI grants of up to €2,400',
    color: 'amber',
    iconBg: 'bg-amber-400/10',
    iconColor: 'text-amber-400',
    borderAccent: 'border-amber-400/20',
    description:
      'Transform your roof into a clean energy power station. Our residential solar PV systems generate free electricity from daylight - reducing your bills and your carbon footprint.',
    features: [
      { label: 'System Size', value: '4-10 kWp' },
      { label: 'Panel Brands', value: 'LONGi, Jinko, Trina (Tier-1)' },
      { label: 'Inverters', value: 'Hybrid & String Inverters' },
      { label: 'Panel Warranty', value: '25-Year Manufacturer' },
      { label: 'Installer Warranty', value: '5-Year Workmanship' },
      { label: 'Avg. Annual Saving', value: SOLAR_DATA.savings.rangeLabel },
    ],
    highlights: [
      'SEAI registered, RECI certified installation',
      'Smart monitoring included',
      'Grid-tied with export capability',
      'Roof assessment included free',
    ],
  },
  {
    id: 'battery',
    icon: Battery,
    title: 'Battery Storage',
    tagline: 'Store Your Solar Energy',
    price: `${fmtEur(BATTERY_FROM)}-${fmtEur(BATTERY_TO)}`,
    grant: `Fitted with panels, before the ${SOLAR_DATA.batteryGrant.label} SEAI battery grant (${SOLAR_DATA.batteryGrant.minLabel})`,
    color: 'emerald',
    iconBg: 'bg-amber-400/10',
    iconColor: 'text-amber-400',
    borderAccent: 'border-amber-400/20',
    description:
      'Store excess solar energy generated during the day and use it in the evening. Battery storage dramatically increases your self-consumption and protects against power cuts.',
    features: [
      { label: 'Capacity', value: '5 – 13 kWh' },
      { label: 'Battery Type', value: 'Lithium-Ion (LFP)' },
      { label: 'Coupling', value: 'AC, DC & Hybrid' },
      { label: 'Self-Consumption', value: 'Up to 80%+' },
      { label: 'Cycle Life', value: '6,000+ Cycles' },
      { label: 'Backup Option', value: 'Blackout Protection' },
    ],
    highlights: [
      'Increase self-use from roughly 40% to roughly 70-85%',
      'Charge from grid during off-peak hours',
      'Seamless backup power option',
      'Compatible with all major inverters',
    ],
  },
  {
    id: 'ev-charger',
    icon: Car,
    title: 'EV Charger Installation',
    tagline: 'Smart Home Charging',
    price: '€1,200 – €2,500',
    grant: '€300 SEAI EV Grant Available',
    color: 'sky',
    iconBg: 'bg-amber-400/10',
    iconColor: 'text-amber-400',
    borderAccent: 'border-amber-400/20',
    description:
      'Charge your electric vehicle at home using your own solar energy. Our smart chargers can divert excess solar directly to your car - meaning free driving powered by the sun.',
    features: [
      { label: 'Power', value: '7.4kW – 22kW' },
      { label: 'Brands', value: 'Zappi, Wallbox, myEnergi' },
      { label: 'SEAI Grant', value: '€300 Available' },
      { label: 'Solar Divert', value: 'Yes - charge from solar' },
      { label: 'Scheduling', value: 'Smart Time-of-Use' },
      { label: 'App Control', value: 'iOS & Android' },
    ],
    highlights: [
      'Charge from excess solar for free',
      'SEAI-registered installer',
      'Smart load balancing included',
      'Works with all EV brands',
    ],
  },
];

const additionalServices = [
  {
    icon: FileText,
    label: 'SEAI Grant Guidance',
    desc: 'You apply online at mgen.seai.ie before work starts, naming us. We guide you and send SEAI the completion paperwork. Approval is SEAI\'s decision.',
  },
  {
    icon: BarChart3,
    label: 'Post-works BER',
    desc: 'We book your BER assessment with a registered BER assessor after the install. SEAI pays once it is published.',
  },
  {
    icon: Home,
    label: 'Free Home Survey',
    desc: 'No-obligation roof and energy assessment with a detailed proposal tailored to your home.',
  },
];

/**
 * Every package price is WORKED OUT, never typed: the list price from the one
 * pricing model (installCostEur), the grant from the one grant schedule
 * (homeGrant: the €1,800 solar grant plus the €600 battery grant, each package
 * carrying a 5 kWh or larger battery, so €2,400), and the marketing package
 * €1,000 off that. The payback band is the after-grant price over the
 * package's own annual-savings range, each end to the nearest year. Cal's rule:
 * fix one price and you have broken the table, so no price on this page can
 * move without the rest moving with it.
 */
const MARKETING_PACKAGE_EUR = 1000;
function packagePricing(kwp: number, batteryKwh: number, savingsEur: [number, number]) {
  const list = installCostEur(kwp, batteryKwh);
  const grant = homeGrant(kwp, batteryKwh);
  const fastest = Math.round((list - grant) / savingsEur[1]);
  const slowest = Math.round((list - grant) / savingsEur[0]);
  return {
    savings: `${fmtEur(savingsEur[0])}–${fmtEur(savingsEur[1])}`,
    payback: fastest === slowest ? `About ${fastest} Years` : `${fastest}-${slowest} Years`,
    price: fmtEur(list),
    afterGrant: `${fmtEur(list - grant)} after the grant`,
    marketingPrice: `${fmtEur(list - grant - MARKETING_PACKAGE_EUR)} if we can use your install in our marketing`,
    grantLabel: `${fmtEur(grant)} (${SOLAR_DATA.grant.label} solar + ${SOLAR_DATA.batteryGrant.label} battery)`,
  };
}
const ESSENTIAL = packagePricing(4, 5, [1100, 1250]);
const POPULAR = packagePricing(6, 7.5, [1700, 1900]);
const PREMIUM = packagePricing(8, 10, [2200, 2400]);

const packages = [
  {
    name: 'Essential',
    price: ESSENTIAL.price,
    afterGrant: ESSENTIAL.afterGrant,
    marketingPrice: ESSENTIAL.marketingPrice,
    bestFor: 'A typical 3-bed semi that wants evening power without over-buying.',
    tag: 'Best Value',
    tier: 'entry',
    features: {
      'System Size': '4 kWp',
      'Number of Panels': '8–10 Panels',
      'Panel Brand': 'Tier-1 (Trina)',
      'Inverter': 'Hybrid Inverter',
      'Battery': '5 kWh Battery',
      'Monitoring': 'Basic App',
      'SEAI Grant': ESSENTIAL.grantLabel,
      'Annual Savings': ESSENTIAL.savings,
      'Energy Independence': 'Around 70%',
      'Payback Period': ESSENTIAL.payback,
      'Warranty': '25-Year Panel + 5-Year Workmanship',
    },
    highlighted: false,
  },
  {
    name: 'Popular',
    price: POPULAR.price,
    afterGrant: POPULAR.afterGrant,
    marketingPrice: POPULAR.marketingPrice,
    bestFor: 'Bigger houses, or anyone home during the day with an EV on the way.',
    tag: 'Best All-Rounder',
    tier: 'popular',
    features: {
      'System Size': '6 kWp',
      'Number of Panels': '12–16 Panels',
      'Panel Brand': 'Tier-1 (LONGi)',
      'Inverter': 'Hybrid Inverter',
      'Battery': '7.5 kWh Battery',
      'Monitoring': 'Smart App + Portal',
      'SEAI Grant': POPULAR.grantLabel,
      'Annual Savings': POPULAR.savings,
      'Energy Independence': 'Around 75%',
      'Payback Period': POPULAR.payback,
      'Warranty': '25-Year Panel + 5-Year Workmanship',
    },
    highlighted: true,
  },
  {
    name: 'Premium',
    price: PREMIUM.price,
    afterGrant: PREMIUM.afterGrant,
    marketingPrice: PREMIUM.marketingPrice,
    bestFor: 'Large homes, heat pumps, two EVs, and the most independence we can fit.',
    tag: 'Max Savings',
    tier: 'premium',
    features: {
      'System Size': '8 kWp',
      'Number of Panels': '16–20 Panels',
      'Panel Brand': 'Tier-1 (Jinko)',
      'Inverter': 'Hybrid Inverter',
      'Battery': '10 kWh Battery',
      'Monitoring': 'Full Smart Monitoring',
      // Cal, 18 Oct: the EV charger grant is a pointer, not part of the package (no
      // charger is in this price). SEAI home charger grant, up to EUR 300 (seai.ie, read 18 Oct 2026).
      'SEAI Grant': `${PREMIUM.grantLabel}, plus up to €300 if you add an EV charger`,
      'Annual Savings': PREMIUM.savings,
      'Energy Independence': 'Around 75%',
      'Payback Period': PREMIUM.payback,
      'Warranty': '25-Year Panel + 5-Year Workmanship',
    },
    highlighted: false,
  },
];

const featureLabels = Object.keys(packages[0].features);

function ServiceCard({
  service,
  index,
}: {
  service: (typeof mainServices)[0];
  index: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const [contentHeight, setContentHeight] = useState(0);
  const Icon = service.icon;

  useEffect(() => {
    if (contentRef.current) {
      setContentHeight(contentRef.current.scrollHeight);
    }
  }, [expanded]);

  return (
    <motion.div
      variants={fadeUp}
      transition={{ duration: 0.6, delay: index * 0.15 }}
      className="glass-card rounded-2xl overflow-hidden group"
    >
      <div className="p-6 sm:p-8">
        <div className="flex items-start justify-between mb-5">
          <div className={`w-14 h-14 rounded-2xl ${service.iconBg} flex items-center justify-center shrink-0`}>
            <Icon className={`w-7 h-7 ${service.iconColor}`} />
          </div>
          {expanded && (
            <span className="px-3 py-1 rounded-full bg-white/[0.06] text-xs text-gray-400 font-medium whitespace-nowrap">
              {service.tagline}
            </span>
          )}
        </div>

        <h3 className="text-xl sm:text-2xl font-bold text-white mb-2">
          {service.title}
        </h3>
        <p className="text-sm text-gray-400 leading-relaxed mb-5">
          {service.description}
        </p>

        <div className="flex flex-wrap items-end gap-3 mb-6">
          <div>
            <p className="text-xs text-gray-400 uppercase tracking-wider mb-1">From</p>
            <p className="text-2xl font-bold text-white">{service.price}</p>
          </div>
          <div className="pb-0.5">
            <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold ${
              service.color === 'amber' ? 'bg-amber-400/10 text-amber-400' :
              service.color === 'emerald' ? 'bg-amber-400/10 text-amber-400' :
              'bg-amber-400/10 text-amber-400'
            }`}>
              <Euro className="w-3 h-3" />
              {service.grant}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3 mb-6">
          {service.features.slice(0, 4).map((f) => (
            <div key={f.label} className="flex flex-col min-w-0">
              <span className="text-[10px] text-gray-400 uppercase tracking-wider truncate">{f.label}</span>
              <span className="text-sm text-gray-300 font-medium leading-snug break-words">{f.value}</span>
            </div>
          ))}
        </div>

        {!expanded && service.features.length > 4 && (
          <p className="text-xs text-gray-400 mb-4">+ {service.features.length - 4} more specifications below</p>
        )}

        <button
          onClick={() => setExpanded(!expanded)}
          className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-white/[0.03] border border-white/[0.06] text-sm text-gray-400 hover:text-white hover:bg-white/[0.06] hover:border-white/[0.1] active:scale-[0.99] transition-all"
        >
          <span>{expanded ? 'Show Less' : 'View Full Details'}</span>
          <ChevronDown className={`w-4 h-4 transition-transform duration-300 ${expanded ? 'rotate-180' : ''}`} />
        </button>
      </div>

      <div
        className="overflow-hidden transition-all duration-500 ease-[cubic-bezier(0.32,0.72,0,1)]"
        style={{
          maxHeight: expanded ? `${contentHeight}px` : '0px',
          opacity: expanded ? 1 : 0,
        }}
      >
        <div ref={contentRef} className="px-6 sm:px-8 pb-6 sm:pb-8">
          <div className="h-px bg-white/[0.06] mb-6" />

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-6">
            {service.features.map((f) => (
              <div key={f.label} className="p-3 rounded-xl bg-white/[0.02] border border-white/[0.04]">
                <span className="text-[10px] text-gray-400 uppercase tracking-wider block mb-1">{f.label}</span>
                <span className="text-sm text-gray-200 font-semibold leading-snug break-words">{f.value}</span>
              </div>
            ))}
          </div>

          <div className="space-y-2.5 mb-6">
            {service.highlights.map((h) => (
              <div key={h} className="flex items-start gap-2.5">
                <div className={`w-5 h-5 rounded-full mt-0.5 flex items-center justify-center shrink-0 ${
                  service.color === 'amber' ? 'bg-amber-400/10' :
                  service.color === 'emerald' ? 'bg-amber-400/10' :
                  'bg-amber-400/10'
                }`}>
                  <Check className={`w-3 h-3 ${
                    service.color === 'amber' ? 'text-amber-400' :
                    service.color === 'emerald' ? 'text-amber-400' :
                    'text-amber-400'
                  }`} />
                </div>
                <span className="text-sm text-gray-400 leading-relaxed">{h}</span>
              </div>
            ))}
          </div>

          {/* The service cards used to hand the visitor to WhatsApp, which took
              them off the site at the exact moment they were most interested.
              The analyser answers the question they actually have: what would
              this cost on MY bill. */}
          <a
            href="/solar-calculator"
            className={`inline-flex items-center gap-2 px-6 py-3 rounded-xl font-semibold text-sm transition-all hover:scale-[1.02] active:scale-[0.98] ${
              service.color === 'amber'
                ? 'bg-amber-400 hover:bg-amber-300 text-black shadow-lg shadow-amber-400/15'
                : service.color === 'emerald'
                ? 'bg-amber-400 hover:bg-amber-300 text-black shadow-lg shadow-amber-400/15'
                : 'bg-amber-400 hover:bg-amber-300 text-black shadow-lg shadow-amber-400/15'
            }`}
          >
            Get a Free Quote
            <ArrowRight className="w-4 h-4" />
          </a>
        </div>
      </div>
    </motion.div>
  );
}

export default function ServicesPage({ guides }: { guides?: ReactNode }) {
  return (
    <div className="min-h-screen bg-[#0a0a0a]">
      <ScrollProgress />
      <Navbar />

      <main className="pt-16">
        {/* 
            HERO SECTION
             */}
        <section className="relative overflow-hidden">
          <div className="absolute inset-0 pointer-events-none">
            <div className="absolute top-20 left-1/4 w-[400px] h-[400px] bg-amber-400/[0.04] rounded-full blur-[100px]" />
            <div className="absolute bottom-0 right-1/4 w-[300px] h-[300px] bg-amber-400/[0.03] rounded-full blur-[80px]" />
          </div>

          <div className="relative max-w-6xl xl:max-w-[74rem] 2xl:max-w-[78rem] mx-auto px-4 sm:px-6 lg:px-8 pt-16 sm:pt-24 pb-12 sm:pb-16">
            <motion.nav
              variants={fadeUp}
              initial="hidden"
              animate="visible"
              transition={{ duration: 0.5 }}
              className="flex items-center gap-2 text-sm text-gray-400 mb-8"
            >
              <Link href="/" className="hover:text-amber-400 transition-colors">
                Home
              </Link>
              <ChevronRight className="w-3.5 h-3.5" />
              <span className="text-gray-300">Services</span>
            </motion.nav>

            <motion.div
              variants={fadeUp}
              initial="hidden"
              animate="visible"
              transition={{ duration: 0.6, delay: 0.1 }}
              className="max-w-3xl"
            >
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-amber-400/10 border border-amber-400/20 mb-6">
                <Zap className="w-3.5 h-3.5 text-amber-400" />
                <span className="text-xs font-semibold text-amber-400 uppercase tracking-wider">
                  Full-Service Solar Installer
                </span>
              </div>

              <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold text-white leading-[1.1] mb-6">
                Solar Panel Services{' '}
                <span className="text-gradient">Ireland</span>
              </h1>

              <p className="text-lg sm:text-xl text-gray-400 leading-relaxed max-w-2xl mb-8">
                From residential solar PV and battery storage to EV charging - we deliver
                end-to-end clean energy solutions for homes across all 32 counties.
                Every installation backed by a 25 year panel performance warranty and our 5-year workmanship guarantee.
              </p>

              <div className="flex flex-wrap items-center gap-4">
                <a
                  href="/solar-calculator?src=services"
                  className="inline-flex items-center gap-2 px-7 py-3.5 rounded-full bg-amber-400 hover:bg-amber-300 text-black font-bold text-sm whitespace-nowrap transition-all hover:scale-[1.02] active:scale-[0.98] shadow-lg shadow-amber-400/15"
                >
                  Price It On My Bill
                  <ArrowRight className="w-4 h-4" />
                </a>
                <a
                  href={`tel:${SOLAR_DATA.provider.phone.replace(/\s/g, '')}`}
                  className="inline-flex items-center gap-2 px-6 py-3.5 rounded-full border border-white/[0.12] bg-white/[0.03] text-white text-sm font-medium hover:bg-white/[0.06] hover:border-white/[0.2] transition-all"
                >
                  <Phone className="w-4 h-4" />
                  {SOLAR_DATA.provider.phoneDisplay}
                </a>
              </div>

              <div className="flex flex-wrap items-center gap-6 mt-10 pt-8 border-t border-white/[0.06]">
                {[
                  { icon: Shield, label: 'SEAI Registered', color: 'text-amber-400' },
                  { icon: Star, label: '25-Year Warranty', color: 'text-amber-400' },
                  { icon: Clock, label: '1-Day Install', color: 'text-amber-400' },
                  { icon: Euro, label: 'Up to €2,400 Grant (ROI)', color: 'text-amber-400' },
                ].map((badge) => (
                  <div key={badge.label} className="flex items-center gap-2">
                    <badge.icon className={`w-4 h-4 ${badge.color}`} />
                    <span className="text-sm text-gray-400">{badge.label}</span>
                  </div>
                ))}
              </div>
            </motion.div>
          </div>
        </section>

        {/* 
            MAIN SERVICES GRID
             */}
        <section className="py-16 sm:py-24">
          <div className="max-w-6xl xl:max-w-[74rem] 2xl:max-w-[78rem] mx-auto px-4 sm:px-6 lg:px-8">
            <motion.div
              variants={stagger}
              initial="hidden"
              whileInView="visible"
              viewport={{ once: true, margin: '-80px' }}
              className="mb-12 text-center"
            >
              <motion.h2
                variants={fadeUp}
                transition={{ duration: 0.5 }}
                className="text-3xl sm:text-4xl font-bold text-white mb-4"
              >
                Our Core <span className="text-gradient">Services</span>
              </motion.h2>
              <motion.p
                variants={fadeUp}
                transition={{ duration: 0.5, delay: 0.1 }}
                className="text-gray-400 max-w-xl mx-auto"
              >
                Comprehensive solar energy solutions tailored to Irish homes.
                Every system designed for maximum performance and savings.
              </motion.p>
            </motion.div>

            <motion.div
              variants={stagger}
              initial="hidden"
              whileInView="visible"
              viewport={{ once: true, margin: '-60px' }}
              className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"
            >
              {mainServices.map((service, index) => (
                <ServiceCard key={service.id} service={service} index={index} />
              ))}
            </motion.div>
          </div>
        </section>

        {/* 
            ADDITIONAL SERVICES
             */}
        <section className="py-16 sm:py-24 border-t border-white/[0.04]">
          <div className="max-w-6xl xl:max-w-[74rem] 2xl:max-w-[78rem] mx-auto px-4 sm:px-6 lg:px-8">
            <motion.div
              variants={stagger}
              initial="hidden"
              whileInView="visible"
              viewport={{ once: true, margin: '-80px' }}
              className="mb-12"
            >
              <motion.h2
                variants={fadeUp}
                transition={{ duration: 0.5 }}
                className="text-3xl sm:text-4xl font-bold text-white mb-4 text-center"
              >
                Additional <span className="text-gradient">Services</span>
              </motion.h2>
              <motion.p
                variants={fadeUp}
                transition={{ duration: 0.5, delay: 0.1 }}
                className="text-gray-400 max-w-xl mx-auto text-center"
              >
                Everything you need for a complete solar journey - from initial survey to ongoing maintenance.
              </motion.p>
            </motion.div>

            <motion.div
              variants={stagger}
              initial="hidden"
              whileInView="visible"
              viewport={{ once: true, margin: '-40px' }}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4"
            >
              {additionalServices.map((service, index) => {
                const Icon = service.icon;
                return (
                  <motion.div
                    key={service.label}
                    variants={fadeUp}
                    transition={{ duration: 0.5, delay: index * 0.08 }}
                    className="glass-card rounded-xl p-5 group cursor-default"
                  >
                    <div className="w-10 h-10 rounded-xl bg-white/[0.05] flex items-center justify-center mb-3 group-hover:scale-110 transition-transform">
                      <Icon className="w-5 h-5 text-gray-400 group-hover:text-amber-400 transition-colors" />
                    </div>
                    <h3 className="text-sm font-semibold text-white mb-1.5">{service.label}</h3>
                    <p className="text-xs text-gray-400 leading-relaxed">{service.desc}</p>
                  </motion.div>
                );
              })}
            </motion.div>
          </div>
        </section>

        {/* 
            FOR BUSINESSES: the doubled NDMG, while its window is open
             */}
        {ndmgDoubledLive() ? (
          <section className="py-16 sm:py-24 border-t border-white/[0.04]" id="business" aria-labelledby="business-heading">
            <div className="max-w-6xl xl:max-w-[74rem] 2xl:max-w-[78rem] mx-auto px-4 sm:px-6 lg:px-8">
              <div className="glass-card rounded-2xl p-6 sm:p-8 lg:p-10 grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:items-center">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-amber-400 mb-3">Commercial solar</p>
                  <h2 id="business-heading" className="text-2xl sm:text-3xl font-bold text-white mb-3">
                    The business grant is doubled until {SOLAR_DATA.ndmgDoubled.toLabel}
                  </h2>
                  <p className="text-gray-400 leading-relaxed">{ndmgDoubledLine()}</p>
                  <p className="text-gray-400 leading-relaxed mt-3">
                    Every business roof gets an on-site survey before we quote, and the analyser reads a business bill as a business.
                  </p>
                  <p className="text-gray-400 leading-relaxed mt-3">
                    <Link href="/commercial-solar-grant" className="text-amber-400 underline underline-offset-2 hover:text-amber-300">
                      How the commercial solar grant works, with the full kWp table
                    </Link>
                  </p>
                </div>
                <div className="flex flex-col gap-3">
                  <IntakeLink
                    opts={{ door: 'services-business', segment: 'business', step: 'bill' }}
                    className="inline-flex items-center justify-center gap-2 min-h-[48px] px-6 py-3 rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 text-black font-bold text-sm"
                  >
                    See my business savings <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </IntakeLink>
                  <a
                    href={SOLAR_DATA.ndmgDoubled.source}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-2 min-h-[44px] text-sm text-gray-400 hover:text-white transition-colors"
                  >
                    The grant on seai.ie <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                </div>
              </div>
            </div>
          </section>
        ) : null}

        <AfterInstall variant="page" />

        {/* 
            COMPARISON TABLE
             */}
        <section id="pricing" className="py-16 sm:py-24 border-t border-white/[0.04] scroll-mt-20" aria-labelledby="pricing-heading">
          <div className="max-w-6xl xl:max-w-[74rem] 2xl:max-w-[78rem] mx-auto px-4 sm:px-6 lg:px-8">
            <motion.div
              variants={stagger}
              initial="hidden"
              whileInView="visible"
              viewport={{ once: true, margin: '-80px' }}
              className="mb-12 text-center"
            >
              <motion.h2
                id="pricing-heading"
                variants={fadeUp}
                transition={{ duration: 0.5 }}
                className="text-3xl sm:text-4xl font-bold text-white mb-4"
              >
                Compare <span className="text-gradient">Packages</span>
              </motion.h2>
              <motion.p
                variants={fadeUp}
                transition={{ duration: 0.5, delay: 0.1 }}
                className="text-gray-400 max-w-xl mx-auto"
              >
                Choose the right solar package for your home and budget.
                All packages include free survey, installation and grid connection.
                {/* Stage 1: worded as a marketing-use discount, not a review
                    incentive. Cal to confirm the offer terms, STAGE1-REPORT.md. */}
                <span className="block mt-3 text-[13px] text-gray-300">
                  <span className="text-amber-400 font-semibold">€1,000 off any package</span> if you let us use your
                  install in our marketing: we photograph the finished job and may show it as a case study on our site
                  and social media. It is a discount for the photos, not for a review, and you can say no.
                </span>
              </motion.p>
            </motion.div>

            <motion.div
              variants={stagger}
              initial="hidden"
              whileInView="visible"
              viewport={{ once: true, margin: '-40px' }}
              className="grid grid-cols-1 md:grid-cols-3 gap-6"
            >
              {packages.map((pkg, index) => (
                <motion.div
                  key={pkg.name}
                  variants={fadeUp}
                  transition={{ duration: 0.6, delay: index * 0.12 }}
                  className={`relative rounded-2xl overflow-hidden ${
                    pkg.highlighted
                      ? 'bg-gradient-to-b from-amber-400/[0.08] to-transparent border-2 border-amber-400/30'
                      : 'glass-card border border-white/[0.06]'
                  }`}
                >
                  {pkg.highlighted && (
                    <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-amber-400 to-transparent" />
                  )}
                  {pkg.highlighted && (
                    <div className="absolute top-4 right-4">
                      <span className="px-2.5 py-1 rounded-full bg-yellow-400 text-black text-[10px] font-bold uppercase tracking-wider">
                        Most Popular
                      </span>
                    </div>
                  )}

                  <div className="p-6 sm:p-8">
                    <div className="mb-6">
                      <p className={`text-xs uppercase tracking-wider font-semibold mb-2 ${
                        pkg.highlighted ? 'text-amber-400' : 'text-gray-400'
                      }`}>
                        {pkg.tag}
                      </p>
                      <h3 className="text-2xl font-bold text-white mb-1">{pkg.name}</h3>
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-4xl font-bold text-white">{pkg.price}</span>
                        <span className="text-sm text-gray-400">from</span>
                      </div>
                      <p className={`mt-1.5 text-[13px] font-semibold ${pkg.highlighted ? 'text-yellow-400' : 'text-amber-400'}`}>
                        {pkg.afterGrant}
                      </p>
                      <p className="mt-2 inline-flex items-start gap-1.5 text-[13px] text-white/90">
                        <Sparkles className="w-3.5 h-3.5 mt-0.5 shrink-0 text-yellow-400" />
                        <span>{pkg.marketingPrice}</span>
                      </p>
                      <p className="mt-3 text-[13px] text-gray-400 leading-relaxed">
                        {pkg.bestFor}
                      </p>
                    </div>

                    <div className="space-y-3 mb-8">
                      {featureLabels.map((label) => (
                        <div key={label} className="flex items-start justify-between gap-3 py-2 border-b border-white/[0.04] last:border-0">
                          <span className="text-xs text-gray-400 shrink-0">{label}</span>
                          <span className="text-sm text-gray-300 font-medium text-right">
                            {pkg.features[label as keyof typeof pkg.features]}
                          </span>
                        </div>
                      ))}
                    </div>

                    {/* Into the analyser, not out to WhatsApp. The package they
                        picked rides along so it reaches the brief and we know
                        which tier pulled the lead. */}
                    <a
                      href={`/solar-calculator?pkg=${encodeURIComponent(pkg.name.toLowerCase())}`}
                      className={`w-full flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl font-semibold text-sm transition-all hover:scale-[1.02] active:scale-[0.98] ${
                        pkg.highlighted
                          ? 'bg-amber-400 hover:bg-amber-300 text-black shadow-lg shadow-amber-400/15'
                          : 'bg-white/[0.05] hover:bg-white/[0.08] text-white border border-white/[0.08]'
                      }`}
                    >
                      Price this on my bill
                      <ArrowRight className="w-4 h-4" />
                    </a>
                  </div>
                </motion.div>
              ))}
            </motion.div>
          </div>
        </section>

        {/* 
            BOTTOM CTA
             */}
        <section className="py-16 sm:py-24 border-t border-white/[0.04]">
          <motion.div
            initial={{ opacity: 0, y: 30 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-60px' }}
            transition={{ duration: 0.7 }}
            className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8"
          >
            <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-amber-400/15 via-amber-500/[0.08] to-amber-400/[0.04] border border-amber-400/10 p-8 sm:p-14 text-center">
              <div className="absolute top-0 right-0 w-[250px] h-[250px] bg-amber-400/[0.06] rounded-full blur-[80px] pointer-events-none" />
              <div className="absolute bottom-0 left-0 w-[200px] h-[200px] bg-amber-400/[0.04] rounded-full blur-[60px] pointer-events-none" />

              <div className="relative z-10">
                <h2 className="text-3xl sm:text-4xl font-bold text-white mb-4">
                  Ready to Switch to Solar?
                </h2>
                <p className="text-gray-400 max-w-lg mx-auto mb-8 leading-relaxed">
                  Get a free, no-obligation home survey and personalised quote.
                  We cover all 32 counties and our installations typically take just one day.
                </p>
                <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
                  {/* Said "Book Free Survey", opened WhatsApp. It books a
                      survey now. */}
                  <a
                    href="/solar-calculator?src=services"
                    className="inline-flex items-center gap-2.5 px-8 py-4 rounded-full bg-amber-400 hover:bg-amber-300 text-black font-bold text-sm transition-all hover:scale-[1.02] active:scale-[0.98] shadow-lg shadow-amber-400/15"
                  >
                    <Zap className="w-4 h-4" />
                    Check my savings
                    <ArrowRight className="w-4 h-4" />
                  </a>
                  <a
                    href={`tel:${SOLAR_DATA.provider.phone.replace(/\s/g, '')}`}
                    className="inline-flex items-center gap-2.5 px-7 py-4 rounded-full border border-white/[0.15] text-white text-sm font-medium hover:bg-white/[0.05] transition-all"
                  >
                    <Phone className="w-4 h-4" />
                    Call +353 87 395 8424
                  </a>
                </div>
                <p className="text-xs text-gray-400 mt-6">
                  We quote what the survey finds. If the sums do not work on your roof, we will tell you.
                </p>
              </div>
            </div>
          </motion.div>
        </section>

        {/* Popular guides: the last section, above the footer. Rendered on
            the server in page.tsx so blog-data.ts stays off the client. */}
        {guides}
      </main>

      <Footer />
      <WhatsAppChat />
      <PageIntake sticky={{ label: 'Check my savings', href: '/solar-calculator' }} exit={false} />
    </div>
  );
}
