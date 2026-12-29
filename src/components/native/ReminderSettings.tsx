'use client';

import { useEffect, useState } from 'react';
import { BellRing } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { isNative } from '@/lib/native/env';
import { ensureNotificationPermission, showNotificationNow } from '@/lib/native/notifications';
import { loadLeadMinutes, saveLeadMinutes } from '@/lib/native/reminders';

const LEADS = [0, 5, 10, 30, 60];

/** Reminder settings; only shown in the native app. */
export function ReminderSettings() {
  const [native, setNative] = useState(false);
  const [lead, setLead] = useState(10);
  const [note, setNote] = useState('');

  useEffect(() => {
    setNative(isNative());
    setLead(loadLeadMinutes());
  }, []);

  if (!native) return null;

  const onLead = (value: number) => {
    setLead(value);
    saveLeadMinutes(value);
    setNote('Saved. Reminders update next time your agenda changes or the app opens.');
  };

  const onTest = async () => {
    const ok = (await ensureNotificationPermission()) && (await showNotificationNow('DayFlow', 'Reminders are working.'));
    setNote(ok ? 'Test notification sent.' : 'Notifications are not allowed. Enable them in system settings.');
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Reminders</CardTitle>
        <CardDescription>Get notified before agenda items, even when the app is closed.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between gap-4 rounded-lg border p-4">
          <Label htmlFor="reminder-lead" className="text-base flex items-center gap-2">
            <BellRing className="h-5 w-5" />Remind me before
          </Label>
          <select
            id="reminder-lead"
            value={lead}
            onChange={(e) => onLead(Number(e.target.value))}
            className="h-10 rounded-md border border-input bg-background px-3 text-sm"
          >
            {LEADS.map((m) => (
              <option key={m} value={m}>{m === 0 ? 'At the time' : `${m} min`}</option>
            ))}
          </select>
        </div>
        <Button variant="outline" onClick={onTest}>Send a test notification</Button>
        {note && <p className="text-sm text-muted-foreground">{note}</p>}
      </CardContent>
    </Card>
  );
}
