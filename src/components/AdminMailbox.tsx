import React, { useEffect, useRef, useState } from 'react';
import { Inbox, Send, RefreshCw, Plus, Search, Reply, X } from 'lucide-react';
import { supabase } from '../supabaseService';
import { Language } from '../types';

type Mail = { id: string; threadId: string; from: string; to: string; replyAddress: string; subject: string; date: number; snippet: string; unread: boolean; sent: boolean; body?: string; previewOnly?: boolean; truncated?: boolean };
type Folder = 'INBOX' | 'SENT';
const field = 'w-full rounded-lg border border-white/10 bg-[#083D52] px-3 py-2 text-white text-sm outline-none focus:border-[#F5C842]';
const button = 'inline-flex items-center justify-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm font-bold text-white hover:bg-white/10 disabled:opacity-50';
const primary = 'inline-flex items-center justify-center gap-2 rounded-lg bg-[#F5C842] px-4 py-2 text-sm font-extrabold text-[#083D52] disabled:opacity-50';

async function request(payload: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke('admin-mailbox', { body: payload });
  if (error) {
    let message = '';
    try { message = (await error.context?.json())?.error || ''; } catch { /* use generic error */ }
    throw new Error(message || 'Mailbox request failed. Verify configuration and connection.');
  }
  if (!data?.ok) throw new Error(data?.error || 'Mailbox request failed.');
  return data;
}

export default function AdminMailbox({ lang }: { lang: Language }) {
  const ar = lang === 'ar';
  const tr = (en: string, arabic: string) => ar ? arabic : en;
  const [folder, setFolder] = useState<Folder>('INBOX');
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [items, setItems] = useState<Mail[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [mailbox, setMailbox] = useState('');
  const [thread, setThread] = useState<Mail[]>([]);
  const [compose, setCompose] = useState(false);
  const [replyTo, setReplyTo] = useState<Mail | null>(null);
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const run = async (fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'Mailbox request failed.'); }
    finally { lock.current = false; setBusy(false); }
  };
  const load = async (f: Folder, q: string, page?: string) => {
    const data = await request({ action: 'list', folder: f, query: q, pageToken: page });
    setItems(prev => page ? [...prev, ...data.items.filter((m: Mail) => !prev.some(p => p.id === m.id))] : data.items);
    setMailbox(data.mailbox); setNext(data.nextPageToken); setFolder(f); setAppliedQuery(q);
  };
  useEffect(() => { void run(() => load('INBOX', '')); }, []);
  const confirmDiscard = () => !(compose && (body.trim() || to.trim() || subject.trim())) ||
    window.confirm(tr('Discard this unsent email?', 'هل تريد تجاهل الرسالة غير المرسلة؟'));
  const clear = () => { setCompose(false); setReplyTo(null); setTo(''); setSubject(''); setBody(''); };
  const openNew = () => { if (!confirmDiscard()) return; clear(); setThread([]); setNotice(''); setCompose(true); };
  const openMail = (m: Mail) => {
    if (!confirmDiscard()) return;
    void run(async () => {
      const data = await request({ action: 'thread', threadId: m.threadId });
      clear(); setThread(data.messages); setNotice('');
    });
  };
  const changeFolder = (f: Folder) => {
    if (!confirmDiscard()) return;
    void run(async () => { await load(f, ''); setQuery(''); clear(); setThread([]); setNotice(''); });
  };
  const reply = (m: Mail) => {
    if (!confirmDiscard()) return;
    clear(); setReplyTo(m); setCompose(true); setNotice('');
  };
  const send = () => {
    if (!body.trim() || (!replyTo && (!to.trim() || !subject.trim()))) return;
    if (!window.confirm(tr('Send this email now?', 'هل تريد إرسال هذا البريد الآن؟'))) return;
    void run(async () => {
      const sent = await request(replyTo ? { action: 'reply', messageId: replyTo.id, body } : { action: 'send', to, subject, body });
      clear();
      setNotice(tr('Email accepted by Gmail and saved in Sent.', 'تم قبول البريد من Gmail وحفظه في المرسلة.'));
      try {
        const data = await request({ action: 'thread', threadId: sent.threadId });
        setThread(data.messages);
        await load(folder, appliedQuery);
      } catch {
        setNotice(tr('Email was sent. Refresh to update the mailbox.', 'تم الإرسال. حدّث البريد لعرض آخر التغييرات.'));
      }
    });
  };
  const date = (value: number) => value ? new Date(value).toLocaleString(ar ? 'ar-SA' : 'en-US') : '';
  return (
    <section className="space-y-4 text-white" dir={ar ? 'rtl' : 'ltr'} id="admin-email-mailbox">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#0A4F68] p-5 border border-white/10">
        <div><h2 className="text-lg font-extrabold">{tr('Company email', 'البريد الإلكتروني للشركة')}</h2>
          <p className="text-xs text-[#B0D4E0]" dir="ltr">{mailbox || tr('Company mailbox', 'البريد المؤسسي')}</p></div>
        <button type="button" className={primary} disabled={busy || !mailbox} onClick={openNew}><Plus size={16}/>{tr('New email', 'رسالة جديدة')}</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={folder === 'INBOX' ? primary : button} aria-pressed={folder === 'INBOX'} disabled={busy} onClick={() => changeFolder('INBOX')}><Inbox size={16}/>{tr('Inbox', 'الوارد')}</button>
        <button type="button" className={folder === 'SENT' ? primary : button} aria-pressed={folder === 'SENT'} disabled={busy} onClick={() => changeFolder('SENT')}><Send size={16}/>{tr('Sent', 'المرسلة')}</button>
        <button type="button" className={button} disabled={busy} onClick={() => void run(() => load(folder, appliedQuery))}><RefreshCw size={16}/>{tr('Refresh', 'تحديث')}</button>
        <form className="flex flex-1 gap-2 min-w-[220px]" onSubmit={e => { e.preventDefault(); void run(() => load(folder, query)); }}>
          <input aria-label={tr('Search email', 'البحث في البريد')} className={field} value={query} maxLength={200} onChange={e => setQuery(e.target.value)} placeholder={tr('Search email…', 'ابحث في البريد…')}/>
          <button className={button} disabled={busy}><Search size={16}/>{tr('Search', 'بحث')}</button>
        </form>
      </div>
      {busy && <p role="status" className="text-sm text-[#B0D4E0]">{tr('Loading…', 'جاري التحميل…')}</p>}
      {error && <p role="alert" className="rounded-lg border border-rose-400/30 bg-rose-500/10 p-3 text-sm text-rose-200">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-400/30 bg-emerald-500/10 p-3 text-sm text-emerald-200">{notice}</p>}
      <div className="grid gap-4 lg:grid-cols-[minmax(260px,2fr)_minmax(0,3fr)]">
        <div className="rounded-2xl border border-white/10 bg-[#0A4F68] overflow-hidden">
          {items.map(m => <button type="button" key={m.id} disabled={busy} onClick={() => openMail(m)}
            className={'block w-full border-b border-white/10 p-4 text-start hover:bg-white/10 ' + (thread.some(t => t.id === m.id) ? 'bg-white/10' : '')}>
            <div className="flex items-center justify-between gap-2"><span className="truncate text-sm font-bold" dir="auto">{folder === 'SENT' ? m.to : m.from}</span>{m.unread && <span className="text-[10px] text-[#F5C842]">{tr('Unread', 'غير مقروء')}</span>}</div>
            <p className="truncate text-sm font-bold mt-1" dir="auto">{m.subject || tr('(No subject)', '(بدون موضوع)')}</p>
            <p className="truncate text-xs text-[#B0D4E0]" dir="auto">{m.snippet}</p>
            <p className="mt-1 text-[10px] text-[#B0D4E0]">{date(m.date)}</p>
          </button>)}
          {!items.length && !busy && <p className="p-6 text-center text-sm text-[#B0D4E0]">{tr('No emails to display.', 'لا توجد رسائل لعرضها.')}</p>}
          {next && <div className="p-3"><button type="button" className={button} disabled={busy} onClick={() => void run(() => load(folder, appliedQuery, next))}>{tr('Load more', 'عرض المزيد')}</button></div>}
        </div>
        <div className="min-w-0 space-y-4">
          {thread.map(m => <article key={m.id} className="rounded-2xl border border-white/10 bg-[#0A4F68] p-4 space-y-2">
            <h3 className="break-words font-extrabold" dir="auto">{m.subject || tr('(No subject)', '(بدون موضوع)')}</h3>
            <p className="text-xs text-[#B0D4E0] break-all" dir="auto">{tr('From:', 'من:')} {m.from}</p>
            <p className="text-xs text-[#B0D4E0] break-all" dir="auto">{tr('To:', 'إلى:')} {m.to}</p>
            <p className="text-xs text-[#B0D4E0]">{date(m.date)}</p>
            {m.previewOnly && <p className="text-xs text-[#F5C842]">{tr('Preview only — full HTML or attachments are not displayed.', 'معاينة فقط — لا يتم عرض HTML الكامل أو المرفقات.')}</p>}
            {m.truncated && <p className="text-xs text-[#F5C842]">{tr('Long message truncated.', 'تم اختصار الرسالة الطويلة.')}</p>}
            <p className="whitespace-pre-wrap break-words text-sm leading-7 max-h-[420px] overflow-auto select-text" dir="auto">{m.body || m.snippet}</p>
            {!m.sent && <button type="button" className={button} disabled={busy} onClick={() => reply(m)}><Reply size={16}/>{tr('Reply', 'رد')}</button>}
          </article>)}
          {compose && <form className="rounded-2xl border border-white/10 bg-[#0A4F68] p-4 space-y-3" onSubmit={e => { e.preventDefault(); send(); }}>
            <div className="flex justify-between items-center"><h3 className="font-extrabold">{replyTo ? tr('Reply to email', 'الرد على البريد') : tr('Compose email', 'إنشاء بريد')}</h3>
              <button type="button" className={button} disabled={busy} aria-label={tr('Close composer', 'إغلاق المحرر')} onClick={() => { if (confirmDiscard()) clear(); }}><X size={16}/></button></div>
            {replyTo ? <p className="text-xs break-all" dir="auto">{tr('Reply to:', 'الرد على:')} {replyTo.replyAddress || replyTo.from} — {replyTo.subject}</p> : <>
              <label className="block text-xs">{tr('To', 'إلى')}<input type="email" required className={field} dir="ltr" value={to} maxLength={254} disabled={busy} onChange={e => setTo(e.target.value)}/></label>
              <label className="block text-xs">{tr('Subject', 'الموضوع')}<input required className={field} dir="auto" value={subject} maxLength={500} disabled={busy} onChange={e => setSubject(e.target.value)}/></label>
            </>}
            <label className="block text-xs">{tr('Message', 'الرسالة')}<textarea required className={field + ' min-h-[180px] resize-y'} dir="auto" value={body} maxLength={30000} disabled={busy} onChange={e => setBody(e.target.value)}/></label>
            <button className={primary} type="submit" disabled={busy || !body.trim() || (!replyTo && (!to.trim() || !subject.trim()))}><Send size={16}/>{tr('Send email', 'إرسال البريد')}</button>
          </form>}
          {!thread.length && !compose && <div className="rounded-2xl border border-dashed border-white/15 p-10 text-center text-[#B0D4E0] text-sm">{tr('Choose an email or compose a new one.', 'اختر رسالة أو أنشئ رسالة جديدة.')}</div>}
        </div>
      </div>
    </section>
  );
}
