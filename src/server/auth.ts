import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { systemDb } from "./db";
import { env } from "./env";
import { AppError } from "./errors";
import { mailConfigured, sendMail } from "./mail";

function create() {
  return betterAuth({
    baseURL: env.APP_URL,
    secret: env.AUTH_SECRET,
    trustedOrigins: [env.APP_URL],
    database: prismaAdapter(systemDb, { provider: "postgresql" }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      requireEmailVerification: mailConfigured(),
      sendResetPassword: async ({ user, url }) =>
        sendMail({ to: user.email, subject: "Reset your password", text: "Use this link to choose a new password. It expires in one hour. If you did not ask for this, ignore this email.", action: { label: "Reset password", url } }),
    },
    emailVerification: {
      sendOnSignUp: mailConfigured(),
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) =>
        sendMail({ to: user.email, subject: "Confirm your email address", text: `Hello ${user.name}, please confirm your email address to finish creating your account.`, action: { label: "Confirm email", url } }),
    },
    socialProviders: env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } } : {},
    user: {
      additionalFields: {
        isSuperAdmin: { type: "boolean", input: false, defaultValue: false, required: false },
        suspendedAt: { type: "date", input: false, required: false },
      },
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const user = await systemDb.user.findUnique({ where: { id: session.userId } });
            if (user?.suspendedAt) throw new AppError("This account is suspended. Contact support.", 403);
          },
        },
      },
    },
    advanced: { ipAddress: { ipAddressHeaders: ["x-real-ip", "x-forwarded-for"] } },
    rateLimit: { enabled: env.NODE_ENV === "production", storage: "database", modelName: "authRateLimit", customRules: { "/sign-in/email": { window: 60, max: 8 }, "/sign-up/email": { window: 3600, max: 10 }, "/request-password-reset": { window: 3600, max: 5 } } },
    plugins: [nextCookies()],
  });
}

let instance: ReturnType<typeof create> | undefined;
export const getAuth = () => (instance ??= create());
