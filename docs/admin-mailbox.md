# Admin company mailbox

The main administrator can open Admin → Messages → Email mailbox. The existing contact inquiry and Resend workflows are unchanged. Moderators retain their existing scoped inquiry access; they cannot access the Gmail mailbox, even by calling the Edge Function directly.

## Setup (not yet deployed)
1. In Google Cloud, enable Gmail API and configure an OAuth consent screen and OAuth client. Authorize the company-owned Gmail or Google Workspace account for `https://www.googleapis.com/auth/gmail.readonly` and `https://www.googleapis.com/auth/gmail.send` with offline access. Obtain a refresh token via the OAuth authorization code flow. Use a production-appropriate consent configuration; external testing refresh tokens can expire and restricted Gmail scopes may require verification. Do not grant access to a personal mailbox.
2. Set Supabase Edge Function secrets (never in VITE_ variables or Git): `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `GMAIL_MAILBOX_ADDRESS`. The address must match the authorized Gmail profile; the function rejects mismatches. Existing SUPABASE_URL and SUPABASE_ANON_KEY are used for server-side admin authorization.
3. Deploy only the new function: `supabase functions deploy admin-mailbox --project-ref YOUR_PROJECT_REF`. Use the correct existing Share Idea project, not another application. If the project's JWT gateway configuration is incompatible with its signing keys, follow current Supabase guidance; the handler always validates the user via Auth and active main-admin profile before accessing Gmail.
4. Run `npm ci`, `npm run lint`, and `npm run build`; deploy a frontend preview from the feature branch before production.

## Acceptance checklist
- Signed-out and moderator requests return 401/403 and never access Gmail. Inactive main admin is denied. Missing secrets and wrong Gmail address fail closed.
- Main admin lists Inbox/Sent, searches, loads additional pages, and reads conversation messages. Arabic and English text displays correctly; inbound HTML is never rendered.
- With a controlled test mailbox and recipient, compose a test email, confirm it appears in Gmail Sent, reply externally, refresh Inbox, and reply within the existing thread. Verify recipient, headers and Arabic Unicode subject/body.
- Invalid recipients, header injection, empty body, missing Message-ID and provider failures are rejected; failed sends preserve composer content. Check Sent before retrying an uncertain delivery.
- Verify contact form submissions and existing Resend replies still work unchanged; verify moderator assignments.

## Scope
First release: one shared Gmail account, manual refresh, single recipient, plain-text compose/reply, text-only reading and snippet fallback for HTML-only messages. Gmail is the source of truth; no separate local email database or fake logs. No attachments, CC/BCC, read/unread mutation, autosync, drafts persistence, or bulk email. Existing Resend email history is not automatically imported into Gmail. No actual email is sent during repository changes. Delivery and production behavior require live acceptance after configuration.
