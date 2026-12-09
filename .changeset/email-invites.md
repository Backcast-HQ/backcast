---
"@backcast/web": minor
"@backcast/docs": minor
"@backcast/db": minor
---

Backcast can send email, through any SMTP service (Mailgun, Amazon SES, Postmark, SendGrid, Resend, Microsoft 365 or your own server). Set `BACKCAST_SMTP_URL` (such as `smtp://user:password@smtp.example.com:587`) and `BACKCAST_EMAIL_FROM`. With it, **Send invitation** emails the invited person their link; the link is still shown once in case the email doesn't arrive. Without it, invitations work as before, with a link to send yourself.

An `smtp://` connection must upgrade with STARTTLS before logging in (except to a server on the same machine). Each workspace can email up to 20 invitations an hour, each person 30 across workspaces, and the install 100; past that, invitations still work with a link to send yourself. `@backcast/db` adds `invitationsSince` and `SystemDatabase.invitationsSince`.
