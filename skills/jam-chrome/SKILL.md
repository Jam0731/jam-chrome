---
name: jam-chrome
description: Control multiple real Chrome, Microsoft Edge, and fingerprint browsers concurrently via jam-chrome MCP (with session-pinned multi-browser routing, browser purpose/usage annotations, and optional multi-port isolation). Use when the user asks to browse logged-in sites, switch or manage multiple browsers, annotate browser purposes, read web apps/chats/dashboards, or automate multi-step web workflows.
---

# jam-chrome Multi-Browser Operating Skill

`jam-chrome` lets AI agents control the user's real Chrome, Microsoft Edge, and fingerprint browsers concurrently with their real logged-in sessions — without stealing window focus, without cross-browser heartbeat hijacking, and without mixing up accounts.

---

## 1. Multi-Browser Selection & Anti-Cross-Talk Rules

1. **Always check browser purposes before acting**:
   - At the start of any browser task (especially when 2+ browsers are connected or when unsure which browser is bound), call **`browsers(action:"list")`** first.
   - Read every connected browser's **alias**, **usage note (`用途`)**, and **open tab summary**.
   - Pick the browser whose usage note matches the task (e.g., personal main browser for Gmail/Telegram/research vs. isolated fingerprint browser for social media/ads), and immediately pin the session with:
     ```json
     browsers(action:"use", browser:"<alias or #index>")
     ```
   - **Never mix personal tasks into isolated social/ad browsers, and never run matrix/isolated accounts in the user's main personal browser.**
   - If a connected browser has no usage note yet and ambiguity exists, ask the user briefly what it is for, then save it permanently with:
     ```json
     browsers(action:"describe", browser:"#1", name:"Main Chrome", note:"Personal daily browser: Gmail, Telegram, research")
     ```
2. **Never silently fail over when a pinned browser goes offline**:
   - If a pinned browser disconnects, `jam-chrome` returns `BROWSER_OFFLINE` to protect account isolation. Inform the user to restore or reconnect that browser; do **not** silently switch to another browser without confirmation.
3. **One-off cross-browser lookup**:
   - To inspect another browser once without changing the session's pinned target, pass `browser:"<alias>"` on that single tool call.
4. **Two-way metadata sync**:
   - Calling `browsers(action:"describe")` persists `{ name, note }` in `~/.jam-chrome/browser-names.json` and syncs live back into the `jam-chrome` extension side panel (and edits made in the side panel sync back to the bridge).

---

## 2. Background Tab & Action Discipline

1. **Work in background tabs with explicit `tabId`**:
   - Start new workflows with `tabs(action:"new", url:"...", label:"<task-name>")` so you never disturb the user's active tab or steal focus.
   - Pass explicit `tabId` on every subsequent call whenever running 2+ parallel tasks; call `tabs(action:"list")` if you ever lose track.
   - **Keep opened tabs open**: Do **NOT** call `tabs(action:"close")` to "clean up" after finishing a task — leave opened tabs alive for the user to inspect or reuse unless the user explicitly asks to close them.
2. **Learnings first**:
   - Before interacting with a known domain, call `learnings(domain:"...")`. If page behavior has changed, save concise verified fixes back.
3. **Follow the 3-layer information order**:
   - **Data → Network layer first**: Use `network` to discover real JSON endpoints, then `fetch` (with `pages` for auto-pagination instead of manual loops).
   - **Actions → DOM layer**: Use `snapshot` to obtain refs, and batch 2+ predictable steps into a single `act(steps:[...])` call.
   - **Pixels last**: Only call `screenshot` when visual layout or canvas UI is the question.
   - Always inspect the effect line returned by write actions; if no reaction occurs, change strategy rather than repeating the exact same call.
4. **Human-in-the-loop safety boundary**:
   - Whenever a task hits a CAPTCHA, QR/2FA login, SMS verification, or payment/high-risk submit, **call `ask`** so the user completes that step directly. Never attempt to bypass anti-bot challenges or handle user payment/password secrets.
   - For file downloads, prefer `fetch(binary:true, savePath:"...")` over `download` to avoid interrupting the user with native save dialogs.

---

## 3. Quick Setup & Troubleshooting Commands

- **Auto-configure MCP for installed agents**:
  ```bash
  npx jam-chrome install
  ```
- **Verify bridge & connected browsers**:
  ```bash
  npx jam-chrome doctor
  ```
- **List browsers & purpose notes from CLI**:
  ```bash
  npx jam-chrome call browsers '{"action":"list"}'
  ```
- **Optional physical multi-port isolation**:
  ```bash
  npx jam-chrome mcp --profile work --port 8911
  ```
  Then select port `8911` in that browser's `jam-chrome` side panel and click **Save & Reconnect**.
