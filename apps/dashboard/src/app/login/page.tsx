'use client';

import { useState, useEffect, FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Zap } from 'lucide-react';

export default function LoginPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const from = searchParams.get('from') ?? '/dashboard';
  const shopParam = searchParams.get('shop') ?? '';
  const shoptokenParam = searchParams.get('token') ?? '';

  const [shop, setShop] = useState(shopParam);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // ── Auto-exchange shoptoken from Shopify OAuth redirect ──
  useEffect(() => {
    if (!shoptokenParam || !shopParam) return;

    setLoading(true);
    fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shoptoken: shoptokenParam, shop: shopParam }),
    })
      .then(async (res) => {
        if (res.ok) {
          router.push(from);
          router.refresh();
        } else {
          const data = await res.json();
          setError(data.error ?? 'Auto-login failed. Please use password.');
          setLoading(false);
        }
      })
      .catch(() => {
        setError('Network error during auto-login. Please use password.');
        setLoading(false);
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, shop }),
      });

      if (res.ok) {
        router.push(from);
        router.refresh();
      } else {
        const data = await res.json();
        setError(data.error ?? 'Invalid credentials');
      }
    } catch {
      setError('Network error — please try again');
    } finally {
      setLoading(false);
    }
  }

  // If auto-exchanging shoptoken, show a loading state instead of the form
  if (shoptokenParam && shopParam && loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background px-4">
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-blue-500 to-violet-600 flex items-center justify-center shadow-lg">
            <Zap size={22} className="text-white" />
          </div>
          <p className="text-sm text-muted-foreground">Signing you in…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="w-full max-w-sm space-y-8">
        {/* Logo */}
        <div className="flex flex-col items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-blue-500 to-violet-600 flex items-center justify-center shadow-lg">
            <Zap size={22} className="text-white" />
          </div>
          <h1 className="text-2xl font-bold text-foreground">VarChatBot</h1>
          <p className="text-sm text-muted-foreground">Sign in to your dashboard</p>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="shop" className="block text-sm font-medium text-foreground mb-1.5">
              Shop domain
            </label>
            <input
              id="shop"
              type="text"
              required
              value={shop}
              onChange={(e) => setShop(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border bg-card text-foreground
                         placeholder:text-muted-foreground focus:outline-none focus:ring-2
                         focus:ring-primary/50 focus:border-primary text-sm"
              placeholder="yourstore.myshopify.com"
            />
          </div>

          <div>
            <label htmlFor="password" className="block text-sm font-medium text-foreground mb-1.5">
              Password
            </label>
            <input
              id="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border bg-card text-foreground
                         placeholder:text-muted-foreground focus:outline-none focus:ring-2
                         focus:ring-primary/50 focus:border-primary text-sm"
              placeholder="Enter your password"
            />
          </div>

          {error && (
            <p className="text-sm text-destructive bg-destructive/10 border border-destructive/20 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading || !password || !shop}
            className="w-full py-2.5 px-4 rounded-lg bg-primary text-primary-foreground font-medium text-sm
                       hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </div>
    </div>
  );
}
