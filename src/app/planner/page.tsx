
'use client';

import { useState, useEffect } from 'react';
import { AppLayout } from '@/components/layout/AppLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { PlusCircle, Trash, Loader2, Info } from 'lucide-react';
import type { PlannerItem } from '@/types';
import { useAuth } from '@/hooks/use-auth';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/hooks/use-toast';


const daysOfWeek = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const getCurrentDayName = () => {
    const today = new Date();
    const dayIndex = today.getDay(); // Sunday: 0, Monday: 1, ...
    return daysOfWeek[dayIndex === 0 ? 6 : dayIndex - 1];
};

export default function PlannerPage() {
    const { user } = useAuth();
    const { toast } = useToast();
    const [weeklySchedule, setWeeklySchedule] = useState<Record<string, PlannerItem[]>>({});
    const [selectedDay, setSelectedDay] = useState(getCurrentDayName());
    const [isLoading, setIsLoading] = useState(true);
    const [newItemTitle, setNewItemTitle] = useState('');
    const [newItemStartTime, setNewItemStartTime] = useState('09:00');
    const [newItemEndTime, setNewItemEndTime] = useState('10:00');
    const [newItemTag, setNewItemTag] = useState('');
    const [newItemAddToAllWeek, setNewItemAddToAllWeek] = useState(false);

    useEffect(() => {
        if (!user) return;
        let cancelled = false;
        setIsLoading(true);
        (async () => {
            try {
                const data = await apiFetch<{ days: Record<string, PlannerItem[]> }>('/planner');
                if (!cancelled) setWeeklySchedule(data.days || {});
            } catch (error) {
                console.error('Failed to load schedule:', error);
                toast({ variant: 'destructive', title: 'Could not load planner', description: 'Check your connection and reload.' });
            } finally {
                if (!cancelled) setIsLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, [user]);

    const saveSchedule = async (newSchedule: Record<string, PlannerItem[]>) => {
        if (!user) return;
        const previous = weeklySchedule;
        setWeeklySchedule(newSchedule);
        try {
            await apiFetch('/planner', { method: 'PUT', body: JSON.stringify({ days: newSchedule }) });
        } catch (error) {
            console.error('Failed to save schedule:', error);
            setWeeklySchedule(previous);
            toast({ variant: 'destructive', title: 'Could not save schedule', description: error instanceof Error ? error.message : 'Please try again.' });
        }
    };
    
    const handleAddAdhocItem = () => {
        if (!newItemTitle.trim()) {
            toast({ variant: 'destructive', title: 'Add a title', description: 'Give the item a title first.' });
            return;
        }
        if (!newItemStartTime || !newItemEndTime || newItemStartTime >= newItemEndTime) {
            toast({ variant: 'destructive', title: 'Check the times', description: 'The end time must be after the start time.' });
            return;
        }
        const daysToUpdate = newItemAddToAllWeek ? daysOfWeek : [selectedDay];
        const newSchedule = { ...weeklySchedule };

        daysToUpdate.forEach(day => {
            const newItem: PlannerItem = { id: `${day.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, startTime: newItemStartTime, endTime: newItemEndTime, title: newItemTitle.trim(), tag: newItemTag.trim() || undefined, };
            newSchedule[day] = [...(newSchedule[day] || []), newItem].sort((a, b) => a.startTime.localeCompare(b.startTime));
        });
        saveSchedule(newSchedule);
        setNewItemTitle(''); setNewItemStartTime('09:00'); setNewItemEndTime('10:00'); setNewItemTag(''); setNewItemAddToAllWeek(false);
    };

    const handleDeleteAdhocItem = (day: string, itemId: string) => {
        const newSchedule = { ...weeklySchedule };
        newSchedule[day] = (newSchedule[day] || []).filter(item => item.id !== itemId);
        saveSchedule(newSchedule);
    };

    const daySchedule = weeklySchedule[selectedDay] || [];

    if (isLoading) {
        return (
            <AppLayout>
                <div className="flex justify-center items-center h-64" role="status"><Loader2 className="h-8 w-8 animate-spin" /><p className="ml-2">Loading schedule...</p></div>
            </AppLayout>
        )
    }

    const isToday = selectedDay === getCurrentDayName();

    return (
        <AppLayout>
            <TooltipProvider>
                <div className="mx-auto max-w-3xl space-y-5">
                    <header><h1 className="text-2xl font-bold font-headline">Daily Planner</h1></header>

                    <div role="tablist" aria-label="Day of the week" className="grid grid-cols-7 gap-1">
                        {daysOfWeek.map(day => (
                            <button
                                key={day}
                                type="button"
                                role="tab"
                                aria-selected={selectedDay === day}
                                onClick={() => setSelectedDay(day)}
                                className={`min-h-11 rounded-md border px-0 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${selectedDay === day ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-accent'}`}
                            >
                                {day.slice(0, 3)}
                            </button>
                        ))}
                    </div>

                    <Card>
                        <CardHeader className="pb-3"><CardTitle className="text-lg">{selectedDay}{isToday && <span className="ml-2 text-sm font-normal text-muted-foreground">(today)</span>}</CardTitle></CardHeader>
                        <CardContent>
                            {daySchedule.length > 0 ? (
                                <ul className="space-y-2">
                                    {daySchedule.map(item => (
                                        <li key={item.id} className="flex items-center gap-3 rounded-md bg-muted/50 p-3">
                                            <div className="min-w-0 flex-1">
                                                <p className="text-xs font-semibold text-muted-foreground">{item.startTime} - {item.endTime}</p>
                                                <p className="break-words text-sm font-medium">{item.title}</p>
                                                {item.tag && <span className="mt-1 inline-block rounded-full bg-primary/15 px-2 py-0.5 text-xs">{item.tag}</span>}
                                            </div>
                                            <Button variant="ghost" size="icon" aria-label={`Delete ${item.title}`} className="h-10 w-10 shrink-0 text-destructive hover:text-destructive" onClick={() => handleDeleteAdhocItem(selectedDay, item.id)}><Trash className="h-4 w-4" /></Button>
                                        </li>
                                    ))}
                                </ul>
                            ) : (
                                <p className="py-8 text-center text-sm text-muted-foreground">Nothing planned for {selectedDay}. Add something below.</p>
                            )}
                        </CardContent>
                    </Card>

                    <Card>
                        <CardHeader className="pb-3"><CardTitle className="text-lg">Add to {selectedDay}</CardTitle></CardHeader>
                        <CardContent>
                            <form className="space-y-3" onSubmit={e => { e.preventDefault(); handleAddAdhocItem(); }}>
                                <div className="space-y-1.5"><Label htmlFor="new-item-title">Title</Label><Input id="new-item-title" value={newItemTitle} maxLength={120} onChange={e => setNewItemTitle(e.target.value)} placeholder="e.g., Study session, Meeting" /></div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div className="space-y-1.5"><Label htmlFor="new-item-start-time">Start</Label><Input id="new-item-start-time" type="time" value={newItemStartTime} onChange={e => setNewItemStartTime(e.target.value)} /></div>
                                    <div className="space-y-1.5"><Label htmlFor="new-item-end-time">End</Label><Input id="new-item-end-time" type="time" value={newItemEndTime} onChange={e => setNewItemEndTime(e.target.value)} /></div>
                                </div>
                                <div className="space-y-1.5"><Label htmlFor="new-item-tag">Tag (optional)</Label><Input id="new-item-tag" value={newItemTag} maxLength={30} onChange={e => setNewItemTag(e.target.value)} placeholder="e.g., Work, Personal, College" /></div>
                                <div className="flex min-h-11 items-center gap-2">
                                    <Checkbox id="new-item-add-to-all-week" checked={newItemAddToAllWeek} onCheckedChange={(checked) => setNewItemAddToAllWeek(!!checked)} />
                                    <Label htmlFor="new-item-add-to-all-week" className="flex cursor-pointer items-center gap-1.5 text-sm font-normal">Repeat on every day of the week
                                        <Tooltip delayDuration={0}><TooltipTrigger asChild><Info className="h-4 w-4 text-muted-foreground" /></TooltipTrigger><TooltipContent><p>Adds the item to Monday to Sunday.</p></TooltipContent></Tooltip>
                                    </Label>
                                </div>
                                <Button type="submit" className="w-full sm:w-auto"><PlusCircle className="mr-2 h-4 w-4" /> Add item</Button>
                            </form>
                        </CardContent>
                    </Card>
                </div>
            </TooltipProvider>
        </AppLayout>
    );
}
