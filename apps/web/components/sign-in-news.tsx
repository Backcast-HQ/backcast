"use client";

import { useToast } from "@backcast/ui";
import { useEffect } from "react";

/** Says something about the sign-in that led here, once: its cookie goes as it's said. */
export function SignInNews({
  message,
  cookie,
}: {
  message: string;
  cookie: { name: string; domain?: string };
}) {
  const toast = useToast();
  useEffect(() => {
    const domain = cookie.domain ? `; Domain=${cookie.domain}` : "";
    document.cookie = `${cookie.name}=; Path=/; Max-Age=0${domain}`;
    toast(message);
    // Once, on arrival.
  }, []);
  return <noscript suppressHydrationWarning>{message}</noscript>;
}
