import { createTransport, type Transporter } from "nodemailer";
import { systemDb } from "./db";
import { env } from "./env";

let transport: Transporter | undefined;
export const mailConfigured = () => !!env.SMTP_URL;

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export async function sendMail(m: { to: string; subject: string; text: string; action?: { label: string; url: string }; replyTo?: string; inReplyTo?: string }) {
  const text = m.action ? `${m.text}\n\n${m.action.label}: ${m.action.url}` : m.text;
  if (!env.SMTP_URL) {
    if (env.NODE_ENV === "production") throw new Error("SMTP_URL is not configured, so email cannot be sent.");
    console.info(`\n── Email (not sent, SMTP_URL unset) ──\nTo: ${m.to}\nSubject: ${m.subject}\n${text}\n`);
    return;
  }
  transport ??= createTransport(env.SMTP_URL);
  await transport.sendMail({
    from: env.MAIL_FROM, to: m.to, subject: m.subject.replace(/[\r\n]+/g, " "), text, replyTo: m.replyTo, inReplyTo: m.inReplyTo, references: m.inReplyTo,
    html: `<div style="font:16px/1.6 system-ui,sans-serif;max-width:560px;margin:auto;color:#18211e">${escape(m.text).replace(/\n/g, "<br>")}${
      m.action ? `<p style="margin:28px 0"><a href="${escape(m.action.url)}" style="background:#0b6b4f;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none">${escape(m.action.label)}</a></p>` : ""
    }</div>`,
  });
}

export async function mailOwners(workspaceId: string, subject: string, text: string, action?: { label: string; url: string }) {
  const owners = await systemDb.membership.findMany({ where: { workspaceId, role: "OWNER" }, include: { user: true } });
  await Promise.all(owners.map((o) => sendMail({ to: o.user.email, subject, text, action })));
}
