'use client';

import { useEffect, useMemo, useState } from 'react';
import { BarChart3, BookOpen, Brain, Sparkles, Timer } from 'lucide-react';
import { AppLayout } from '@/components/layout/AppLayout';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { OverviewTab } from '@/components/study/OverviewTab';
import { SessionsTab } from '@/components/study/SessionsTab';
import { SubjectsTab } from '@/components/study/SubjectsTab';
import { RevisionTab } from '@/components/study/RevisionTab';
import { AiTab } from '@/components/study/AiTab';
import { useStudyData } from '@/hooks/use-study-data';
import { revisionGroups } from '@/lib/study';

const TABS = ['overview', 'sessions', 'subjects', 'revision', 'ai'] as const;
type TabId = (typeof TABS)[number];
const TAB_KEY = 'dayflow-study-tab';

export default function StudyPage() {
  // One shared store feeds every tab, so finishing a session or ticking a topic updates all of them at once.
  const data = useStudyData();
  const [tab, setTab] = useState<TabId>('overview');

  useEffect(() => {
    try {
      const saved = localStorage.getItem(TAB_KEY);
      // Never reopen on the AI tab: it depends on the server and always starts on a fresh Overview.
      if (saved && saved !== 'ai' && (TABS as readonly string[]).includes(saved)) setTab(saved as TabId);
    } catch {
      // Storage can be blocked; the default tab is fine.
    }
  }, []);

  // Keep the selected tab visible in the scrollable tab strip (it can be wider than a phone screen).
  useEffect(() => {
    document.querySelector<HTMLElement>('[role="tab"][data-state="active"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [tab]);

  const changeTab = (value: string) => {
    setTab(value as TabId);
    try {
      localStorage.setItem(TAB_KEY, value);
    } catch {
      // Not critical.
    }
  };

  const dueCount = useMemo(() => revisionGroups(data.topics).due.length, [data.topics]);

  return (
    <AppLayout>
      <div className="mx-auto max-w-6xl space-y-5">
        <header>
          <h1 className="text-2xl font-bold font-headline">Study</h1>
          <p className="text-muted-foreground">Track focus time, syllabus, revision and mastery in one place.</p>
        </header>

        <Tabs value={tab} onValueChange={changeTab} className="space-y-5">
          <div className="-mx-1 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <TabsList className="h-auto w-max min-w-0 justify-start gap-1 rounded-full bg-muted/70 p-1">
            <TabsTrigger value="overview" className="min-h-10 shrink-0 gap-2 rounded-full px-3.5">
              <BarChart3 className="h-4 w-4" /> Overview
            </TabsTrigger>
            <TabsTrigger value="sessions" className="min-h-10 shrink-0 gap-2 rounded-full px-3.5">
              <Timer className="h-4 w-4" /> Sessions
            </TabsTrigger>
            <TabsTrigger value="subjects" className="min-h-10 shrink-0 gap-2 rounded-full px-3.5">
              <BookOpen className="h-4 w-4" /> Subjects
            </TabsTrigger>
            <TabsTrigger value="revision" className="min-h-10 shrink-0 gap-2 rounded-full px-3.5">
              <Brain className="h-4 w-4" /> Revision
              {dueCount > 0 && (
                <span className="rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground" aria-label={`${dueCount} due`}>
                  {dueCount}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="ai" className="min-h-10 shrink-0 gap-2 rounded-full px-3.5">
              <Sparkles className="h-4 w-4" /> AI
            </TabsTrigger>
          </TabsList>
          </div>

          <TabsContent value="overview" className="mt-0">
            <OverviewTab data={data} onGoTo={(t) => changeTab(t)} />
          </TabsContent>
          <TabsContent value="sessions" className="mt-0">
            <SessionsTab data={data} />
          </TabsContent>
          <TabsContent value="subjects" className="mt-0">
            <SubjectsTab data={data} />
          </TabsContent>
          <TabsContent value="revision" className="mt-0">
            <RevisionTab data={data} />
          </TabsContent>
          <TabsContent value="ai" className="mt-0">
            <AiTab data={data} />
          </TabsContent>
        </Tabs>
      </div>
    </AppLayout>
  );
}
