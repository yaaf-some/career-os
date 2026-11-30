import { Tabs as BaseTabs } from '@base-ui/react/tabs';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export const TabsRoot = BaseTabs.Root;

export function TabsList({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <BaseTabs.List
      className={cn(
        'flex gap-5 border-b border-hairline text-xs font-medium',
        className,
      )}
    >
      {children}
    </BaseTabs.List>
  );
}

export function TabsTab({
  value,
  className,
  children,
}: {
  value: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <BaseTabs.Tab
      value={value}
      className={cn(
        'min-h-control-sm border-b-2 border-transparent pb-2 text-muted transition-colors hover:text-primary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent data-[active]:border-accent data-[active]:text-primary',
        className,
      )}
    >
      {children}
    </BaseTabs.Tab>
  );
}

export const TabsPanel = BaseTabs.Panel;
