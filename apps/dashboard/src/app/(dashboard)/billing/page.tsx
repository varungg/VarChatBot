'use client';

import { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { apiClient } from '@/lib/api';
import { CheckCircle, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Plan {
  id: string;
  name: string;
  price: string;
  trialDays: number;
  features: string;
  current: boolean;
}

interface BillingData {
  currentPlan: string;
  monthlyQueryCount: number;
  plans: Plan[];
}

export default function BillingPage() {
  const [subscribingPlan, setSubscribingPlan] = useState<string | null>(null);

  const { data, isLoading } = useQuery<BillingData>({
    queryKey: ['billing-plans'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/billing/plans');
      return data.data;
    },
  });

  const subscribeMutation = useMutation({
    mutationFn: async (plan: string) => {
      setSubscribingPlan(plan);
      const { data } = await apiClient.post('/api/billing/subscribe', { plan });
      return data.data as { confirmationUrl: string };
    },
    onSuccess: (result) => {
      // Redirect to Shopify charge approval page
      window.location.href = result.confirmationUrl;
    },
    onError: () => {
      setSubscribingPlan(null);
    },
  });

  if (isLoading) {
    return (
      <div className="space-y-6 max-w-4xl">
        <div className="h-8 w-48 bg-secondary rounded animate-pulse" />
        <div className="grid grid-cols-3 gap-6">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-64 bg-secondary rounded-xl animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  const plans = data?.plans ?? [];
  const currentPlan = data?.currentPlan ?? 'starter';

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Billing & Plans</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Manage your subscription and usage
        </p>
      </div>

      {/* Usage summary */}
      <div className="bg-card border border-border rounded-xl p-6">
        <h2 className="text-sm font-semibold text-foreground mb-2">Current Usage</h2>
        <p className="text-2xl font-bold text-foreground">
          {(data?.monthlyQueryCount ?? 0).toLocaleString()}
          <span className="text-sm font-normal text-muted-foreground ml-1">queries this month</span>
        </p>
      </div>

      {/* Plan cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {plans.map((plan) => {
          const isCurrent = plan.id === currentPlan;
          const isUpgrade = !isCurrent && plans.indexOf(plan) > plans.findIndex((p) => p.id === currentPlan);
          const isDowngrade = !isCurrent && !isUpgrade;

          return (
            <div
              key={plan.id}
              className={cn(
                'bg-card border rounded-xl p-6 flex flex-col',
                isCurrent ? 'border-primary ring-2 ring-primary/20' : 'border-border'
              )}
            >
              <div className="flex items-center justify-between mb-1">
                <h3 className="text-lg font-semibold text-foreground">{plan.name}</h3>
                {isCurrent && (
                  <span className="text-xs bg-primary/10 text-primary px-2 py-0.5 rounded-full font-medium">
                    Current
                  </span>
                )}
              </div>

              <div className="mb-4">
                <span className="text-3xl font-bold text-foreground">${plan.price}</span>
                <span className="text-sm text-muted-foreground">/mo</span>
              </div>

              <ul className="space-y-2 mb-6 flex-1">
                {plan.features.split(' · ').map((f) => (
                  <li key={f} className="flex items-start gap-2 text-sm text-muted-foreground">
                    <CheckCircle size={14} className="text-primary mt-0.5 flex-shrink-0" />
                    {f}
                  </li>
                ))}
                {plan.trialDays > 0 && (
                  <li className="flex items-start gap-2 text-sm text-muted-foreground">
                    <CheckCircle size={14} className="text-primary mt-0.5 flex-shrink-0" />
                    {plan.trialDays}-day free trial
                  </li>
                )}
              </ul>

              {isCurrent ? (
                <button
                  disabled
                  className="w-full py-2.5 rounded-lg text-sm font-medium bg-secondary text-muted-foreground cursor-not-allowed"
                >
                  Current Plan
                </button>
              ) : (
                <button
                  onClick={() => subscribeMutation.mutate(plan.id)}
                  disabled={subscribeMutation.isPending || isDowngrade}
                  className={cn(
                    'w-full py-2.5 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2',
                    isDowngrade
                      ? 'bg-secondary text-muted-foreground cursor-not-allowed'
                      : 'bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50'
                  )}
                >
                  {subscribingPlan === plan.id ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      Redirecting...
                    </>
                  ) : isDowngrade ? (
                    'Contact Support'
                  ) : (
                    'Upgrade'
                  )}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
