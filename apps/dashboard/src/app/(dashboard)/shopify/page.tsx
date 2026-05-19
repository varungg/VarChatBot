'use client';

import { useState } from 'react';
import {
  Store,
  CheckCircle,
  XCircle,
  RefreshCw,
  Unplug,
  Plug,
  Globe,
  Mail,
  DollarSign,
  MapPin,
  Loader2,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react';
import { useShopifyConnection } from '@/hooks/useShopifyConnection';
import { cn } from '@/lib/utils';

export default function ShopifyPage() {
  const {
    status,
    shopInfo,
    isLoading,
    isLoadingShop,
    testConnection,
    testResult,
    isTesting,
    disconnect,
    isDisconnecting,
  } = useShopifyConnection();

  const [showDisconnectConfirm, setShowDisconnectConfirm] = useState(false);

  const handleConnect = () => {
    // Get shop domain from sessionStorage or prompt
    const shop = typeof window !== 'undefined'
      ? sessionStorage.getItem('varchatbot_shop') ?? ''
      : '';
    if (shop) {
      window.location.href = `/api/auth?shop=${shop}`;
    }
  };

  const handleDisconnect = async () => {
    await disconnect();
    setShowDisconnectConfirm(false);
  };

  if (isLoading) {
    return (
      <div className="space-y-6 max-w-2xl">
        <div className="h-8 w-64 bg-secondary rounded animate-pulse" />
        <div className="bg-card border border-border rounded-xl p-6 space-y-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-12 bg-secondary rounded-lg animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  const connected = status?.connected ?? false;

  return (
    <div className="space-y-6 max-w-2xl">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-foreground">Shopify Connection</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Connect your Shopify store to enable live API access for your chatbot
        </p>
      </div>

      {/* Connection Status Card */}
      <div className="bg-card border border-border rounded-xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-semibold text-foreground">Connection Status</h2>
          <div
            className={cn(
              'flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium',
              connected
                ? 'bg-emerald-500/10 text-emerald-500'
                : 'bg-red-500/10 text-red-500'
            )}
          >
            {connected ? (
              <>
                <CheckCircle size={12} />
                Connected
              </>
            ) : (
              <>
                <XCircle size={12} />
                Disconnected
              </>
            )}
          </div>
        </div>

        {connected && status?.shopDomain && (
          <div className="flex items-center gap-3 p-3 bg-secondary rounded-lg mb-4">
            <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-green-500 to-emerald-600 flex items-center justify-center">
              <Store size={18} className="text-white" />
            </div>
            <div>
              <div className="text-sm font-medium text-foreground">{status.shopDomain}</div>
              <div className="text-xs text-muted-foreground">Shopify Store</div>
            </div>
          </div>
        )}

        {!connected && (
          <div className="p-4 bg-secondary rounded-lg mb-4">
            <div className="flex items-start gap-3">
              <AlertTriangle size={18} className="text-amber-500 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-foreground">No Shopify store connected</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Connect your Shopify store to let the chatbot fetch live product data, inventory, collections, and orders directly from your store&apos;s API.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex items-center gap-3">
          {connected ? (
            <>
              <button
                onClick={() => testConnection()}
                disabled={isTesting}
                className="flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-medium hover:bg-primary/90 disabled:opacity-50 transition-colors"
              >
                {isTesting ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <RefreshCw size={14} />
                )}
                Test Connection
              </button>
              <button
                onClick={() => setShowDisconnectConfirm(true)}
                disabled={isDisconnecting}
                className="flex items-center gap-2 bg-secondary text-foreground px-4 py-2 rounded-lg text-sm font-medium hover:bg-red-500/10 hover:text-red-500 disabled:opacity-50 transition-colors"
              >
                <Unplug size={14} />
                Disconnect
              </button>
            </>
          ) : (
            <button
              onClick={handleConnect}
              className="flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors"
            >
              <Plug size={14} />
              Connect Shopify Store
            </button>
          )}
        </div>

        {/* Test Result */}
        {testResult && (
          <div
            className={cn(
              'mt-4 p-3 rounded-lg text-sm',
              testResult.connected
                ? 'bg-emerald-500/10 text-emerald-500'
                : 'bg-red-500/10 text-red-500'
            )}
          >
            {testResult.connected ? (
              <span className="flex items-center gap-2">
                <ShieldCheck size={14} />
                Connection verified — Store: {testResult.shopName}
              </span>
            ) : (
              <span className="flex items-center gap-2">
                <XCircle size={14} />
                {testResult.error ?? 'Connection failed'}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Disconnect Confirmation Modal */}
      {showDisconnectConfirm && (
        <div className="bg-card border border-border rounded-xl p-6">
          <h3 className="text-sm font-semibold text-foreground mb-2">Confirm Disconnect</h3>
          <p className="text-sm text-muted-foreground mb-4">
            This will remove the Shopify access token. The chatbot will no longer be able to fetch live data from your store. You can reconnect anytime.
          </p>
          <div className="flex items-center gap-3">
            <button
              onClick={handleDisconnect}
              disabled={isDisconnecting}
              className="flex items-center gap-2 bg-red-500 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-red-600 disabled:opacity-50 transition-colors"
            >
              {isDisconnecting ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Unplug size={14} />
              )}
              Yes, Disconnect
            </button>
            <button
              onClick={() => setShowDisconnectConfirm(false)}
              className="px-4 py-2 rounded-lg text-sm font-medium bg-secondary text-foreground hover:bg-accent transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Store Details Card (only when connected) */}
      {connected && (
        <div className="bg-card border border-border rounded-xl p-6">
          <h2 className="text-sm font-semibold text-foreground border-b border-border pb-3 mb-4">
            Store Details
          </h2>

          {isLoadingShop ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-8 bg-secondary rounded-lg animate-pulse" />
              ))}
            </div>
          ) : shopInfo ? (
            <div className="space-y-3">
              <InfoRow icon={Store} label="Store Name" value={shopInfo.name} />
              <InfoRow icon={Globe} label="Domain" value={shopInfo.domain} />
              <InfoRow icon={Mail} label="Email" value={shopInfo.email} />
              <InfoRow icon={DollarSign} label="Currency" value={shopInfo.currency} />
              <InfoRow icon={MapPin} label="Country" value={shopInfo.country} />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Could not load store details.</p>
          )}
        </div>
      )}

      {/* How It Works Card */}
      <div className="bg-card border border-border rounded-xl p-6">
        <h2 className="text-sm font-semibold text-foreground border-b border-border pb-3 mb-4">
          How Live API Works
        </h2>
        <div className="space-y-3 text-sm text-muted-foreground">
          <div className="flex items-start gap-3">
            <div className="w-6 h-6 rounded-full bg-primary/10 text-primary flex items-center justify-center text-xs font-bold flex-shrink-0 mt-0.5">1</div>
            <p>When a customer asks a question, the AI analyzes whether it needs live store data.</p>
          </div>
          <div className="flex items-start gap-3">
            <div className="w-6 h-6 rounded-full bg-primary/10 text-primary flex items-center justify-center text-xs font-bold flex-shrink-0 mt-0.5">2</div>
            <p>If needed, it automatically calls the right Shopify API — products, inventory, collections, or orders.</p>
          </div>
          <div className="flex items-start gap-3">
            <div className="w-6 h-6 rounded-full bg-primary/10 text-primary flex items-center justify-center text-xs font-bold flex-shrink-0 mt-0.5">3</div>
            <p>The AI uses the live data to give accurate, up-to-date answers about your store.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function InfoRow({ icon: Icon, label, value }: { icon: any; label: string; value: string }) {
  return (
    <div className="flex items-center gap-3 p-2.5 bg-secondary rounded-lg">
      <Icon size={14} className="text-muted-foreground" />
      <span className="text-xs text-muted-foreground w-24">{label}</span>
      <span className="text-sm text-foreground font-medium">{value}</span>
    </div>
  );
}
