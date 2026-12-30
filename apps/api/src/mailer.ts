import nodemailer from "nodemailer";

export interface OutgoingEmail { to: string; subject: string; text: string; attachment: { filename: string; content: Buffer; contentType: string } | null }
export interface Mailer {
  /** The mailbox that sends. Only the account with this email address may use it. */
  from: string;
  send(email: OutgoingEmail & { fromName: string }): Promise<void>;
}

/** Returns null when no mailbox is set up. The user can then open drafts in their own email program. */
export function createMailer({ SMTP_URL: url = "", MAIL_FROM: from = "" }: NodeJS.ProcessEnv): Mailer | null {
  if (!url || !from) return null;
  if (!/^smtps?:\/\//.test(url)) throw new Error("SMTP_URL must start with smtps:// or smtp://.");
  const transport = nodemailer.createTransport(url, { disableFileAccess: true, disableUrlAccess: true });
  return {
    from: from.trim().toLowerCase(),
    async send({ to, subject, text, attachment, fromName }) {
      await transport.sendMail({ from: { name: fromName, address: from.trim() }, to: { name: "", address: to }, subject, text, attachments: attachment ? [attachment] : [] });
    },
  };
}
