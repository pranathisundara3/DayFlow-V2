'use client';

import { useEffect, useState } from 'react';
import { AppLayout } from '@/components/layout/AppLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/hooks/use-auth';
import { apiFetch } from '@/lib/api-client';
import {
  CURRENCIES,
  DEFAULT_PREFERENCES,
  TODAY_WIDGETS,
  usePreferences,
  type Preferences,
} from '@/hooks/use-preferences';
import { cn } from '@/lib/utils';

const TARGET_FIELDS: { key: keyof Preferences['targets']; label: string; unit: string; max: number }[] = [
  { key: 'sleepHours', label: 'Sleep', unit: 'hours', max: 24 },
  { key: 'steps', label: 'Steps', unit: 'steps', max: 100000 },
  { key: 'studyMinutes', label: 'Study per day', unit: 'minutes', max: 1440 },
  { key: 'studyWeeklyHours', label: 'Study per week', unit: 'hours', max: 168 },
  { key: 'activeMinutes', label: 'Active time', unit: 'minutes', max: 1440 },
];

export default function MePage() {
  const { user, refreshUser } = useAuth();
  const { toast } = useToast();
  const { preferences, isLoading, save } = usePreferences();
  const [draft, setDraft] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [username, setUsername] = useState('');
  const [savingTargets, setSavingTargets] = useState(false);
  const [savingName, setSavingName] = useState(false);

  // Only the targets are edited in a draft; syncing on `targets` keeps unsaved edits
  // intact when a Today toggle or the currency changes the rest of the preferences.
  useEffect(() => setDraft((d) => ({ ...d, targets: preferences.targets })), [preferences.targets]);
  useEffect(() => setUsername(user?.displayName ?? ''), [user?.displayName]);

  const fail = (what: string) => toast({ variant: 'destructive', title: 'Error', description: `Could not save ${what}.` });

  const saveName = async () => {
    const trimmed = username.trim();
    if (!trimmed || trimmed === user?.displayName) return;
    setSavingName(true);
    try {
      await apiFetch('/users/me', { method: 'PATCH', body: JSON.stringify({ username: trimmed }) });
      // Refresh so user.displayName matches the saved name (disables Save, updates the header).
      await refreshUser();
      toast({ title: 'Name saved' });
    } catch {
      fail('your name');
    } finally {
      setSavingName(false);
    }
  };

  const saveTargets = async () => {
    setSavingTargets(true);
    try {
      const { targets } = draft;
      await save((prev) => ({ ...prev, targets }));
      toast({ title: 'Targets saved' });
    } catch {
      fail('your targets');
    } finally {
      setSavingTargets(false);
    }
  };

  const toggleWidget = async (id: keyof Preferences['today'], on: boolean) => {
    try {
      await save((prev) => ({ ...prev, today: { ...prev.today, [id]: on } }));
    } catch {
      fail('that setting');
    }
  };

  const chooseCurrency = async (currency: string) => {
    try {
      await save((prev) => ({ ...prev, currency }));
    } catch {
      fail('your currency');
    }
  };

  const setTarget = (key: keyof Preferences['targets'], raw: string, max: number) => {
    const value = Math.min(max, Math.max(0, Number(raw) || 0));
    setDraft((d) => ({ ...d, targets: { ...d.targets, [key]: value } }));
  };

  const targetsChanged = JSON.stringify(draft.targets) !== JSON.stringify(preferences.targets);

  return (
    <AppLayout>
      <div className="space-y-6">
        <header>
          <h1 className="text-2xl font-bold font-headline">Me</h1>
          <p className="text-muted-foreground">Your name, daily targets and what shows on Today.</p>
        </header>

        <Card>
          <CardHeader>
            <CardTitle className="font-headline">You</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            {isLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : (
              <>
                <div className="space-y-2">
                  <Label htmlFor="me-name">Your name</Label>
                  <div className="flex gap-2">
                    <Input id="me-name" value={username} maxLength={100} onChange={(e) => setUsername(e.target.value)} placeholder="Name on the planner" />
                    <Button onClick={saveName} disabled={savingName || !username.trim() || username.trim() === user?.displayName}>
                      Save
                    </Button>
                  </div>
                </div>
                <div className="space-y-2">
                  <Label>Currency</Label>
                  <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Currency">
                    {CURRENCIES.map((c) => (
                      <Button
                        key={c}
                        type="button"
                        role="radio"
                        aria-checked={preferences.currency === c}
                        variant={preferences.currency === c ? 'default' : 'outline'}
                        className="min-w-12"
                        onClick={() => chooseCurrency(c)}
                      >
                        {c}
                      </Button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="font-headline">Daily targets</CardTitle>
            <CardDescription>Goals to aim for each day.</CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <Skeleton className="h-32 w-full" />
            ) : (
              <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  {TARGET_FIELDS.map((f) => (
                    <div key={f.key} className="space-y-2">
                      <Label htmlFor={`target-${f.key}`}>
                        {f.label} <span className="text-muted-foreground">({f.unit})</span>
                      </Label>
                      <Input
                        id={`target-${f.key}`}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={f.max}
                        value={draft.targets[f.key]}
                        onChange={(e) => setTarget(f.key, e.target.value, f.max)}
                      />
                    </div>
                  ))}
                </div>
                <p className="text-sm text-muted-foreground">Water is set from the Water card on your dashboard.</p>
                <Button onClick={saveTargets} disabled={savingTargets || !targetsChanged}>
                  Save targets
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="font-headline">What shows on Today</CardTitle>
            <CardDescription>Turning a card off only hides it. Nothing you logged is deleted.</CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : (
              <div className="flex flex-wrap gap-2">
                {TODAY_WIDGETS.map((w) => {
                  const on = preferences.today[w.id];
                  return (
                    <label
                      key={w.id}
                      className={cn(
                        'flex cursor-pointer items-center gap-3 rounded-full border px-4 py-2 text-sm font-medium transition-colors',
                        on ? 'border-primary bg-primary/10' : 'text-muted-foreground',
                      )}
                    >
                      <Switch checked={on} onCheckedChange={(v) => toggleWidget(w.id, v)} aria-label={w.label} />
                      {w.label}
                    </label>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AppLayout>
  );
}
