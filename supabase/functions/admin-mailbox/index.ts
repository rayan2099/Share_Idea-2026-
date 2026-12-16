// Shared company Gmail mailbox. No OAuth secrets or raw HTML leave this function.
declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): void;
};

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json',
};
class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers });
const env = (key: string) => {
  const value = Deno.env.get(key);
  if (!value) throw new HttpError(503, 'Mailbox is not configured. Contact the platform administrator.');
  return value;
};
async function requireMainAdmin(req: Request) {
  const auth = req.headers.get('Authorization');
  if (!auth?.startsWith('Bearer ')) throw new HttpError(401, 'Login required.');
  const url = env('SUPABASE_URL');
  const h = { apikey: env('SUPABASE_ANON_KEY'), Authorization: auth };
  const userRes = await fetch(url + '/auth/v1/user', { headers: h });
  if (!userRes.ok) throw new HttpError(401, 'Login required.');
  const user = await userRes.json();
  if (!user.id) throw new HttpError(401, 'Login required.');
  const query = new URLSearchParams({ id: 'eq.' + user.id, role: 'eq.main', is_active: 'eq.true', select: 'id' });
  const res = await fetch(url + '/rest/v1/admin_profiles?' + query, { headers: h });
  const rows = res.ok ? await res.json() : [];
  if (!Array.isArray(rows) || !rows.length) throw new HttpError(403, 'Only active main administrators can access the mailbox.');
}
async function token() {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env('GMAIL_CLIENT_ID'),
      client_secret: env('GMAIL_CLIENT_SECRET'),
      refresh_token: env('GMAIL_REFRESH_TOKEN'),
      grant_type: 'refresh_token',
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new HttpError(503, 'Mailbox authorization failed. Reconnect the company mailbox.');
  return String(data.access_token);
}
async function gmail(access: string, path: string, body?: unknown): Promise<any> {
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: 'Bearer ' + access, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 404) throw new HttpError(404, 'Email or conversation not found.');
    if (res.status === 429) throw new HttpError(429, 'Mailbox temporarily rate limited.');
    throw new HttpError(502, body === undefined ? 'Email provider could not load the mailbox.' : 'Email provider did not confirm sending. Check Sent before retrying.');
  }
  return data;
}
const getHeader = (message: any, name: string): string =>
  String(message.payload?.headers?.find((h: any) => String(h.name).toLowerCase() === name.toLowerCase())?.value || '');
const safeHeader = (value: string) => {
  if (/[\r\n\0]/.test(value)) throw new HttpError(400, 'Invalid email header.');
  return value;
};
const address = (value: string) => {
  const candidate = safeHeader(value).trim();
  const match = candidate.match(/<([^<>]+)>\s*$/);
  const email = (match ? match[1] : candidate).trim();
  if (email.length > 254 || !/^[A-Za-z0-9.!#$%&'*+/=?^_{}|~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,63}$/.test(email))
    throw new HttpError(400, 'A valid single email address is required.');
  return email;
};
const base64 = (str: string) => {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
};
const base64url = (str: string) => base64(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function decode(data: string) {
  const binary = atob(data.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
}
function encodeSubject(subject: string) {
  safeHeader(subject);
  // Keep encoded words below RFC 2047's 75-character limit, including Arabic and emoji.
  const words: string[] = [];
  let part = '';
  for (const c of subject) {
    if (new TextEncoder().encode(part + c).length > 42) {
      words.push('=?UTF-8?B?' + base64(part) + '?=');
      part = '';
    }
    part += c;
  }
  if (part) words.push('=?UTF-8?B?' + base64(part) + '?=');
  return words.join('\r\n ');
}
function plainText(part: any): string {
  if (!part || part.filename || /^attachment/i.test(String(part.headers?.find((h: any) => String(h.name).toLowerCase() === 'content-disposition')?.value || ''))) return '';
  if (part.mimeType === 'text/plain' && part.body?.data) {
    try { return decode(part.body.data); } catch { return ''; }
  }
  if (Array.isArray(part.parts)) return part.parts.map(plainText).filter(Boolean).join('\n\n');
  return '';
}
function summarize(m: any, full = false) {
  const body = full ? plainText(m.payload) : '';
  return {
    id: String(m.id), threadId: String(m.threadId),
    from: getHeader(m, 'From'), to: getHeader(m, 'To'),
    replyAddress: getHeader(m, 'Reply-To') || getHeader(m, 'From'),
    subject: getHeader(m, 'Subject'), date: Number(m.internalDate) || 0,
    snippet: String(m.snippet || ''), unread: m.labelIds?.includes('UNREAD') || false,
    sent: m.labelIds?.includes('SENT') || false,
    ...(full ? { body: body.slice(0, 100000), previewOnly: !body, truncated: body.length > 100000 } : {}),
  };
}
const validId = (v: unknown) => {
  if (typeof v !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(v)) throw new HttpError(400, 'Invalid email identifier.');
  return v;
};
function messageBody(v: unknown) {
  if (typeof v !== 'string' || !v.trim() || v.length > 30000) throw new HttpError(400, 'Email body must contain 1–30,000 characters.');
  return v.trim();
}
function mime(from: string, to: string, subject: string, body: string, replyHeaders: string[] = []) {
  return base64url([
    'From: ' + address(from), 'To: ' + address(to), 'Subject: ' + encodeSubject(subject),
    ...replyHeaders, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64', '', base64(body).match(/.{1,76}/g)?.join('\r\n') || '',
  ].join('\r\n'));
}
function replyMetadata(m: any) {
  // Only reply to an actual received message, deriving the recipient from Gmail rather than the client.
  if (m.labelIds?.includes('SENT') || m.labelIds?.includes('DRAFT')) throw new HttpError(400, 'Select a received message to reply to.');
  const id = safeHeader(getHeader(m, 'Message-ID'));
  if (!/^<[^<>\s]+>$/.test(id)) throw new HttpError(400, 'This email lacks a valid Message-ID; compose a new email instead.');
  const refs = getHeader(m, 'References').match(/<[^<>\s]+>/g) || [];
  const references = [...refs.slice(-10), id];
  const subject = safeHeader(getHeader(m, 'Subject'));
  if (subject.length > 500) throw new HttpError(400, 'Subject is too long.');
  return {
    to: address(getHeader(m, 'Reply-To') || getHeader(m, 'From')),
    subject: /^re:/i.test(subject) ? subject : 'Re: ' + subject,
    headers: ['In-Reply-To: ' + id, 'References: ' + references.join('\r\n ')],
  };
}
Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  try {
    await requireMainAdmin(req);
    const raw = await req.text();
    if (raw.length > 150000) throw new HttpError(413, 'Request too large.');
    let p: any;
    try { p = JSON.parse(raw); } catch { throw new HttpError(400, 'Invalid request.'); }
    if (!p || !['list', 'thread', 'send', 'reply'].includes(p.action)) throw new HttpError(400, 'Unsupported action.');
    const expected = address(env('GMAIL_MAILBOX_ADDRESS')).toLowerCase();
    const access = await token();
    const profile = await gmail(access, 'profile');
    if (String(profile.emailAddress).toLowerCase() !== expected) throw new HttpError(503, 'Configured mailbox does not match authorized Google account.');
    if (p.action === 'list') {
      if (!['INBOX', 'SENT'].includes(p.folder)) throw new HttpError(400, 'Invalid folder.');
      const query = new URLSearchParams({ labelIds: p.folder, maxResults: '15' });
      if (typeof p.query === 'string' && p.query.trim()) query.set('q', p.query.trim().slice(0, 200));
      if (typeof p.pageToken === 'string' && p.pageToken.length <= 2048) query.set('pageToken', p.pageToken);
      const page = await gmail(access, 'messages?' + query);
      const detailQuery = new URLSearchParams({ format: 'metadata' });
      for (const name of ['From', 'To', 'Subject']) detailQuery.append('metadataHeaders', name);
      const items = await Promise.all((page.messages || []).map(async (m: any) =>
        summarize(await gmail(access, 'messages/' + validId(m.id) + '?' + detailQuery))));
      return json({ ok: true, mailbox: expected, items, nextPageToken: page.nextPageToken || null });
    }
    if (p.action === 'thread') {
      const thread = await gmail(access, 'threads/' + validId(p.threadId) + '?format=full');
      return json({ ok: true, messages: (thread.messages || []).map((m: any) => summarize(m, true)) });
    }
    const body = messageBody(p.body);
    if (p.action === 'send') {
      if (typeof p.to !== 'string' || typeof p.subject !== 'string' || !p.subject.trim() || p.subject.length > 500)
        throw new HttpError(400, 'Recipient and subject are required (subject max 500 characters).');
      const result = await gmail(access, 'messages/send', { raw: mime(expected, p.to, p.subject.trim(), body) });
      if (!result.id) throw new HttpError(502, 'Email provider did not confirm sending. Check Sent before retrying.');
      return json({ ok: true, id: result.id, threadId: result.threadId });
    }
    const message = await gmail(access, 'messages/' + validId(p.messageId) + '?format=metadata');
    const reply = replyMetadata(message);
    const result = await gmail(access, 'messages/send', {
      threadId: validId(message.threadId), raw: mime(expected, reply.to, reply.subject, body, reply.headers),
    });
    if (!result.id) throw new HttpError(502, 'Email provider did not confirm sending. Check Sent before retrying.');
    return json({ ok: true, id: result.id, threadId: result.threadId });
  } catch (error) {
    return error instanceof HttpError ? json({ error: error.message }, error.status) : json({ error: 'Mailbox request failed. If sending, check Sent before retrying.' }, 500);
  }
});
