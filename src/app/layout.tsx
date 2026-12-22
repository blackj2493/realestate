import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import PostHogProvider from "@/components/analytics/PostHogProvider";
import TouchRecorder from "@/components/analytics/TouchRecorder";
import WatchlistInit from "@/components/watchlist/WatchlistInit";
import DiscoveryRoot from "@/components/discovery/DiscoveryRoot";
import { ogImageUrl } from "@/lib/og/ogImageUrl";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import PwaRoot from "@/components/pwa/PwaRoot";
import { THEME_COLOR } from "@/lib/pwa/manifest";
import { SUBREDDIT_URL } from "@/lib/brand";

const inter = Inter({ subsets: ["latin"], variable: "--font-sans", display: "swap" });
const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.pureproperty.ca").replace(/\/$/, "");

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  applicationName: "PureProperty",
  // Installed-app chrome on iOS (Android reads the manifest instead). `default` keeps
  // an opaque status bar above the page rather than drawing content under the clock —
  // not every header carries pt-safe yet (MOBILE_FULL_SITE_AUDIT), and a white bar on
  // the light default is the smaller error for dark-mode users.
  appleWebApp: { capable: true, title: "PureProperty", statusBarStyle: "default" },
  // Site-wide crawl grants. `max-image-preview: large` is the one that matters and the
  // one we were missing: Google Discover only surfaces a page it may render with a full
  // width image, so without this directive the /data trackers and findings are invisible
  // to that channel no matter how good the chart is. It is a grant, not an instruction to
  // index — a page that sets its own `robots` (the thin hubs, /embed, compare) replaces
  // this object wholesale and keeps its noindex.
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  // Default title/description for the homepage + any page that doesn't set its own
  // (the hubs all override with absolute titles, so no template is used here).
  title: "PureProperty | Ontario Real Estate Listings & Market Intelligence",
  description:
    "Browse every active Ontario MLS® listing on PureProperty — with cap-rate, school, walkability, and development intelligence the consumer portals don't show. Built for serious buyers and investors.",
  openGraph: {
    type: "website",
    siteName: "PureProperty",
    url: SITE_URL,
    title: "PureProperty | Ontario Real Estate Listings & Market Intelligence",
    description:
      "Every active Ontario MLS® listing, decoded — cap rate, schools, walkability, and development potential in one place.",
    images: [
      ogImageUrl({
        eyebrow: "Ontario Real Estate",
        title: "Every listing, decoded.",
        subtitle: "Cap-rate, school, walkability & development intelligence the portals don't show.",
      }),
    ],
  },
  // Card type only — the title/description are left unset ON PURPOSE. Next resolves
  // twitter.title/description from each page's own openGraph block, but only while the
  // root leaves them empty: a value here outranks every page below it. Pinning them meant
  // every /data tracker shared on X rendered the same "PureProperty" headline and the
  // generic site tagline, whichever tracker the link actually pointed at. The card IMAGE
  // was always correct (it falls back to openGraph.images), which is what hid this.
  twitter: { card: "summary_large_image" },
};

// Sitewide brand entity (Organization) + site (WebSite) structured data. Renders on every
// page; Google de-dupes. The WebSite SearchAction can power a sitelinks search box, and
// Organization establishes the brand entity (name/logo/url) for the Knowledge Graph.
const ORG_AND_SITE_JSONLD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${SITE_URL}/#organization`,
      name: "PureProperty",
      url: SITE_URL,
      logo: `${SITE_URL}/logo.svg`,
      // Same wording as the Wikidata and Crunchbase entries: engines trust a brand whose sources agree.
      description: "PureProperty is a Canadian real estate technology company that uses MLS® data and analytics to help Ontario buyers, sellers and investors make better decisions.",
      areaServed: { "@type": "AdministrativeArea", name: "Ontario, Canada" },
      // The brand's own profiles, so engines tie mentions of "PureProperty" on these
      // networks to this site (one entity, not several).
      sameAs: [
        "https://www.reddit.com/user/PurepropertyCA",
        SUBREDDIT_URL,
        "https://x.com/PureProperty_CA",
        "https://www.youtube.com/@Pureproperty_ca",
        "https://www.instagram.com/pureproperty_ca",
        "https://www.tiktok.com/@pureproperty.ca",
        "https://www.facebook.com/pureproperty.ca",
        "https://www.linkedin.com/company/pureproperty-ca/",
        "https://www.wikidata.org/wiki/Q142349780",
        "https://www.crunchbase.com/organization/pureproperty",
      ],
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: SITE_URL,
      name: "PureProperty",
      publisher: { "@id": `${SITE_URL}/#organization` },
      potentialAction: {
        "@type": "SearchAction",
        target: {
          "@type": "EntryPoint",
          urlTemplate: `${SITE_URL}/properties?search={search_term_string}`,
        },
        "query-input": "required name=search_term_string",
      },
    },
  ],
};

// Mobile viewport: device-width + viewport-fit=cover so safe-area-inset env()
// vars resolve on notched phones; theme-color so the browser chrome matches the app
// instead of flashing a mismatched band. Pinch-zoom left enabled on purpose (a11y).
//
// THEME_COLOR is the LIGHT ground (#e9edf4 = --background on :root), shared with the
// installable-app manifest (src/lib/pwa/manifest.ts), because light is the app
// default for everyone; dark is a stored opt-in. A prefers-color-scheme media list would
// be wrong more often than right here — it tracks the OS, and the app deliberately does
// not, so an OS-dark user on the light default would get a navy chrome band above a pale
// page. Dark-mode users see a slightly light band instead; that's the smaller error, and
// the browser chrome is the only place it shows.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: THEME_COLOR,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // Light is the SSR default so no-JS / slow loads land on the pale Daylight
    // ground (matches defaultTheme:"light" → no dark→light flash for new visitors);
    // next-themes reconciles client-side and adds `dark` before paint for anyone who
    // opted into dark. suppressHydrationWarning is required since next-themes edits
    // the class on <html>.
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`} suppressHydrationWarning>
      <body className={`${inter.className} min-h-app bg-background text-foreground`}>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(ORG_AND_SITE_JSONLD) }}
        />
        <ThemeProvider>
          <PostHogProvider>
            <TouchRecorder />
            <WatchlistInit />
            {children}
            <DiscoveryRoot />
            <PwaRoot />
            <Toaster />
          </PostHogProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
