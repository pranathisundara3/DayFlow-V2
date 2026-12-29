'use client';

import { WifiOff } from 'lucide-react';

// Served by the service worker when a page that was never opened before is requested without a connection.
export default function OfflinePage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background p-6 text-center">
      <WifiOff className="h-10 w-10 text-muted-foreground" aria-hidden="true" />
      <h1 className="font-headline text-2xl font-bold">You are offline</h1>
      <p className="max-w-sm text-sm text-muted-foreground">
        This page has not been saved on your device yet. Pages you have already opened still work. Reconnect and try again.
      </p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        Try again
      </button>
    </main>
  );
}
