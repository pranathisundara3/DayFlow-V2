'use client';

import { AppLayout } from '@/components/layout/AppLayout';
import { AskView } from '@/components/ask/AskView';

export default function AskPage() {
  return (
    <AppLayout>
      <div className="mx-auto max-w-3xl space-y-5">
        <header>
          <h1 className="text-2xl font-bold font-headline">Ask my notes</h1>
          <p className="text-muted-foreground">Search your notes, journal, study notes and goals, and get answers from the best matches.</p>
        </header>
        <AskView />
      </div>
    </AppLayout>
  );
}
