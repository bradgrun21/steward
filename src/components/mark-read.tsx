"use client";

import { useEffect } from "react";
import { markRead } from "@/app/actions/messages";

/** Marks a conversation read once it is on screen. `count` changes when new texts arrive. */
export function MarkRead({ phone, count }: { phone: string; count: number }) {
  useEffect(() => {
    if (count > 0) void markRead(phone);
  }, [phone, count]);
  return null;
}
