/**
 * /sale-proceeds — "how much will I have left after I sell my house in Ontario": the
 * calculator, then the rules it rests on with their official sources. Static text. The next
 * step is the free price opinion, because the sale price is the input a seller knows least.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { Calculator } from "lucide-react";
import SaleProceedsCalculator from "@/components/data/SaleProceedsCalculator";
import { HeaderCard, PriceOpinionCard } from "@/components/dataPage/parts";
import HubFaq, { type Faq } from "@/components/seo/HubFaq";
import { metaDescription } from "@/lib/seo/metaDescription";

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.pureproperty.ca").replace(/\/$/, "");
const TITLE = "Home Sale Proceeds Calculator for Ontario: What You Keep";
const DESCRIPTION =
  "Work out what you keep after you sell a home in Ontario: the mortgage payout, commission and its 13% HST, the mortgage penalty and legal fees.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: `${TITLE} | PureProperty`,
  description: metaDescription(DESCRIPTION),
  alternates: { canonical: `${SITE_URL}/sale-proceeds` },
  openGraph: { title: TITLE, description: metaDescription(DESCRIPTION), url: `${SITE_URL}/sale-proceeds`, siteName: "PureProperty", type: "website" },
};

const FAQS: Faq[] = [
  {
    q: "Is there HST on real estate commission in Ontario?",
    a: "Yes. A brokerage registered for GST/HST charges 13% HST on its commission. On a $32,000 commission the HST is $4,160. The sale of a used home that you live in is usually exempt from HST.",
  },
  {
    q: "What is the standard commission in Ontario?",
    a: "There is none. The Real Estate Council of Ontario says the amount is not fixed or approved by RECO, any government authority or any real estate board. You and the brokerage agree it in writing, as a percentage, a dollar amount or both.",
  },
  {
    q: "How big is the penalty if I sell before my mortgage term ends?",
    a: "The federal consumer agency (FCAC) says it is usually the higher of three months' interest or the interest rate differential. In its example, a $200,000 balance at 6% with 36 months left costs $12,000. An open mortgage has no penalty. If you buy another home, ask your lender whether you can move the mortgage to it.",
  },
  {
    q: "Do I pay tax when I sell my home?",
    a: "A home that was your principal residence for every year you owned it is usually free of capital gains tax, but you must report the sale on your tax return. A home owned for less than 365 days is normally taxed as a flip, with exceptions for some life events. Ask an accountant about your case.",
  },
];

const SOURCES = [
  { href: "https://www.canada.ca/en/financial-consumer-agency/services/mortgages/reduce-prepayment-penalties.html", label: "FCAC: mortgage penalties" },
  { href: "https://www.canada.ca/en/financial-consumer-agency/services/mortgages/mortgage-discharge.html", label: "FCAC: mortgage discharge" },
  { href: "https://www.reco.on.ca/consumers/things-you-need-to-know/signing-a-contract-with-a-real-estate-brokerage/", label: "RECO: commission" },
  { href: "https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/charge-collect-special-cases.html", label: "CRA: HST on commission" },
  { href: "https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/t4037/capital-gains.html", label: "CRA: capital gains guide" },
];

export default function SaleProceedsPage() {
  return (
    <main className="min-h-app bg-background text-foreground">
      <div className="mx-auto max-w-4xl px-4 py-8">
        <nav className="mb-5 text-sm text-muted-foreground">
          <Link href="/" className="hover:text-foreground">Home</Link>
          <span className="mx-2">/</span>
          <span className="text-foreground">Sale proceeds</span>
        </nav>
        <HeaderCard
          Icon={Calculator}
          eyebrow="For sellers"
          title="How much will you keep when you sell your home in Ontario?"
          lede={<p>Start with the sale price. Take off the mortgage, the commission with its 13% HST, any mortgage penalty and the legal costs.</p>}
          hero={null}
        />
        <SaleProceedsCalculator />
        <div className="mt-6"><PriceOpinionCard citySlug={null} /></div>
        <HubFaq faqs={FAQS} heading="Costs when you sell in Ontario" />
        <p className="mt-6 text-xs leading-relaxed text-muted-foreground">
          Rules checked December 23, 2026. Sources:{" "}
          {SOURCES.map((s, i) => (
            <span key={s.href}>{i > 0 && ", "}<a href={s.href} className="underline hover:text-foreground">{s.label}</a></span>
          ))}
          . General information, not tax or legal advice.
        </p>
      </div>
    </main>
  );
}
