'use client';

import { useState, useRef } from 'react';
import { Upload, X, FileText, Table, Globe, Loader2 } from 'lucide-react';
import { useSources } from '@/hooks/useSources';

interface Props {
  open: boolean;
  onClose: () => void;
}

type SourceMode = 'file' | 'url';

function detectSourceType(file: File): 'pdf' | 'excel' {
  if (
    file.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    file.type === 'application/vnd.ms-excel' ||
    file.name.endsWith('.xlsx') ||
    file.name.endsWith('.xls')
  ) {
    return 'excel';
  }
  return 'pdf';
}

export function UploadSourceDialog({ open, onClose }: Props) {
  const [mode, setMode] = useState<SourceMode>('file');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState('');
  const [maxPages, setMaxPages] = useState(50);
  const [maxDepth, setMaxDepth] = useState(3);
  const [isUploading, setIsUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const { createSource } = useSources();

  const handleFile = (f: File) => {
    setFile(f);
    setError('');
    if (!name) setName(f.name.replace(/\.[^.]+$/, ''));
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f) handleFile(f);
  };

  const handleSubmit = async () => {
    if (!name.trim()) { setError('Please enter a source name.'); return; }

    const descConfig = description.trim() ? { description: description.trim() } : {};

    if (mode === 'file') {
      if (!file) { setError('Please select a file.'); return; }
      setIsUploading(true);
      setError('');
      try {
        await createSource({
          name,
          sourceType: detectSourceType(file),
          file,
          config: Object.keys(descConfig).length > 0 ? descConfig : undefined,
        });
        handleClose();
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Upload failed');
      } finally {
        setIsUploading(false);
      }
    } else {
      if (!url.trim()) { setError('Please enter a website URL.'); return; }
      try { new URL(url); } catch { setError('Please enter a valid URL (e.g. https://example.com).'); return; }
      setIsUploading(true);
      setError('');
      try {
        await createSource({
          name,
          sourceType: 'url',
          config: { url: url.trim(), maxPages, maxDepth, ...descConfig },
        });
        handleClose();
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to add source');
      } finally {
        setIsUploading(false);
      }
    }
  };

  const handleClose = () => {
    onClose();
    setName('');
    setDescription('');
    setFile(null);
    setUrl('');
    setError('');
  };

  const canSubmit = mode === 'file'
    ? !!(name.trim() && file)
    : !!(name.trim() && url.trim());

  if (!open) return null;

  const fileType = file ? detectSourceType(file) : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={handleClose} />
      <div className="relative bg-card border border-border rounded-xl p-6 w-full max-w-md shadow-2xl">

        <div className="flex items-center justify-between mb-5">
          <h2 className="text-base font-semibold text-foreground">Add Knowledge Source</h2>
          <button onClick={handleClose} className="text-muted-foreground hover:text-foreground">
            <X size={16} />
          </button>
        </div>

        {/* Mode tabs */}
        <div className="flex gap-1 bg-secondary rounded-lg p-1 mb-4">
          <button
            onClick={() => { setMode('file'); setError(''); }}
            className={`flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              mode === 'file'
                ? 'bg-card text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Upload size={14} />
            File Upload
          </button>
          <button
            onClick={() => { setMode('url'); setError(''); }}
            className={`flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              mode === 'url'
                ? 'bg-card text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Globe size={14} />
            Website URL
          </button>
        </div>

        {mode === 'file' ? (
          /* ── File upload mode ── */
          <div
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            className={`border-2 border-dashed rounded-lg p-8 text-center cursor-pointer transition-colors mb-4 ${
              dragOver ? 'border-primary bg-primary/10' : 'border-border hover:border-primary/50'
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              accept=".pdf,.xlsx,.xls"
              className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); }}
            />
            {file ? (
              <div className="flex items-center justify-center gap-3">
                {fileType === 'pdf'
                  ? <FileText size={22} className="text-primary shrink-0" />
                  : <Table size={22} className="text-primary shrink-0" />}
                <div className="text-left min-w-0">
                  <p className="text-sm font-medium text-foreground truncate">{file.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {fileType === 'pdf' ? 'PDF Document' : 'Excel Spreadsheet'} · {(file.size / 1024).toFixed(0)} KB
                  </p>
                </div>
                <button
                  onClick={(e) => { e.stopPropagation(); setFile(null); setName(''); }}
                  className="ml-auto text-muted-foreground hover:text-foreground shrink-0"
                >
                  <X size={14} />
                </button>
              </div>
            ) : (
              <>
                <Upload size={28} className="text-muted-foreground mx-auto mb-3" />
                <p className="text-sm text-foreground font-medium mb-1">Drop your file here, or click to browse</p>
                <p className="text-xs text-muted-foreground">PDF or Excel (.pdf · .xlsx · .xls) · Max 50MB</p>
                <p className="text-xs text-muted-foreground mt-1">File type is detected automatically</p>
              </>
            )}
          </div>
        ) : (
          /* ── URL scraper mode ── */
          <div className="mb-4 space-y-3">
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1.5">Website URL</label>
              <input
                value={url}
                onChange={(e) => { setUrl(e.target.value); setError(''); }}
                placeholder="https://example.com"
                className="w-full bg-secondary border border-border rounded-lg px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
              />
            </div>

            <div className="bg-secondary/50 border border-border rounded-lg p-3 space-y-2.5">
              <p className="text-xs font-medium text-muted-foreground">Crawl Settings</p>
              <div className="flex gap-3">
                <div className="flex-1">
                  <label className="block text-xs text-muted-foreground mb-1">Max Pages</label>
                  <input
                    type="number"
                    value={maxPages}
                    onChange={(e) => setMaxPages(Math.max(1, Math.min(200, parseInt(e.target.value) || 1)))}
                    min={1}
                    max={200}
                    className="w-full bg-secondary border border-border rounded-md px-2.5 py-1.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
                  />
                </div>
                <div className="flex-1">
                  <label className="block text-xs text-muted-foreground mb-1">Max Depth</label>
                  <input
                    type="number"
                    value={maxDepth}
                    onChange={(e) => setMaxDepth(Math.max(1, Math.min(10, parseInt(e.target.value) || 1)))}
                    min={1}
                    max={10}
                    className="w-full bg-secondary border border-border rounded-md px-2.5 py-1.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                Crawls the website following internal links. Extracts products, policies, FAQs, and all page content.
              </p>
            </div>
          </div>
        )}

        {/* Name */}
        <label className="block text-xs font-medium text-muted-foreground mb-1.5">Source Name</label>
        <input
          value={name}
          onChange={(e) => { setName(e.target.value); setError(''); }}
          placeholder={mode === 'file' ? 'e.g. Product Catalog' : 'e.g. My Store Website'}
          className="w-full bg-secondary border border-border rounded-lg px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 mb-3"
        />

        {/* Description */}
        <label className="block text-xs font-medium text-muted-foreground mb-1.5">
          Description <span className="text-muted-foreground/50">(optional)</span>
        </label>
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="e.g. Skateboard products and pricing, Return policy document..."
          className="w-full bg-secondary border border-border rounded-lg px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 mb-2"
        />
        <p className="text-[11px] text-muted-foreground mb-4">
          Helps the AI understand what this source is about, especially when you have multiple sources from different contexts.
        </p>

        {error && <p className="text-xs text-red-400 mb-3">{error}</p>}

        <button
          onClick={handleSubmit}
          disabled={isUploading || !canSubmit}
          className="w-full bg-primary text-primary-foreground py-2.5 rounded-lg text-sm font-medium hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
        >
          {isUploading ? (
            <>
              <Loader2 size={14} className="animate-spin" />
              {mode === 'url' ? 'Scraping Website...' : 'Processing...'}
            </>
          ) : (
            mode === 'url' ? 'Scrape & Process Website' : 'Add & Process Source'
          )}
        </button>
      </div>
    </div>
  );
}
