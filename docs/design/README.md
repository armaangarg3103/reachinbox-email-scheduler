# Frontend design reference

Screenshots of the Figma file (exporting is disabled, so these are captures at about 72% zoom). Every frame is 1440×900 with a white (#FFFFFF) background.
Source: https://www.figma.com/design/kOTwGlESjijCYnMgtHfvfU/Outbox-Labs-Assignment?node-id=59-4050&p=f

| File | Screen |
|---|---|
| `01-login.png` | Login |
| `02-home-scheduled.png` | Dashboard, Scheduled tab |
| `03-home-sent.png` | Dashboard, Sent tab |
| `04-email-detail.png` | Email detail view |
| `05-compose-send-later.png` | Compose with the Send Later popover open |
| `06-compose-upload-attachment.png` | Compose with "Upload List" and an attachment |
| `07-compose-recipient-chips.png` | Compose with recipient chips (`+4` overflow) |

## Notes per screen

**Login.** A centered card with a thin border and rounded corners, containing:
- a large bold "Login" title;
- a full-width "Login with Google" button (light green background, Google "G" icon);
- the divider text "or sign up through email";
- grey-filled "Email ID" and "Password" inputs;
- a solid green "Login" button.

**Dashboard (left sidebar, about 220 px wide).**
- **Sidebar:**
  - "ONB" logo in a pixel/monospace display font.
  - User card (avatar, name, email, chevron) on a light grey background.
  - Full-width, green-outlined "Compose" pill button.
  - "CORE" section label, then the nav items "Scheduled" (clock icon) and "Sent" (paper-plane icon), each with a count on the right. The active item has a light green background and bold text.
- **Main area:**
  - A rounded grey search bar, with filter (funnel) and refresh icons next to it.
  - A list of rows, each with a bottom divider: `To: <name>`, a status pill, the **subject** in dark text, then ` - preview…` in grey, and a star icon on the right.
- **Scheduled pill:** orange text with a clock icon on a light orange background, showing the send time (`Tue 9:15:12 AM`).
- **Sent pill:** grey "Sent" on a light grey background.

**Email detail.**
- Header: back arrow, subject in a large font, then star, archive and delete icons, a divider, and the user avatar.
- Sender row: a green circle avatar with an initial, the **name** followed by `<email>` in grey, "to me" with a chevron, and the date on the right (`Nov 3, 10:23 AM`).
- The body is rendered rich text: paragraphs, a callout with a yellow left border and light yellow background, and italics.
- Attachment cards: an image thumbnail, the file name, and the size.

**Compose.**
- **Header:** back arrow, "Compose New Email", then attachment (paperclip) and schedule (clock) icons and a green-outlined button. The button reads "Send", or "Send Later" once a time has been picked.
- **Form rows** (label on the left, field underlined):
  - `From`: a grey dropdown pill.
  - `To`: free text, or green-outlined email chips plus a `+N` chip. A green "⬆ Upload List" link (CSV of recipients) sits on the right.
  - `Subject`.
  - `Delay between 2 emails [00]` and `Hourly Limit [00]`: small bordered number inputs.
- **Body:** a large grey-filled editor with the placeholder "Type Your Reply…". Its rounded toolbar has undo/redo, text size, bold/italic/underline, align, line height, numbered and bulleted lists, indent/outdent, quote, a further alignment option, and strikethrough.
- **Attachments:** thumbnails below the editor.
- **Send Later popover** (top right, card with a shadow):
  - "Pick date & time" input with a calendar icon.
  - Presets: Tomorrow, Tomorrow 10:00 AM, Tomorrow 11:00 AM, Tomorrow 3:00 PM.
  - "Cancel" text button and a green-outlined "Done" button.

## Visual tokens (estimated from the screenshots)

- Primary green: about Tailwind `green-600` for the solid button, and `green-50` for selected or soft backgrounds.
- Text is near-black; secondary text is `zinc-400` to `zinc-500`; dividers are `zinc-100` to `zinc-200`.
- Font: Inter-like sans serif, 14 px body. Radii: about 8 px for inputs and cards; pills are fully rounded.

## Conflicts with the brief

- The login screen shows email/password fields. The brief requires Google OAuth, so either drop the email form or show it disabled.
- The design has no screens for the Slack connection, the sender (Ethereal account) picker, the Bull Board link, or a separate search results view. Those need small additions in the same visual style.
