import type { Prisma } from "@prisma/client";
import { createTestAccount } from "nodemailer";
import { encryptSecret } from "./crypto.js";
import { prisma } from "./db.js";
import { HttpError } from "./http.js";

// Fields safe to return to clients: never the SMTP credentials.
export const senderPublicFields = {
  id: true,
  name: true,
  fromEmail: true,
  createdAt: true,
} satisfies Prisma.SenderSelect;

// nodemailer otherwise returns the same cached Ethereal account for the whole process, so every sender would share one mailbox.
process.env.ETHEREAL_CACHE = "no";

// Creates a fresh Ethereal SMTP account through nodemailer and stores it as the user's sender, password encrypted.
export async function createEtherealSender(userId: string, name: string) {
  const account = await createTestAccount().catch((err: unknown) => {
    throw new HttpError(502, `could not create Ethereal account: ${(err as Error).message}`);
  });
  return prisma.sender.create({
    data: {
      userId,
      name,
      fromEmail: account.user,
      smtpHost: account.smtp.host,
      smtpPort: account.smtp.port,
      smtpUser: account.user,
      smtpPassEncrypted: encryptSecret(account.pass),
    },
    select: senderPublicFields,
  });
}
