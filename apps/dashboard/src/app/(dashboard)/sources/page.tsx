'use client';

import { useState } from 'react';
import { Plus, RefreshCw, Trash2, FileText, Database, Globe, Table } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useSources } from '@/hooks/useSources';
import { UploadSourceDialog } from '@/components/sources/UploadSourceDialog';

const sourceIcons = {
  pdf: FileText,
  excel: Table,
  shopify_api: Globe,
  database: Database,
  url: Globe,
};

const statusColors = {
  active: 'text-emerald-400 bg-emerald-400/10 border-emerald-400/20',
  processing: 'text-amber-400 bg-amber-400/10 border-amber-400/20',
  pending: 'text-blue-400 bg-blue-400/10 border-blue-400/20',
  failed: 'text-red-400 bg-red-400/10 border-red-400/20',
};

export default function SourcesPage() {
  const [showUpload, setShowUpload] = useState(false);
  const { sources, isLoading, deleteSource, syncSource } = useSources();

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Knowledge Base</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Manage the data sources that power your AI chatbot
          </p>
        </div>
        <button
          onClick={() => setShowUpload(true)}
          className="flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors"
        >
          <Plus size={16} />
          Add Source
        </button>
      </div>

      {/* Sources table */}
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <table className="w-full">
          <thead>
            <tr className="border-b border-border">
              {['Source', 'Type', 'Chunks', 'Last Synced', 'Status', ''].map((h) => (
                <th key={h} className="text-left px-5 py-3 text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {isLoading
              ? Array.from({ length: 3 }).map((_, i) => (
                  <tr key={i}>
                    {Array.from({ length: 6 }).map((_, j) => (
                      <td key={j} className="px-5 py-4">
                        <div className="h-4 bg-secondary rounded animate-pulse" />
                      </td>
                    ))}
                  </tr>
                ))
              : sources.map((source) => {
                  const Icon = sourceIcons[source.sourceType] ?? Database;
                  return (
                    <tr key={source.id} className="hover:bg-accent/40 transition-colors">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <div className="w-7 h-7 rounded-md bg-secondary flex items-center justify-center">
                            <Icon size={14} className="text-muted-foreground" />
                          </div>
                          <span className="text-sm font-medium text-foreground">{source.name}</span>
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="text-xs font-mono text-muted-foreground bg-secondary px-2 py-0.5 rounded">
                          {source.sourceType}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-sm text-muted-foreground">
                        {source.chunkCount.toLocaleString()}
                      </td>
                      <td className="px-5 py-3.5 text-sm text-muted-foreground">
                        {source.lastSyncedAt
                          ? new Date(source.lastSyncedAt).toLocaleDateString()
                          : '—'}
                      </td>
                      <td className="px-5 py-3.5">
                        <span className={cn(
                          'text-xs px-2.5 py-0.5 rounded-full border font-medium',
                          statusColors[source.status]
                        )}>
                          {source.status}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => syncSource(source.id)}
                            className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
                            title="Sync now"
                          >
                            <RefreshCw size={13} />
                          </button>
                          <button
                            onClick={() => deleteSource(source.id)}
                            className="p-1.5 rounded-md text-muted-foreground hover:text-red-400 hover:bg-red-400/10 transition-colors"
                            title="Delete"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
          </tbody>
        </table>

        {!isLoading && sources.length === 0 && (
          <div className="text-center py-16">
            <Database size={32} className="text-muted-foreground mx-auto mb-3" />
            <p className="text-sm font-medium text-foreground">No knowledge sources yet</p>
            <p className="text-xs text-muted-foreground mt-1">
              Add a PDF, Excel file, or connect your Shopify data to get started
            </p>
          </div>
        )}
      </div>

      <UploadSourceDialog open={showUpload} onClose={() => setShowUpload(false)} />
    </div>
  );
}
