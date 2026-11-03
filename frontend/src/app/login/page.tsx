"use client";

import { useEffect, useState } from "react";
import { GoogleIcon } from "@/components/icons";
import { links } from "@/lib/api";

// Login card from the Figma, Google only (the brief requires Google OAuth, so the email form is dropped).
export default function LoginPage() {
  const [failed, setFailed] = useState(false);

  // The backend redirects here with ?error=google when the OAuth flow fails.
  useEffect(() => {
    setFailed(new URLSearchParams(window.location.search).has("error"));
  }, []);

  return (
    <main className="grid min-h-dvh place-items-center bg-white px-4">
      <div className="w-full max-w-[460px] rounded-2xl border border-zinc-200 px-8 py-12 sm:px-14">
        <h1 className="text-center text-4xl font-bold tracking-tight text-zinc-900">Login</h1>
        <a
          href={links.googleLogin}
          className="mt-8 flex w-full items-center justify-center gap-3 rounded-lg bg-green-50 px-4 py-3 text-sm font-medium text-zinc-900 transition-colors hover:bg-green-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-600"
        >
          <GoogleIcon className="size-4" />
          Sign in with Google
        </a>
        {failed && (
          <p role="alert" className="mt-4 text-center text-sm text-red-600">
            Google sign-in didn&apos;t complete. Try again.
          </p>
        )}
        <p className="mt-6 text-center text-xs text-zinc-400">We use your Google name, email and photo for your account.</p>
      </div>
    </main>
  );
}
