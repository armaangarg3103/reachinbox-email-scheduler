import RedisStore from "connect-redis";
import { Router, type Request, type RequestHandler } from "express";
import session from "express-session";
import passport from "passport";
import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import { config } from "./config.js";
import { prisma } from "./db.js";
import { HttpError } from "./http.js";
import { redis } from "./queue/rateLimit.js";

declare module "express-session" {
  interface SessionData {
    userId: string;
  }
}

const SESSION_COOKIE = "sid";
const prod = config.NODE_ENV === "production";

// Server-side sessions in Redis; the browser only holds an opaque, signed, httpOnly cookie.
export const sessionMiddleware = session({
  name: SESSION_COOKIE,
  store: new RedisStore({ client: redis, prefix: "sess:" }),
  secret: config.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, secure: prod, sameSite: "lax", maxAge: 7 * 24 * 60 * 60 * 1000 },
});

// Google verify callback: upserts the user by Google id and hands passport the user id.
passport.use(
  new GoogleStrategy(
    {
      clientID: config.GOOGLE_CLIENT_ID,
      clientSecret: config.GOOGLE_CLIENT_SECRET,
      callbackURL: config.GOOGLE_CALLBACK_URL ?? `${config.BACKEND_PUBLIC_URL}/auth/google/callback`,
    },
    (_accessToken, _refreshToken, profile, done) => {
      const email = profile.emails?.[0]?.value;
      if (!email) return done(new HttpError(400, "Google account has no email"));
      const data = { name: profile.displayName || email, email, avatarUrl: profile.photos?.[0]?.value ?? null };
      prisma.user
        .upsert({ where: { googleId: profile.id }, update: data, create: { googleId: profile.id, ...data }, select: { id: true } })
        .then((user) => done(null, user), (err: unknown) => done(err as Error));
    },
  ),
);

export const authRouter = Router();

// Starts the Google consent flow.
authRouter.get("/google", passport.authenticate("google", { scope: ["profile", "email"], session: false }));

// Google redirects back here. passport runs without its own session; we regenerate ours (prevents session
// fixation), store the user id, and send the browser to the dashboard.
authRouter.get(
  "/google/callback",
  passport.authenticate("google", { session: false, failureRedirect: `${config.FRONTEND_URL}/login?error=google` }),
  (req, res, next) => {
    const { id } = req.user as { id: string };
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.userId = id;
      req.session.save((saveErr) => (saveErr ? next(saveErr) : res.redirect(`${config.FRONTEND_URL}/dashboard`)));
    });
  },
);

// Destroys the server-side session and clears the cookie.
authRouter.post("/logout", (req, res, next) => {
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie(SESSION_COOKIE).status(204).end();
  });
});

// Rejects requests without a logged-in session. Tests only (NODE_ENV=test) may pass x-test-user-id instead.
export const requireAuth: RequestHandler = async (req, _res, next) => {
  const testUser = config.NODE_ENV === "test" ? req.header("x-test-user-id") : undefined;
  const id = testUser ?? req.session.userId;
  if (!id) throw new HttpError(401, "login required");
  const user = await prisma.user.findUnique({ where: { id }, select: { id: true } });
  if (!user) throw new HttpError(401, "login required");
  req.userId = user.id;
  next();
};

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId?: string;
    }
  }
}

// Returns the id set by requireAuth; throws 401 if a route forgot to mount the middleware.
export function currentUserId(req: Request): string {
  if (!req.userId) throw new HttpError(401, "login required");
  return req.userId;
}
