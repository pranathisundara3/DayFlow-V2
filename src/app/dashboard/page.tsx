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
import { TopThreeCard } from '@/components/today/TopThreeCard';
import { SleepCard } from '@/components/today/SleepCard';
import { WaterCard } from '@/components/today/WaterCard';
import { HabitsCard } from '@/components/today/HabitsCard';
import { MoodCard } from '@/components/today/MoodCard';
import { FoodCard } from '@/components/today/FoodCard';
import { MoneyCard } from '@/components/today/MoneyCard';

export default function DashboardPage() {
  const { user } = useAuth();
  const { preferences } = usePreferences();
  const [date, setDate] = useState(() => toDateKey(new Date()));
  // Bumped whenever the agenda changes so the header, week strip and My day card refetch together.
  const [refreshKey, setRefreshKey] = useState(0);
  const bump = () => setRefreshKey((k) => k + 1);

  const show = preferences.today;
  const name = user ? (user.isAnonymous ? 'Guest' : user.displayName ?? undefined) : undefined;

  // Three columns on wide screens (like the planner reference), one on phones.
  const columns = [
    [
      show.plan && <MyDayCard key="plan" date={date} refreshKey={refreshKey} onChanged={bump} />,
      show.sleep && <SleepCard key="sleep" date={date} />,
      show.food && <FoodCard key="food" date={date} />,
    ],
    [
      show.tasks && <TopThreeCard key="tasks" />,
      show.habits && <HabitsCard key="habits" date={date} />,
      show.money && <MoneyCard key="money" date={date} />,
    ],
    [show.water && <WaterCard key="water" date={date} />, show.mood && <MoodCard key="mood" date={date} />],
  ];
  const anyVisible = columns.some((col) => col.some(Boolean));

  return (
    <AppLayout>
      <div className="mx-auto max-w-6xl space-y-5">
        <DayHeader date={date} name={name} refreshKey={refreshKey} />
        <WeekStrip date={date} onChange={setDate} refreshKey={refreshKey} />
        <QuickAdd date={date} onAdded={bump} />

        {anyVisible ? (
          <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-2 xl:grid-cols-3">
            {columns.map((col, i) => (
              <div key={i} className="flex min-w-0 flex-col gap-5">
                {col}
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
