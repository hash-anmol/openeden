"use client";

import { useEffect, useRef, useState } from "react";
import { copyTextToClipboard } from "@/lib/discover/clipboard";
import { buildTitleFramePrompt } from "@/lib/discover/title-frame";
import { DIcon } from "@/components/discover/icons";

export function StudyTitleFrameButton({
  title,
  creatorHandle,
  url,
  multiple,
  views,
  onToast,
  id = "study-title-frame",
  className = "",
}: {
  title?: string | null;
  creatorHandle?: string | null;
  url?: string | null;
  multiple?: number | null;
  views?: number | null;
  onToast?: (message: string) => void;
  id?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  async function handleCopy(event: React.MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    event.preventDefault();
    const prompt = buildTitleFramePrompt({
      title,
      creatorHandle,
      url,
      multiple,
      views,
      platform: "youtube",
    });
    const ok = await copyTextToClipboard(prompt);
    if (!ok) {
      onToast?.("Could not copy title frame prompt");
      return;
    }
    setCopied(true);
    onToast?.("Title frame prompt copied");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1800);
  }

  return (
    <button
      type="button"
      className={`btn xs study-title-frame ${className}`.trim()}
      id={id}
      title="Copy a deterministic title-frame study prompt (no paid LLM call)"
      onClick={(event) => void handleCopy(event)}
    >
      <DIcon name={copied ? "check" : "copy"} size={13} />
      {copied ? "Title frame copied" : "Study title frame"}
    </button>
  );
}
