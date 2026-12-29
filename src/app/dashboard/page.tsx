'use client';

import { useState } from 'react';
import { AppLayout } from '@/components/layout/AppLayout';
import { useAuth } from '@/hooks/use-auth';
import { usePreferences } from '@/hooks/use-preferences';
import { toDateKey } from '@/lib/quick-add-parse';
import { DayHeader } from '@/components/today/DayHeader';
import { WeekStrip } from '@/components/today/WeekStrip';
import { QuickAdd } from '@/components/today/QuickAdd';
import { MyDayCard } from '@/components/today/MyDayCard';
import { GoalsCard } from '@/components/today/GoalsCard';
import { SleepCard } from '@/components/today/SleepCard';
import { WaterCard } from '@/components/today/WaterCard';
import { MoodCard } from '@/components/today/MoodCard';
import { MoneyCard } from '@/components/today/MoneyCard';
import { ThemeTip } from '@/components/today/ThemeTip';

export default function DashboardPage() {
  const { user } = useAuth();
  const { preferences } = usePreferences();
  const [date, setDate] = useState(() => toDateKey(new Date()));
  // Bumped whenever the agenda changes so the header, week strip and My day card refetch together.
  const [refreshKey, setRefreshKey] = useState(0);
  const bump = () => setRefreshKey((k) => k + 1);

  const show = preferences.today;
  const name = user ? (user.isAnonymous ? 'Guest' : user.displayName ?? undefined) : undefined;

  // Masonry-style columns: one on phones, two on tablets, three on wide screens.
  const cards = [
    show.plan && <MyDayCard key="plan" date={date} refreshKey={refreshKey} onChanged={bump} />,
    show.goals && <GoalsCard key="goals" />,
    show.sleep && <SleepCard key="sleep" date={date} />,
    show.water && <WaterCard key="water" date={date} />,
    show.mood && <MoodCard key="mood" date={date} />,
    show.money && <MoneyCard key="money" date={date} />,
  ].filter(Boolean);

  return (
    <AppLayout>
      <div className="mx-auto max-w-6xl space-y-5">
        <DayHeader date={date} name={name} refreshKey={refreshKey} />
        <ThemeTip />
        <WeekStrip date={date} onChange={setDate} refreshKey={refreshKey} />
        <QuickAdd date={date} onAdded={bump} />

        {cards.length > 0 ? (
          <div className="gap-5 md:columns-2 xl:columns-3">
            {cards.map((card, i) => (
              <div key={i} className="mb-5 break-inside-avoid">
                {card}
              </div>
            ))}
          </div>
        ) : (
          <p className="py-10 text-center text-muted-foreground">Everything is hidden. Turn cards back on from the Me page.</p>
        )}
      </div>
    </AppLayout>
  );
}
