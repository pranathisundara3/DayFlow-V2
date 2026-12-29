
import type { Metadata, Viewport } from 'next';
import { PT_Sans, Space_Grotesk } from 'next/font/google';
import './globals.css';
import { Toaster } from '@/components/ui/toaster';
import { AuthProvider } from '@/hooks/use-auth';

// Self-hosted by next/font: no render-blocking request to fonts.googleapis.com and the fonts work offline.
const ptSans = PT_Sans({
  subsets: ['latin'],
  weight: ['400', '700'],
  style: ['normal', 'italic'],
  display: 'swap',
  variable: '--font-pt-sans',
});
const spaceGrotesk = Space_Grotesk({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-space-grotesk',
});

export const metadata: Metadata = {
  title: 'DayFlow',
  description: 'Manage your day, expenses, habits, and notes all in one place.',
  manifest: '/manifest.json',
  applicationName: 'DayFlow',
  icons: {
    icon: [
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  appleWebApp: { capable: true, title: 'DayFlow', statusBarStyle: 'default' },
  formatDetection: { telephone: false },
  // Next only emits the generic mobile-web-app-capable tag; iPhone Safari still looks for the Apple one.
  other: { 'apple-mobile-web-app-capable': 'yes' },
};

// viewport-fit=cover lets the app draw under the notch; the header and bottom bar pad themselves with env(safe-area-inset-*).
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f9fafb' },
    { media: '(prefers-color-scheme: dark)', color: '#030f0f' },
  ],
};

const ThemeInitializer = () => {
  const script = `
    (function() {
      try {
        const color = localStorage.getItem('dayflow-color-theme');
        // No saved choice yet: start on the white and pink Blossom theme. 'default-green' (Mint) is an explicit choice.
        const chosen = color && /^[a-z-]+$/.test(color) ? color : 'blossom';
        if (chosen !== 'default-green') document.documentElement.classList.add('theme-' + chosen);
      } catch (e) {}
      const theme = localStorage.getItem('theme');
      const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      if (theme === 'dark' || (!theme && prefersDark)) {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
      // A manual light/dark choice overrides the OS setting, so keep the browser bar colour in step with it.
      if (theme === 'dark' || theme === 'light') {
        document.querySelectorAll('meta[name="theme-color"]').forEach(function (m) { m.setAttribute('content', theme === 'dark' ? '#030f0f' : '#f9fafb'); });
      }
    })();
  `;
  return <script dangerouslySetInnerHTML={{ __html: script }} />;
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <ThemeInitializer />
      </head>
      <body className={`${ptSans.variable} ${spaceGrotesk.variable} font-body antialiased`} suppressHydrationWarning>
        <AuthProvider>
          {children}
          <Toaster />
        </AuthProvider>
      </body>
    </html>
  );
}
