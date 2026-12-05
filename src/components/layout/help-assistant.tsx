'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleHelp, Send } from 'lucide-react';

import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';

type Message = { role: 'user' | 'assistant'; content: string };

/**
 * The CRM help assistant for workspace admins: a "Help" button on every page that opens a chat
 * answering questions about any WACRM feature and this workspace's setup. Renders nothing for
 * other roles. The transcript lives only in this tab.
 */
export function HelpAssistant() {
  const { accountRole } = useAuth();
  const t = useTranslations('HelpAssistant');
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages, busy]);

  if (accountRole !== 'owner' && accountRole !== 'admin') return null;

  async function send() {
    const content = draft.trim();
    if (!content || busy) return;
    const next = [...messages, { role: 'user' as const, content }];
    setMessages(next);
    setDraft('');
    setError(null);
    setBusy(true);
    try {
      const response = await fetch('/api/help/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: next }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || typeof result.reply !== 'string' || !result.reply) {
        setError(
          result.code === 'ai_not_configured'
            ? t('noAi')
            : typeof result.error === 'string'
              ? result.error
              : t('failed')
        );
        return;
      }
      setMessages([...next, { role: 'assistant', content: result.reply }]);
    } catch {
      setError(t('failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        className="fixed right-4 bottom-4 z-40 gap-1.5 rounded-full shadow-lg"
        onClick={() => setOpen(true)}
      >
        <CircleHelp className="size-4" />
        {t('open')}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="w-full p-0 sm:max-w-md">
          <div className="flex h-full flex-col">
            <SheetHeader className="border-b p-4">
              <SheetTitle>{t('title')}</SheetTitle>
              <SheetDescription>{t('description')}</SheetDescription>
            </SheetHeader>
            <div
              className="flex-1 space-y-3 overflow-y-auto p-4"
              aria-live="polite"
            >
              {messages.length === 0 && (
                <div className="space-y-2">
                  <p className="text-muted-foreground text-sm">{t('empty')}</p>
                  {(['example1', 'example2', 'example3'] as const).map(
                    (key) => (
                      <button
                        key={key}
                        type="button"
                        className="hover:bg-muted block w-full rounded-md border px-3 py-2 text-left text-sm"
                        onClick={() => setDraft(t(key))}
                      >
                        {t(key)}
                      </button>
                    )
                  )}
                </div>
              )}
              {messages.map((message, index) => (
                <div
                  key={index}
                  className={
                    message.role === 'user'
                      ? 'bg-primary text-primary-foreground ml-8 rounded-lg px-3 py-2 text-sm whitespace-pre-wrap'
                      : 'bg-muted mr-8 rounded-lg px-3 py-2 text-sm whitespace-pre-wrap'
                  }
                >
                  {message.content}
                </div>
              ))}
              {busy && (
                <p role="status" className="text-muted-foreground text-sm">
                  {t('thinking')}
                </p>
              )}
              {error && (
                <p role="alert" className="text-destructive text-sm">
                  {error}
                </p>
              )}
              <div ref={endRef} />
            </div>
            <form
              className="flex items-end gap-2 border-t p-4"
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
            >
              <Textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    void send();
                  }
                }}
                placeholder={t('placeholder')}
                aria-label={t('placeholder')}
                rows={2}
                maxLength={4000}
                className="min-h-0 flex-1 resize-none"
              />
              <Button
                type="submit"
                size="icon"
                disabled={busy || !draft.trim()}
                aria-label={t('send')}
              >
                <Send className="size-4" />
              </Button>
            </form>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
