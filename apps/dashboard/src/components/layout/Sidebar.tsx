'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTheme } from 'next-themes';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api';
import {
  LayoutDashboard,
  Database,
  MessageSquare,
  Settings,
  BarChart3,
  Zap,
  Bot,
  Sun,
  Moon,
  CreditCard,
  LogOut,
  Store,
} from 'lucide-react';
import { cn } from '@/lib/utils';

const PLAN_LIMITS: Record<string, number> = {
  starter: 1_000,
  pro: 20_000,
  enterprise: Infinity,
};

const navItems = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/sources', label: 'Knowledge Base', icon: Database },
  { href: '/shopify', label: 'Shopify Connection', icon: Store },
  { href: '/chat', label: 'Test Chat', icon: Bot },
  { href: '/analytics', label: 'Analytics', icon: BarChart3 },
  { href: '/conversations', label: 'Conversations', icon: MessageSquare },
  { href: '/settings', label: 'Settings', icon: Settings },
  { href: '/billing', label: 'Billing', icon: CreditCard },
];

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => { setMounted(true); }, []);

  const { data: billing } = useQuery({
    queryKey: ['billing-plans'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/billing/plans');
      return data.data as {
        currentPlan: string;
        monthlyQueryCount: number;
      };
    },
    staleTime: 60_000,
    retry: false,
  });

  const plan = billing?.currentPlan ?? 'starter';
  const used = billing?.monthlyQueryCount ?? 0;
  const limit = PLAN_LIMITS[plan] ?? 1_000;
  const pct = limit === Infinity ? 0 : Math.min(100, Math.round((used / limit) * 100));

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    sessionStorage.removeItem('varchatbot_shop');
    router.push('/login');
  };

  return (
    <aside className="w-60 flex-shrink-0 border-r border-border bg-card flex flex-col">
      {/* Logo */}
      <div className="h-16 flex items-center px-6 border-b border-border">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-blue-500 to-violet-600 flex items-center justify-center">
            <Zap size={14} className="text-white" />
          </div>
          <span className="font-semibold text-sm text-foreground">VarChatBot</span>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-3 py-4 space-y-0.5">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                'flex items-center gap-3 px-3 py-2 rounded-md text-sm transition-colors',
                active
                  ? 'bg-primary/10 text-primary font-medium'
                  : 'text-muted-foreground hover:text-foreground hover:bg-accent'
              )}
            >
              <Icon size={16} />
              {item.label}
            </Link>
          );
        })}
      </nav>

      {/* Footer: Theme toggle + Plan badge + Logout */}
      <div className="p-4 border-t border-border space-y-3">
        {/* Theme toggle */}
        {mounted && (
          <button
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            className="flex items-center gap-3 w-full px-3 py-2 rounded-md text-sm text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
          >
            {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            <span>{theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
          </button>
        )}

        {/* Plan badge */}
        <div className="bg-secondary rounded-lg p-3">
          <div className="text-xs font-medium text-muted-foreground mb-1">Current Plan</div>
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-foreground capitalize">{plan}</span>
            {plan !== 'enterprise' && (
              <Link href="/billing" className="text-xs text-primary hover:underline">
                Upgrade
              </Link>
            )}
          </div>
          {limit !== Infinity && (
            <>
              <div className="mt-2 h-1.5 bg-border rounded-full overflow-hidden">
                <div
                  className={cn('h-full rounded-full', pct > 90 ? 'bg-red-500' : 'bg-primary')}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <div className="text-xs text-muted-foreground mt-1">
                {used.toLocaleString()} / {limit.toLocaleString()} queries
              </div>
            </>
          )}
        </div>

        {/* Logout */}
        <button
          onClick={handleLogout}
          className="flex items-center gap-3 w-full px-3 py-2 rounded-md text-sm text-muted-foreground hover:text-red-500 hover:bg-accent transition-colors"
        >
          <LogOut size={16} />
          <span>Log out</span>
        </button>
      </div>
    </aside>
  );
}
