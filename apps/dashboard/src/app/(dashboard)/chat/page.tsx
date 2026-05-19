'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { Send, Bot, User, ThumbsUp, ThumbsDown, RotateCcw, MessageCircle, Package, ShoppingBag, BookOpen, ArrowLeft } from 'lucide-react';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api';

interface SourceCitation {
  name: string;
  type: string;
  score: number;
}

interface ProductCard {
  name: string;
  price: string;
  image: string | null;
  url: string | null;
  handle: string;
  inStock: boolean;
}

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: SourceCitation[];
  products?: ProductCard[];
  grounded?: boolean;
  responseTimeMs?: number;
  feedback?: 1 | -1 | null;
  streaming?: boolean;
}

type ChatMode = 'welcome' | 'chat' | 'order';

const SUGGESTIONS = [
  'What products do you have?',
  'What is your return policy?',
  'Do you offer international shipping?',
  'What are your best sellers?',
];

function randomUUID() {
  return crypto.randomUUID();
}

/** Simple markdown-to-JSX renderer for bot messages */
function renderMarkdown(text: string) {
  if (!text) return null;

  // Split into paragraphs
  const paragraphs = text.split(/\n\n+/);

  return paragraphs.map((para, pIdx) => {
    // Check if this is a list
    const listItems = para.split('\n').filter(l => /^[\-\*]\s+/.test(l));
    if (listItems.length > 0) {
      return (
        <ul key={pIdx} className="list-disc pl-5 space-y-1 my-1">
          {listItems.map((item, i) => (
            <li key={i}>{renderInline(item.replace(/^[\-\*]\s+/, ''))}</li>
          ))}
        </ul>
      );
    }

    // Regular paragraph — handle line breaks
    const lines = para.split('\n');
    return (
      <p key={pIdx} className="mb-2 last:mb-0">
        {lines.map((line, i) => (
          <span key={i}>
            {i > 0 && <br />}
            {renderInline(line)}
          </span>
        ))}
      </p>
    );
  });
}

/** Render inline markdown: bold, italic, links */
function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Match **bold**, [link](url), and plain text
  const regex = /(\*\*(.+?)\*\*)|(\[([^\]]+)\]\((https?:\/\/[^\)]+)\))/g;
  let lastIndex = 0;
  let match;

  while ((match = regex.exec(text)) !== null) {
    // Add plain text before match
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    if (match[1]) {
      // Bold
      nodes.push(<strong key={match.index} className="font-semibold text-foreground">{match[2]}</strong>);
    } else if (match[3]) {
      // Link
      nodes.push(
        <a key={match.index} href={match[5]} target="_blank" rel="noopener noreferrer"
          className="text-primary underline underline-offset-2 hover:opacity-80">
          {match[4]}
        </a>
      );
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes.length > 0 ? nodes : [text];
}

export default function ChatPage() {
  const [sessionId] = useState(() => randomUUID());
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [mode, setMode] = useState<ChatMode>('welcome');
  const [orderNumber, setOrderNumber] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const orderInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const baseURL = apiClient.defaults.baseURL ?? 'http://localhost:4000';

  // Resolve the shop domain the same way apiClient does
  const getShopDomain = () => {
    if (typeof window === 'undefined') return '';
    const params = new URLSearchParams(window.location.search);
    return params.get('shop')
      ?? sessionStorage.getItem('varchatbot_shop')
      ?? (process.env.NODE_ENV === 'development' ? 'custom-test-dev.myshopify.com' : '');
  };

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    if (mode === 'order') orderInputRef.current?.focus();
    if (mode === 'chat') setTimeout(() => inputRef.current?.focus(), 50);
  }, [mode]);

  const sendMessage = useCallback(async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || isLoading) return;

    if (mode === 'welcome') setMode('chat');

    const userMsg: Message = { id: randomUUID(), role: 'user', content: trimmed };
    const assistantId = randomUUID();
    const assistantMsg: Message = { id: assistantId, role: 'assistant', content: '', streaming: true };

    setMessages(prev => [...prev, userMsg, assistantMsg]);
    setInput('');
    setIsLoading(true);

    const chatHistory = messages.slice(-20).map(m => ({ role: m.role, content: m.content }));

    try {
      abortRef.current = new AbortController();
      const res = await fetch(`${baseURL}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-shopify-shop-domain': getShopDomain(),
        },
        body: JSON.stringify({ sessionId, message: trimmed, history: chatHistory, stream: true }),
        signal: abortRef.current.signal,
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error ?? `HTTP ${res.status}`);
      }

      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const startTime = Date.now();
      let fullContent = '';
      let sources: SourceCitation[] = [];
      let products: ProductCard[] = [];
      let grounded = false;
      let responseTimeMs: number | undefined;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const raw = line.slice(6).trim();
          if (!raw || raw === '[DONE]') continue;

          try {
            const event = JSON.parse(raw);

            if (event.type === 'sources') {
              sources = event.sources ?? [];
              products = event.products ?? [];
              grounded = event.grounded ?? false;
            } else if (event.type === 'tool_call') {
              // Bot is fetching live Shopify data — show status
              const toolNames = (event.tools ?? []).join(', ');
              setMessages(prev => prev.map(m =>
                m.id === assistantId ? { ...m, content: `🔍 Fetching live data from Shopify (${toolNames})...` } : m
              ));
            } else if (event.type === 'delta') {
              fullContent += event.text ?? '';
              setMessages(prev => prev.map(m =>
                m.id === assistantId ? { ...m, content: fullContent } : m
              ));
            } else if (event.type === 'done') {
              responseTimeMs = Date.now() - startTime;
            }
          } catch {
            // non-JSON SSE line (ping, etc.) — ignore
          }
        }
      }

      setMessages(prev => prev.map(m =>
        m.id === assistantId
          ? { ...m, content: fullContent || '(no response)', streaming: false, sources, products, grounded, responseTimeMs, feedback: null }
          : m
      ));
    } catch (err: unknown) {
      if ((err as Error).name === 'AbortError') return;
      const msg = err instanceof Error ? err.message : 'Failed to get response';
      setMessages(prev => prev.map(m =>
        m.id === assistantId
          ? { ...m, content: `Sorry, I ran into an issue: ${msg}. Please try again!`, streaming: false }
          : m
      ));
    } finally {
      setIsLoading(false);
      abortRef.current = null;
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isLoading, messages, sessionId, baseURL, mode]);

  const handleFeedback = async (msgId: string, fb: 1 | -1) => {
    setMessages(prev => prev.map(m => m.id === msgId ? { ...m, feedback: fb } : m));
    await apiClient.post('/api/chat/feedback', { messageId: msgId, feedback: fb === 1 ? 'up' : 'down' }).catch(() => {});
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage(input);
    }
  };

  const handleOrderTrack = () => {
    const num = orderNumber.trim();
    if (!num) return;
    setOrderNumber('');
    setMode('chat');
    sendMessage(`I want to check the status of my order: ${num}`);
  };

  const reset = () => {
    abortRef.current?.abort();
    setMessages([]);
    setInput('');
    setIsLoading(false);
    setMode('welcome');
  };

  return (
    <div className="flex flex-col h-[calc(100vh-4rem)] -my-8 -mx-6">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-card shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 to-violet-600 flex items-center justify-center">
            <Bot size={18} className="text-white" />
          </div>
          <div>
            <h1 className="text-sm font-semibold text-foreground">Test Chat</h1>
            <p className="text-xs text-muted-foreground flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block" />
              Online — Chat with your AI assistant
            </p>
          </div>
        </div>
        <button
          onClick={reset}
          className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground px-3 py-1.5 rounded-md border border-border hover:bg-accent transition-colors"
        >
          <RotateCcw size={12} />
          New session
        </button>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-6 py-6 space-y-5 bg-secondary/30">
        {/* Welcome screen */}
        {mode === 'welcome' && messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-center gap-5">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-blue-500/20 to-violet-600/20 border border-primary/20 flex items-center justify-center">
              <MessageCircle size={28} className="text-primary" />
            </div>
            <div>
              <p className="text-lg font-semibold text-foreground">Hi there! 👋</p>
              <p className="text-sm text-muted-foreground mt-1.5">Welcome! How can we help you today?</p>
            </div>

            <div className="flex flex-col gap-3 mt-2 w-full max-w-sm">
              <button
                onClick={() => {
                  setMode('chat');
                  setMessages([{
                    id: randomUUID(),
                    role: 'assistant',
                    content: "Hello! I'm here to help you with anything you need. 😊\n\nFeel free to ask me about products, shipping, returns, or anything else!",
                    streaming: false,
                  }]);
                }}
                className="flex items-center gap-4 p-4 rounded-xl border border-border bg-card hover:bg-accent hover:border-primary/30 transition-all text-left group"
              >
                <div className="w-11 h-11 rounded-xl bg-blue-500/10 flex items-center justify-center shrink-0 group-hover:bg-blue-500/20 transition-colors">
                  <MessageCircle size={20} className="text-blue-500" />
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Ask a Question</p>
                  <p className="text-xs text-muted-foreground mt-0.5">Products, shipping, returns & more</p>
                </div>
              </button>

              <button
                onClick={() => setMode('order')}
                className="flex items-center gap-4 p-4 rounded-xl border border-border bg-card hover:bg-accent hover:border-amber-400/30 transition-all text-left group"
              >
                <div className="w-11 h-11 rounded-xl bg-amber-500/10 flex items-center justify-center shrink-0 group-hover:bg-amber-500/20 transition-colors">
                  <Package size={20} className="text-amber-500" />
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Track My Order</p>
                  <p className="text-xs text-muted-foreground mt-0.5">Enter your order number to check status</p>
                </div>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 mt-3 max-w-sm w-full">
              {SUGGESTIONS.map(s => (
                <button
                  key={s}
                  onClick={() => sendMessage(s)}
                  className="text-left text-xs px-3 py-2.5 rounded-lg border border-border bg-card hover:bg-accent hover:border-primary/30 transition-colors text-muted-foreground hover:text-foreground"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Order tracking mode */}
        {mode === 'order' && messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-center gap-5">
            <div className="w-16 h-16 rounded-2xl bg-amber-500/10 border border-amber-400/20 flex items-center justify-center">
              <Package size={28} className="text-amber-500" />
            </div>
            <div>
              <p className="text-lg font-semibold text-foreground">Track Your Order 📦</p>
              <p className="text-sm text-muted-foreground mt-1.5">Enter your order number and I'll look it up for you right away!</p>
            </div>

            <div className="w-full max-w-xs space-y-3">
              <div className="flex gap-2">
                <input
                  ref={orderInputRef}
                  type="text"
                  value={orderNumber}
                  onChange={e => setOrderNumber(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleOrderTrack()}
                  placeholder="e.g. #1234 or ORD-5678"
                  className="flex-1 px-4 py-2.5 rounded-xl border border-border bg-card text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary/50 focus:ring-1 focus:ring-primary/20"
                />
                <button
                  onClick={handleOrderTrack}
                  disabled={!orderNumber.trim()}
                  className="px-5 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  Track
                </button>
              </div>
              <button
                onClick={() => setMode('welcome')}
                className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors mx-auto"
              >
                <ArrowLeft size={12} />
                Back to main menu
              </button>
            </div>
          </div>
        )}

        {/* Chat messages */}
        {messages.map(msg => (
          <div key={msg.id} className={cn('flex gap-3', msg.role === 'user' ? 'justify-end' : 'justify-start')}>
            {msg.role === 'assistant' && (
              <div className="w-8 h-8 rounded-full bg-gradient-to-br from-blue-500 to-violet-600 flex items-center justify-center shrink-0 mt-0.5">
                <Bot size={14} className="text-white" />
              </div>
            )}

            <div className={cn('flex flex-col gap-1.5 max-w-[70%]', msg.role === 'user' ? 'items-end' : 'items-start')}>
              <div className={cn(
                'rounded-2xl px-4 py-3 text-sm leading-relaxed',
                msg.role === 'user'
                  ? 'bg-primary text-primary-foreground rounded-tr-sm'
                  : 'bg-card border border-border text-foreground rounded-tl-sm'
              )}>
                {msg.role === 'assistant' ? renderMarkdown(msg.content) : msg.content}
                {msg.streaming && (
                  <span className="inline-flex gap-0.5 ml-1">
                    <span className="w-1 h-1 bg-current rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                    <span className="w-1 h-1 bg-current rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                    <span className="w-1 h-1 bg-current rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                  </span>
                )}
              </div>

              {/* Product Cards */}
              {msg.role === 'assistant' && !msg.streaming && msg.products && msg.products.length > 0 && (
                <div className="flex gap-3 overflow-x-auto pb-1 mt-1 max-w-full">
                  {msg.products.map((product, i) => (
                    <div
                      key={i}
                      onClick={() => product.url && window.open(product.url, '_blank')}
                      className={cn(
                        'min-w-[170px] max-w-[200px] rounded-xl border border-border bg-card overflow-hidden shrink-0 transition-all',
                        product.url && 'cursor-pointer hover:border-primary/40 hover:shadow-md hover:-translate-y-0.5'
                      )}
                    >
                      {product.image ? (
                        <img
                          src={product.image}
                          alt={product.name}
                          className="w-full h-28 object-cover bg-secondary"
                          loading="lazy"
                        />
                      ) : (
                        <div className="w-full h-28 bg-gradient-to-br from-secondary to-accent flex items-center justify-center">
                          <ShoppingBag size={28} className="text-muted-foreground/40" />
                        </div>
                      )}
                      <div className="p-3">
                        <p className="text-xs font-semibold text-foreground truncate" title={product.name}>
                          {product.name}
                        </p>
                        {product.price && (
                          <p className="text-sm font-bold text-primary mt-1">{product.price}</p>
                        )}
                        <p className={cn(
                          'text-[11px] mt-1 flex items-center gap-1',
                          product.inStock ? 'text-emerald-500' : 'text-red-400'
                        )}>
                          <span className={cn('w-1.5 h-1.5 rounded-full', product.inStock ? 'bg-emerald-500' : 'bg-red-400')} />
                          {product.inStock ? 'In Stock' : 'Out of Stock'}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Sources */}
              {msg.role === 'assistant' && !msg.streaming && msg.sources && msg.sources.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {msg.sources.map((src, i) => (
                    <span key={i} className="flex items-center gap-1 text-xs bg-secondary border border-border rounded-full px-2.5 py-1 text-muted-foreground">
                      <BookOpen size={10} />
                      {src.name}
                    </span>
                  ))}
                </div>
              )}

              {/* Meta + feedback */}
              {msg.role === 'assistant' && !msg.streaming && (
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  {msg.responseTimeMs && <span>{(msg.responseTimeMs / 1000).toFixed(1)}s</span>}
                  {msg.grounded === false && <span className="text-amber-400">No sources matched</span>}
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => handleFeedback(msg.id, 1)}
                      className={cn('p-1 rounded hover:bg-accent transition-colors flex items-center gap-1', msg.feedback === 1 && 'text-emerald-400')}
                      title="Helpful"
                    >
                      <ThumbsUp size={12} />
                    </button>
                    <button
                      onClick={() => handleFeedback(msg.id, -1)}
                      className={cn('p-1 rounded hover:bg-accent transition-colors flex items-center gap-1', msg.feedback === -1 && 'text-red-400')}
                      title="Not helpful"
                    >
                      <ThumbsDown size={12} />
                    </button>
                  </div>
                </div>
              )}
            </div>

            {msg.role === 'user' && (
              <div className="w-8 h-8 rounded-full bg-secondary border border-border flex items-center justify-center shrink-0 mt-0.5">
                <User size={14} className="text-muted-foreground" />
              </div>
            )}
          </div>
        ))}

        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div className="px-6 py-4 border-t border-border bg-card shrink-0">
        <div className="flex items-end gap-3 bg-secondary border border-border rounded-xl px-4 py-3 focus-within:border-primary/50 focus-within:ring-1 focus-within:ring-primary/20 transition-all">
          <textarea
            ref={inputRef}
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Type your message..."
            rows={1}
            className="flex-1 bg-transparent resize-none text-sm text-foreground placeholder:text-muted-foreground focus:outline-none max-h-32"
            style={{ minHeight: '24px' }}
            onInput={e => {
              const t = e.currentTarget;
              t.style.height = 'auto';
              t.style.height = `${Math.min(t.scrollHeight, 128)}px`;
            }}
          />
          <button
            onClick={() => sendMessage(input)}
            disabled={!input.trim() || isLoading}
            className="w-8 h-8 rounded-lg bg-primary flex items-center justify-center text-primary-foreground hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0"
          >
            <Send size={14} />
          </button>
        </div>
        <p className="text-xs text-muted-foreground mt-2 text-center">
          Press <kbd className="px-1 py-0.5 bg-secondary border border-border rounded text-xs">Enter</kbd> to send · <kbd className="px-1 py-0.5 bg-secondary border border-border rounded text-xs">Shift+Enter</kbd> for new line
        </p>
      </div>
    </div>
  );
}
