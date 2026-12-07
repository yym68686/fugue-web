import type { Metadata } from "next";
import localFont from "next/font/local";
import { cookies } from "next/headers";
import "@fontsource/space-grotesk/400.css";
import "@fontsource/space-grotesk/500.css";
import "@fontsource/space-grotesk/700.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/ibm-plex-mono/600.css";
import "./globals.css";
import "./visual-system.css";
import "@/components/storage/storage.css";
import "@/components/admin/admin-storage.css";
import "./skeletons.css";
import {
  THEME_COOKIE_NAME,
  buildThemeBootstrapScript,
  parseThemePreference,
} from "@/lib/theme";
import { getRequestI18n } from "@/lib/i18n/server";

// The Syne Bold subset embedded in yym68686/fugue's assets/button.svg.
const fugueWordmark = localFont({
  src: "./fonts/fugue-wordmark.ttf",
  weight: "700",
  variable: "--font-fugue-wordmark",
  adjustFontFallback: false,
});

export const metadata: Metadata = {
  title: "Fugue — Control plane",
  description: "Fugue PaaS control panel",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const preference = parseThemePreference(
    cookieStore.get(THEME_COOKIE_NAME)?.value,
  );
  const { locale } = await getRequestI18n();

  return (
    <html lang={locale} className={`h-full ${fugueWordmark.variable}`} suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: buildThemeBootstrapScript(preference),
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
