import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface TodayCardProps {
  title: string;
  icon?: ReactNode;
  /** Small control shown at the right of the title row (e.g. a round "+" button). */
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** Shared shell for every block on the Today page so they all look alike. */
export function TodayCard({ title, icon, action, className, children }: TodayCardProps) {
  return (
    <section className={cn('today-card', className)}>
      <header className="mb-3 flex items-center justify-between gap-2">
        <h2 className="today-card-title text-foreground">
          {icon && <span className="text-muted-foreground">{icon}</span>}
          {title}
        </h2>
        {action}
      </header>
      {children}
    </section>
  );
}
