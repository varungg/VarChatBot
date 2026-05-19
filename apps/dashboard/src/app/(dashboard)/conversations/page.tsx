'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api';
import { ThumbsUp, ThumbsDown, Minus, ChevronRight, MessageSquare, X } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ConversationSummary {
  sessionId: string;
  lastMessageAt: string;
  messageCount: number;
  lastUserMessage: string;
  lastBotResponse: string;
  feedback: 1 | -1 | null;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  tokensUsed: number;
  feedback: 1 | -1 | null;
  responseTimeMs: number | null;
  createdAt: string;
}

export default function ConversationsPage() {
  const [selectedSession, setSelectedSession] = useState<string | null>(null);

  const { data: conversations = [], isLoading, error } = useQuery<ConversationSummary[]>({
    queryKey: ['conversations'],
    queryFn: async () => {
      const { data } = await apiClient.get('/api/conversations');
      return data.data;
    },
    retry: 2,
  });

  const { data: thread = [], isLoading: threadLoading } = useQuery<ChatMessage[]>({
    queryKey: ['conversation', selectedSession],
    queryFn: async () => {
      const { data } = await apiClient.get(`/api/conversations/${selectedSession}`);
      return data.data;
    },
    enabled: !!selectedSession,
  });

  if (error) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <p className="text-sm font-medium text-foreground">Failed to load conversations</p>
          <p className="text-xs text-muted-foreground mt-1">Make sure the API server is running</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Conversations</h1>
        <p className="text-sm text-muted-foreground mt-1">Browse all chatbot sessions and customer interactions</p>
      </div>

      <div className={cn('grid gap-6', selectedSession ? 'grid-cols-5' : 'grid-cols-1')}>
        {/* Conversation list */}
        <div className={cn('bg-card border border-border rounded-xl overflow-hidden', selectedSession ? 'col-span-2' : 'col-span-1')}>
          <div className="px-5 py-4 border-b border-border">
            <h3 className="text-sm font-semibold text-foreground">
              {conversations.length} Session{conversations.length !== 1 ? 's' : ''}
            </h3>
          </div>

          {isLoading ? (
            <div className="divide-y divide-border">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="px-5 py-4 space-y-2">
                  <div className="h-3 bg-secondary rounded animate-pulse w-24" />
                  <div className="h-3 bg-secondary rounded animate-pulse w-full" />
                  <div className="h-3 bg-secondary rounded animate-pulse w-3/4" />
                </div>
              ))}
            </div>
          ) : conversations.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <MessageSquare size={32} className="text-muted-foreground mb-3" />
              <p className="text-sm font-medium text-foreground">No conversations yet</p>
              <p className="text-xs text-muted-foreground mt-1">Conversations will appear here after users chat</p>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {conversations.map((conv) => (
                <button
                  key={conv.sessionId}
                  onClick={() => setSelectedSession(
                    selectedSession === conv.sessionId ? null : conv.sessionId
                  )}
                  className={cn(
                    'w-full text-left px-5 py-4 transition-colors hover:bg-accent/40',
                    selectedSession === conv.sessionId && 'bg-primary/5 border-l-2 border-primary'
                  )}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-mono text-muted-foreground">
                      #{conv.sessionId.slice(0, 8)}
                    </span>
                    <div className="flex items-center gap-2">
                      {conv.feedback === 1 && <ThumbsUp size={11} className="text-emerald-400" />}
                      {conv.feedback === -1 && <ThumbsDown size={11} className="text-red-400" />}
                      {conv.feedback === null && <Minus size={11} className="text-muted-foreground" />}
                      <ChevronRight size={13} className="text-muted-foreground" />
                    </div>
                  </div>
                  <p className="text-sm text-foreground truncate font-medium">
                    {conv.lastUserMessage || 'No message'}
                  </p>
                  <div className="flex items-center justify-between mt-1">
                    <span className="text-xs text-muted-foreground truncate flex-1 pr-2">
                      {conv.lastBotResponse || '—'}
                    </span>
                    <span className="text-xs text-muted-foreground whitespace-nowrap">
                      {new Date(conv.lastMessageAt).toLocaleDateString()}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Thread detail panel */}
        {selectedSession && (
          <div className="col-span-3 bg-card border border-border rounded-xl overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-border flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-foreground">Session Thread</h3>
                <p className="text-xs font-mono text-muted-foreground mt-0.5">#{selectedSession.slice(0, 16)}...</p>
              </div>
              <button
                onClick={() => setSelectedSession(null)}
                className="text-muted-foreground hover:text-foreground transition-colors"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 max-h-[600px]">
              {threadLoading ? (
                <div className="space-y-4">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className={cn('flex', i % 2 === 0 ? 'justify-end' : 'justify-start')}>
                      <div className="h-12 bg-secondary rounded-xl animate-pulse w-2/3" />
                    </div>
                  ))}
                </div>
              ) : (
                thread
                  .filter((m) => m.role !== 'system')
                  .map((msg) => (
                    <div
                      key={msg.id}
                      className={cn('flex', msg.role === 'user' ? 'justify-end' : 'justify-start')}
                    >
                      <div
                        className={cn(
                          'max-w-[75%] rounded-xl px-4 py-2.5 text-sm',
                          msg.role === 'user'
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-secondary text-foreground'
                        )}
                      >
                        <p className="leading-relaxed">{msg.content}</p>
                        <div className={cn(
                          'flex items-center gap-2 mt-1.5 text-xs',
                          msg.role === 'user' ? 'text-primary-foreground/60 justify-end' : 'text-muted-foreground'
                        )}>
                          <span>{new Date(msg.createdAt).toLocaleTimeString()}</span>
                          {msg.responseTimeMs && (
                            <span>{(msg.responseTimeMs / 1000).toFixed(1)}s</span>
                          )}
                          {msg.feedback === 1 && <ThumbsUp size={10} className="text-emerald-400" />}
                          {msg.feedback === -1 && <ThumbsDown size={10} className="text-red-400" />}
                        </div>
                      </div>
                    </div>
                  ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
