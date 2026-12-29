
'use client';

import React, { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import Link from 'next/link';
import {
  LayoutDashboard,
  Wallet,
  CheckCircle2,
  StickyNote,
  LogOut,
  Moon,
  Sun,
  KeyRound,
  Settings as SettingsIcon,
  UserCog,
  CalendarDays,
  UserRound,
  Bell,
  Loader2,
  Target,
  GraduationCap,
  HeartPulse,
  BookOpen,
  Menu,
  Mic,
  Sparkles,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { format, parseISO, isSameDay, isFuture } from 'date-fns';
import { ScrollArea } from '@/components/ui/scroll-area';
import type { Notification } from '@/types';
import { useAuth, type AppUser } from '@/hooks/use-auth';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { apiFetch } from '@/lib/api-client';
import { applyColorTheme } from '@/lib/themes';
import { FlowerField } from '@/components/layout/FlowerField';
import { NativeBoot } from '@/components/native/NativeBoot';
import { SyncBadge } from '@/lib/offline/sync-status';

type ApiNotification = {
  _id: string;
  title: string;
  date: string;
  message: string;
  read: boolean;
};

function toNotification(n: ApiNotification): Notification {
  return {
    id: n._id,
    title: n.title,
    date: n.date.slice(0, 10),
    message: n.message,
    read: n.read,
  };
}


const navItems = [
  { href: '/dashboard', icon: LayoutDashboard, label: 'Dashboard' },
  { href: '/expenses', icon: Wallet, label: 'Expenses' },
  { href: '/habits', icon: CheckCircle2, label: 'Habits' },
  { href: '/notes', icon: StickyNote, label: 'Notes' },
  { href: '/year', icon: CalendarDays, label: 'My year' },
  { href: '/goals', icon: Target, label: 'Goals' },
  { href: '/study', icon: GraduationCap, label: 'Study' },
  { href: '/health', icon: HeartPulse, label: 'Health' },
  { href: '/journal', icon: BookOpen, label: 'Journal' },
  { href: '/capture', icon: Mic, label: 'Capture' },
  { href: '/ask', icon: Sparkles, label: 'Ask notes' },
  { href: '/me', icon: UserRound, label: 'Me' },
];

function NavLinks({ onNavigate, exclude = [] }: { onNavigate?: () => void; exclude?: string[] }) {
  const pathname = usePathname().replace(/\/+$/, '') || '/';
  return (
    <ul className="flex flex-col gap-1">
      {navItems.filter((item) => !exclude.includes(item.href)).map((item) => {
        const active = pathname === item.href;
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex items-center gap-3 rounded-full px-4 py-3 text-sm font-medium transition-colors md:py-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                active ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              )}
            >
              <item.icon className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span>{item.label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

// Wide screens: a vertical sidebar like the planner reference.
function SideNav() {
  return (
    <aside className="fixed left-3 top-[4.25rem] bottom-3 z-20 hidden w-56 overflow-y-auto rounded-3xl border border-border/60 bg-sidebar/80 p-4 shadow-sm backdrop-blur-md md:block">
      <div className="mb-4 px-2">
        <p className="font-headline text-2xl font-bold leading-none">{new Date().getFullYear()}</p>
        <p className="text-xs text-muted-foreground">My planner</p>
      </div>
      <nav aria-label="Main">
        <NavLinks />
      </nav>
    </aside>
  );
}

// Phones: the four most-used links plus a "More" sheet holding the full vertical list.
const MOBILE_PRIMARY = ['/dashboard', '/study', '/notes', '/goals'];

function BottomNav() {
  const pathname = usePathname().replace(/\/+$/, '') || '/';
  const [open, setOpen] = useState(false);
  // Hide the bar while the on-screen keyboard is open: it would float above the keys and cover the form.
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  useEffect(() => {
    // On Android the page itself shrinks when the keyboard opens, so a size check is not enough:
    // treat a focused text field on a touch screen as "keyboard open".
    const touch = window.matchMedia?.('(pointer: coarse)').matches;
    if (!touch) return;
    const typing = (el: EventTarget | null) =>
      el instanceof HTMLElement &&
      (el.tagName === 'TEXTAREA' ||
        (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'range', 'file', 'color'].includes((el as HTMLInputElement).type)) ||
        el.isContentEditable);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onIn = (e: FocusEvent) => {
      clearTimeout(timer);
      if (typing(e.target)) setKeyboardOpen(true);
    };
    const onOut = () => {
      clearTimeout(timer);
      // Wait a beat so moving from one field to the next does not flash the bar.
      timer = setTimeout(() => setKeyboardOpen(typing(document.activeElement)), 150);
    };
    document.addEventListener('focusin', onIn);
    document.addEventListener('focusout', onOut);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('focusin', onIn);
      document.removeEventListener('focusout', onOut);
    };
  }, []);
  const primary = MOBILE_PRIMARY.map((href) => navItems.find((item) => item.href === href)).filter((item): item is (typeof navItems)[number] => Boolean(item));
  const moreActive = !MOBILE_PRIMARY.includes(pathname);
  const itemClass = (active: boolean) =>
    cn(
      'flex h-full min-w-0 flex-1 flex-col items-center justify-center gap-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
      active ? 'text-primary font-medium' : 'text-muted-foreground hover:text-primary'
    );
  return (
    <nav
      aria-label="Main"
      className={cn(
        'fixed bottom-0 left-0 right-0 z-40 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] backdrop-blur-sm md:hidden',
        keyboardOpen && 'hidden',
      )}
    >
      <div className="flex h-16 items-center">
        {primary.map((item) => (
          <Link
            href={item.href}
            key={item.href}
            aria-current={pathname === item.href ? 'page' : undefined}
            className={itemClass(pathname === item.href)}
          >
            <item.icon className="h-5 w-5" aria-hidden="true" />
            <span>{item.label}</span>
          </Link>
        ))}
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <button type="button" className={itemClass(moreActive)} aria-label="More pages" aria-haspopup="dialog">
              <Menu className="h-5 w-5" aria-hidden="true" />
              <span>More</span>
            </button>
          </SheetTrigger>
          <SheetContent side="left" className="w-72 overflow-y-auto pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-[calc(1.5rem+env(safe-area-inset-top))]">
            <SheetHeader>
              <SheetTitle className="font-headline text-primary">DayFlow</SheetTitle>
              <SheetDescription className="sr-only">More DayFlow pages</SheetDescription>
            </SheetHeader>
            <div className="mt-4">
              <NavLinks onNavigate={() => setOpen(false)} exclude={MOBILE_PRIMARY} />
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </nav>
  );
}

function ThemeToggle() {
  const [theme, setTheme] = useState('light');

  useEffect(() => {
    const isDark = document.documentElement.classList.contains('dark');
    setTheme(isDark ? 'dark' : 'light');
  }, []);

  const toggleTheme = () => {
    const newTheme = theme === 'light' ? 'dark' : 'light';
    setTheme(newTheme);
    localStorage.setItem('theme', newTheme);
    document.documentElement.classList.toggle('dark', newTheme === 'dark');
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', newTheme === 'dark' ? '#030f0f' : '#f9fafb'));
  };

  return (
      <DropdownMenuItem onSelect={(e) => e.preventDefault()}>
          <div className="flex items-center justify-between w-full">
              <div className="flex items-center">
                  {theme === 'light' ? <Sun className="mr-2 h-4 w-4" /> : <Moon className="mr-2 h-4 w-4" />}
                  <span>Dark Mode</span>
              </div>
              <Switch checked={theme === 'dark'} onCheckedChange={toggleTheme} aria-label="Toggle dark mode" />
          </div>
      </DropdownMenuItem>
  );
}

function UserNav({ user, username, photoURL, onLogout }: { user: AppUser, username: string | null, photoURL: string | null, onLogout: () => void }) {
  const router = useRouter();
  
  if (!user) return <Skeleton className="h-8 w-8 rounded-full" />;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="relative h-11 w-11 rounded-full p-0 md:h-8 md:w-8" aria-label="Account menu">
          <Avatar className="h-8 w-8">
            <AvatarImage src={photoURL || undefined} alt="" />
            <AvatarFallback>{username ? username.charAt(0).toUpperCase() : 'U'}</AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64" align="end" forceMount>
        <DropdownMenuLabel className="font-normal">
          <div className="flex flex-col space-y-2">
            <p className="truncate text-sm font-medium leading-snug" title={username || user.email || undefined}>{username || user.email}</p>
            <p className="text-xs leading-none text-muted-foreground">
              {user.isAnonymous ? "Guest account (data is temporary)" : "Welcome back!"}
            </p>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
           {!user.isAnonymous && (
             <DropdownMenuItem onSelect={() => router.push('/profile')}>
              <UserCog className="mr-2 h-4 w-4" />
              <span>Edit Profile</span>
            </DropdownMenuItem>
           )}
           <DropdownMenuItem onSelect={() => router.push('/planner')}>
            <CalendarDays className="mr-2 h-4 w-4" />
            <span>Daily Planner</span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => router.push('/password-manager')}>
            <KeyRound className="mr-2 h-4 w-4" />
            <span>Password Manager</span>
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem onSelect={() => router.push('/settings')}>
            <SettingsIcon className="mr-2 h-4 w-4" />
            <span>Settings</span>
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <ThemeToggle />
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onLogout}>
          <LogOut className="mr-2 h-4 w-4" />
          <span>Log out</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function NotificationBell() {
  const router = useRouter();
  const { user } = useAuth();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (!user) return;

    let cancelled = false;
    const fetchNotifications = async () => {
      try {
        const data = await apiFetch<ApiNotification[]>('/notifications');
        if (!cancelled) setNotifications(data.map(toNotification));
      } catch (error) {
        console.error('Failed to load notifications:', error);
      }
    };

    fetchNotifications();
    const interval = setInterval(fetchNotifications, 60000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [user]);

  const todaysUnreadNotifications = notifications.filter(n => {
    if (!n.read) {
        try {
            return isSameDay(parseISO(n.date), new Date());
        } catch (e) {
            console.error("Invalid date format for notification:", n);
            return false;
        }
    }
    return false;
  });

  const unreadCount = todaysUnreadNotifications.length;

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative h-11 w-11 md:h-8 md:w-8">
          <Bell className="h-4 w-4" />
          {unreadCount > 0 && (
            <span className="absolute top-0 right-0 flex h-2 w-2">
              <span className="animate-ping motion-reduce:animate-none absolute inline-flex h-full w-full rounded-full bg-primary opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-primary"></span>
            </span>
          )}
          <span className="sr-only">Open notifications</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="end">
        <ScrollArea className="max-h-80">
            <div className="p-2 space-y-2">
                {unreadCount > 0 ? (
                    <>
                        {todaysUnreadNotifications.slice(0, 5).map(n => (
                            <button type="button" key={n.id} className="block w-full rounded-md p-2 text-left text-sm hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => {
                                setIsOpen(false);
                                router.push('/notifications');
                            }}>
                                <span className="block font-semibold">{n.title}</span>
                                <span className="block truncate text-muted-foreground">{n.message}</span>
                            </button>
                        ))}
                    </>
                ) : (
                    <p className="text-sm text-center text-muted-foreground py-8">No new reminders today.</p>
                )}
            </div>
        </ScrollArea>
        <div className="p-1 border-t bg-muted/50">
            <Button variant="link" className="w-full h-8 text-xs" onClick={() => {
                setIsOpen(false);
                router.push('/notifications');
            }}>
                View all notifications
            </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function HeaderCalendar() {
  const { user } = useAuth();
  const [date, setDate] = useState<Date>();
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);

  const handleAddReminder = async () => {
    if (!date || !title.trim() || !message.trim() || !user) {
        return;
    }

    try {
        await apiFetch('/notifications', {
          method: 'POST',
          body: JSON.stringify({
            title,
            message,
            date: format(date, 'yyyy-MM-dd'),
          }),
        });

        setDate(undefined);
        setTitle('');
        setMessage('');
        setIsPopoverOpen(false);

    } catch (error) {
      console.error("Failed to add reminder:", error);
    }
  };

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  return (
    <Popover open={isPopoverOpen} onOpenChange={setIsPopoverOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="h-11 w-11 md:h-8 md:w-8" title="Add a reminder">
          <CalendarDays className="h-4 w-4" />
          <span className="sr-only">Add a reminder</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="end">
        <Calendar
          mode="single"
          selected={date}
          onSelect={setDate}
          disabled={(d) => d < today}
          initialFocus
        />
        {date && (isFuture(date) || isSameDay(date, today)) && (
            <div className="p-2 border-t space-y-2">
                <h4 className="font-semibold text-xs text-center">Add Reminder for {format(date, 'MMM d')}</h4>
                <div className="space-y-1">
                    <Label htmlFor="reminder-title" className="text-xs px-1">Title</Label>
                    <Input id="reminder-title" placeholder="e.g., Mom's Birthday" value={title} onChange={(e) => setTitle(e.target.value)} className="h-8 text-xs" />
                </div>
                 <div className="space-y-1">
                    <Label htmlFor="reminder-message" className="text-xs px-1">Message</Label>
                    <Textarea id="reminder-message" placeholder="e.g., Call her in the morning" value={message} onChange={(e) => setMessage(e.target.value)} className="text-xs min-h-[60px]"/>
                </div>
                <Button size="sm" className="w-full h-8 text-xs" onClick={handleAddReminder} disabled={!user}>
                    Set Reminder
                </Button>
            </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/**
 * This component reads the user's theme preference from the backend and
 * applies the corresponding CSS class to the HTML element.
 */
function ThemeController() {
  const { user } = useAuth();

  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    apiFetch<{ theme?: string }>('/users/me').then((data) => {
      if (cancelled) return;
      applyColorTheme(data.theme);
    }).catch((err) => {
      console.error('Failed to load theme:', err);
    });

    return () => { cancelled = true; };
  }, [user]);

  return null; // This component does not render anything
}

export function AppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { user, loading, signOutUser } = useAuth();
  const [username, setUsername] = useState<string | null>(null);
  const [photoURL, setPhotoURL] = useState<string | null>(null);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace('/login');
      return;
    }

    // `user.displayName`/`photoURL` are already populated by useAuth() (from the backend's `/users/me`).
    setUsername(user.isAnonymous ? 'Guest User' : user.displayName);
    setPhotoURL(user.photoURL);
  }, [user, loading, router]);

  const handleLogout = async () => {
    await signOutUser();
    router.push('/login');
  };
  
  if (loading || !user) {
    // AuthProvider now shows a loading screen, but this is a safeguard.
    return (
      <div className="flex h-screen w-screen items-center justify-center p-4">
        <Loader2 className="h-8 w-8 animate-spin" />
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-screen">
      <ThemeController />
      <FlowerField />
      <NativeBoot />
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-full focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:shadow-lg"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-30 flex h-[calc(3.5rem+env(safe-area-inset-top))] shrink-0 items-center gap-2 border-b bg-background/95 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[env(safe-area-inset-top)] backdrop-blur-sm sm:gap-4 sm:pl-[max(1.5rem,env(safe-area-inset-left))] sm:pr-[max(1.5rem,env(safe-area-inset-right))]">
        {/* A paragraph, not an h1: every page supplies its own single h1. */}
        <p className="font-headline text-lg font-bold text-primary">DayFlow</p>
        <div className="flex-1" />
        <SyncBadge />
        <NotificationBell />
        <HeaderCalendar />
        <UserNav user={user} username={username} photoURL={photoURL} onLogout={handleLogout} />
      </header>
      <main id="main-content" tabIndex={-1} className="flex-1 p-4 pb-[calc(6rem+env(safe-area-inset-bottom))] focus:outline-none md:p-6 md:pb-6 md:pl-[16.5rem]">
        {children}
      </main>
      <SideNav />
      <BottomNav />
    </div>
  );
}
