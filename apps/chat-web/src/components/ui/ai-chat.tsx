import { AnimatePresence, motion } from "framer-motion";
import { ImagePlus, SendHorizontal, X } from "lucide-react";
import {
  FormEvent,
  PointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

export type AIChatThemeName =
  | "neon-blue"
  | "violet-noir"
  | "emerald-night"
  | "crimson-carbon"
  | "amber-obsidian"
  | "qickcash-dark";

export type AIChatLayoutName = "card" | "plain";

export type AIChatRole = "assistant" | "user";

export type AIChatMessage = {
  id: string | number;
  role: AIChatRole;
  text: string;
  timestamp?: string;
};

export type AIChatSubmitPayload = {
  text: string;
  file?: File | null;
};

export type AIChatThemeTokens = {
  title: string;
  subtitle: string;
  welcomeText: string;
  placeholder: string;
  accent: string;
  shellBg: string;
  shellBorder: string;
  shellGlow: string;
  headerBg: string;
  headerBorder: string;
  inputBg: string;
  inputBorder: string;
  inputFocusRing: string;
  sendButtonBg: string;
  sendButtonText: string;
  aiBubbleBg: string;
  aiBubbleText: string;
  userBubbleBg: string;
  userBubbleText: string;
  typingTint: string;
  particleTint: string;
};

export const AI_CHAT_THEMES: Record<AIChatThemeName, AIChatThemeTokens> = {
  "neon-blue": {
    title: "Support",
    subtitle: "",
    welcomeText: "",
    placeholder: "Message",
    accent: "#38bdf8",
    shellBg: "#070b16",
    shellBorder: "#1e2a44",
    shellGlow: "0 30px 82px rgba(56, 189, 248, 0.24)",
    headerBg: "#0b1630",
    headerBorder: "#1f3b66",
    inputBg: "#0a1325",
    inputBorder: "#1d3358",
    inputFocusRing: "rgba(56, 189, 248, 0.38)",
    sendButtonBg: "#0ea5e9",
    sendButtonText: "#f0f9ff",
    aiBubbleBg: "#214b8f",
    aiBubbleText: "#dbeafe",
    userBubbleBg: "#1d4ed8",
    userBubbleText: "#eff6ff",
    typingTint: "#7dd3fc",
    particleTint: "rgba(56, 189, 248, 0.18)",
  },
  "violet-noir": {
    title: "Support",
    subtitle: "",
    welcomeText: "",
    placeholder: "Message",
    accent: "#b794ff",
    shellBg: "#0c0913",
    shellBorder: "#2b1f3d",
    shellGlow: "0 30px 82px rgba(183, 148, 255, 0.25)",
    headerBg: "#171026",
    headerBorder: "#403063",
    inputBg: "#130f21",
    inputBorder: "#31254f",
    inputFocusRing: "rgba(167, 139, 250, 0.34)",
    sendButtonBg: "#8b5cf6",
    sendButtonText: "#f5f3ff",
    aiBubbleBg: "#4d2f78",
    aiBubbleText: "#ede9fe",
    userBubbleBg: "#6d28d9",
    userBubbleText: "#faf5ff",
    typingTint: "#c4b5fd",
    particleTint: "rgba(167, 139, 250, 0.18)",
  },
  "emerald-night": {
    title: "Support",
    subtitle: "",
    welcomeText: "",
    placeholder: "Message",
    accent: "#34d399",
    shellBg: "#050d0c",
    shellBorder: "#173a33",
    shellGlow: "0 28px 70px rgba(52, 211, 153, 0.15)",
    headerBg: "#0a1b18",
    headerBorder: "#1f4f45",
    inputBg: "#091714",
    inputBorder: "#1d463e",
    inputFocusRing: "rgba(52, 211, 153, 0.34)",
    sendButtonBg: "#059669",
    sendButtonText: "#ecfdf5",
    aiBubbleBg: "#1f4f45",
    aiBubbleText: "#d1fae5",
    userBubbleBg: "#047857",
    userBubbleText: "#ecfdf5",
    typingTint: "#6ee7b7",
    particleTint: "rgba(52, 211, 153, 0.17)",
  },
  "crimson-carbon": {
    title: "Support",
    subtitle: "",
    welcomeText: "",
    placeholder: "Message",
    accent: "#fb7185",
    shellBg: "#12090c",
    shellBorder: "#44202a",
    shellGlow: "0 28px 70px rgba(251, 113, 133, 0.14)",
    headerBg: "#1d0f14",
    headerBorder: "#5a2735",
    inputBg: "#180d12",
    inputBorder: "#4e2330",
    inputFocusRing: "rgba(251, 113, 133, 0.34)",
    sendButtonBg: "#be123c",
    sendButtonText: "#fff1f2",
    aiBubbleBg: "#5a2735",
    aiBubbleText: "#ffe4e6",
    userBubbleBg: "#9f1239",
    userBubbleText: "#fff1f2",
    typingTint: "#fda4af",
    particleTint: "rgba(251, 113, 133, 0.16)",
  },
  "amber-obsidian": {
    title: "Support",
    subtitle: "",
    welcomeText: "",
    placeholder: "Message",
    accent: "#fbbf24",
    shellBg: "#110d08",
    shellBorder: "#4b3820",
    shellGlow: "0 28px 70px rgba(251, 191, 36, 0.14)",
    headerBg: "#1b150d",
    headerBorder: "#6b4f24",
    inputBg: "#19130b",
    inputBorder: "#5d451d",
    inputFocusRing: "rgba(251, 191, 36, 0.34)",
    sendButtonBg: "#d97706",
    sendButtonText: "#fffbeb",
    aiBubbleBg: "#6b4f24",
    aiBubbleText: "#fef3c7",
    userBubbleBg: "#b45309",
    userBubbleText: "#fffbeb",
    typingTint: "#fcd34d",
    particleTint: "rgba(251, 191, 36, 0.16)",
  },
  "qickcash-dark": {
    title: "Support",
    subtitle: "",
    welcomeText: "",
    placeholder: "Message",
    accent: "#38E07A",
    shellBg: "#121714",
    shellBorder: "#2D3530",
    shellGlow: "0 18px 46px rgba(0, 0, 0, 0.28)",
    headerBg: "#1C2621",
    headerBorder: "#2D3530",
    inputBg: "#1C2621",
    inputBorder: "#3D5245",
    inputFocusRing: "rgba(56, 224, 122, 0.22)",
    sendButtonBg: "#38E07A",
    sendButtonText: "#121714",
    aiBubbleBg: "#29382E",
    aiBubbleText: "#FFFFFF",
    userBubbleBg: "#38E07A",
    userBubbleText: "#121714",
    typingTint: "#9EB8A8",
    particleTint: "rgba(56, 224, 122, 0.08)",
  },
};

export type AIChatCardProps = {
  messages: AIChatMessage[];
  onSend: (payload: AIChatSubmitPayload) => Promise<void> | void;
  isSending?: boolean;
  isTyping?: boolean;
  statusText?: string;
  errorText?: string;
  theme?: AIChatThemeName;
  tokensOverride?: Partial<AIChatThemeTokens>;
  title?: string;
  subtitle?: string;
  welcomeText?: string;
  placeholder?: string;
  sendLabel?: string;
  className?: string;
  avatar?: string;
  layout?: AIChatLayoutName;
  fitViewport?: boolean;
};

function typingDotsStyle(delayMs: number): Record<string, string | number> {
  return {
    animation: "pulse 1s infinite",
    animationDelay: `${delayMs}ms`,
  };
}

function getParentOrigin(): string {
  try {
    return document.referrer ? new URL(document.referrer).origin : "*";
  } catch {
    return "*";
  }
}

export function AIChatCard({
  messages,
  onSend,
  isSending = false,
  isTyping = false,
  statusText,
  errorText,
  theme = "neon-blue",
  tokensOverride,
  title,
  subtitle,
  welcomeText,
  placeholder,
  sendLabel,
  className,
  avatar = "🤖",
  layout = "card",
  fitViewport = true,
}: AIChatCardProps) {
  const [draft, setDraft] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const messageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const submitLockRef = useRef(false);
  const sending = isSending;
  const isPlainLayout = layout === "plain";
  const parentOrigin = useMemo(() => getParentOrigin(), []);

  const tokens = useMemo(
    () => ({ ...AI_CHAT_THEMES[theme], ...tokensOverride }),
    [theme, tokensOverride],
  );

  const resolvedTitle = title || tokens.title;
  const resolvedSubtitle = subtitle || tokens.subtitle;
  const resolvedWelcome = welcomeText || tokens.welcomeText;
  const resolvedPlaceholder = placeholder || tokens.placeholder;
  const resolvedSendLabel = sendLabel?.trim() || "Send";
  const isQickCashTheme = theme === "qickcash-dark";
  const displayMessages = useMemo(() => {
    if (!resolvedWelcome) {
      return messages;
    }

    return [
      {
        id: "__welcome__",
        role: "assistant" as const,
        text: resolvedWelcome,
      },
      ...messages,
    ];
  }, [messages, resolvedWelcome]);

  const clearSelectedFile = () => {
    setSelectedFile(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const scrollMessagesToEnd = (behavior: ScrollBehavior = "auto") => {
    const node = scrollRef.current;
    if (!node) return;
    node.scrollTo({
      top: node.scrollHeight,
      behavior,
    });
  };

  const focusMessageInput = () => {
    window.setTimeout(() => {
      messageInputRef.current?.focus({ preventScroll: true });
      scrollMessagesToEnd("auto");
    }, 0);
  };

  const notifyComposerFocus = () => {
    window.parent?.postMessage(
      {
        type: "webchat:composer-focus",
      },
      parentOrigin,
    );
    window.requestAnimationFrame(() => scrollMessagesToEnd("auto"));
    window.setTimeout(() => scrollMessagesToEnd("auto"), 80);
    window.setTimeout(() => scrollMessagesToEnd("auto"), 240);
  };

  const handleComposerPointerDown = (
    event: PointerEvent<HTMLInputElement>,
  ) => {
    notifyComposerFocus();

    if (document.activeElement === event.currentTarget) {
      return;
    }

    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
  };

  useEffect(() => {
    const frame = window.requestAnimationFrame(() =>
      scrollMessagesToEnd("smooth"),
    );
    const settleTimer = window.setTimeout(() => scrollMessagesToEnd("auto"), 180);
    const keyboardTimer = window.setTimeout(
      () => scrollMessagesToEnd("auto"),
      420,
    );

    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(settleTimer);
      window.clearTimeout(keyboardTimer);
    };
  }, [displayMessages.length, isTyping, selectedFile?.name]);

  useEffect(() => {
    const syncAfterViewportChange = () => {
      scrollMessagesToEnd("auto");
      window.setTimeout(() => scrollMessagesToEnd("auto"), 120);
    };
    const viewport = window.visualViewport;

    viewport?.addEventListener("resize", syncAfterViewportChange);
    viewport?.addEventListener("scroll", syncAfterViewportChange);
    window.addEventListener("resize", syncAfterViewportChange);

    return () => {
      viewport?.removeEventListener("resize", syncAfterViewportChange);
      viewport?.removeEventListener("scroll", syncAfterViewportChange);
      window.removeEventListener("resize", syncAfterViewportChange);
    };
  }, []);

  const openFilePicker = () => {
    if (!sending) {
      fileInputRef.current?.click();
    }
  };

  const canSubmit = Boolean(selectedFile) || draft.trim().length > 0;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitLockRef.current) return;
    const text = draft.trim();
    const file = selectedFile;
    if ((!text && !file) || sending) return;
    submitLockRef.current = true;
    const previousDraft = draft;
    const previousFile = file;
    setDraft("");
    clearSelectedFile();
    try {
      await onSend({ text, file });
    } catch {
      setDraft((currentDraft) => currentDraft || previousDraft);
      setSelectedFile((currentFile) => currentFile || previousFile);
    } finally {
      submitLockRef.current = false;
      focusMessageInput();
    }
  };

  return (
    <div
      ref={rootRef}
      className={`flex w-full min-h-0 flex-col overflow-hidden ${fitViewport ? "" : "h-full"} ${isPlainLayout ? "px-3 pb-2 pt-2" : "mx-auto max-w-[760px] p-2"} ${className || ""}`}
      style={{
        background: "transparent",
        height: fitViewport ? "var(--chat-viewport-height, 100dvh)" : "100%",
        maxHeight: fitViewport
          ? "var(--chat-viewport-height, 100dvh)"
          : "100%",
      }}
    >
      <section
        className={`relative flex min-h-0 flex-1 flex-col overflow-hidden ${isPlainLayout ? "" : "rounded-[24px] border"}`}
        style={{
          background: isPlainLayout ? "transparent" : tokens.shellBg,
          borderColor: isPlainLayout ? "transparent" : tokens.shellBorder,
          boxShadow: isPlainLayout ? "none" : tokens.shellGlow,
        }}
      >
        {!isPlainLayout ? (
          <>
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                background: `radial-gradient(circle at 15% -20%, ${tokens.particleTint}, transparent 55%)`,
              }}
            />
            <header
              className="relative border-b px-5 pb-4 pt-4"
              style={{
                background: `linear-gradient(120deg, ${tokens.headerBg}, ${tokens.shellBg})`,
                borderColor: tokens.headerBorder,
              }}
            >
              <div className="flex items-center gap-3.5">
                <div
                  className="flex h-11 w-11 items-center justify-center rounded-full border text-lg"
                  style={{
                    borderColor: `${tokens.accent}55`,
                    background: `${tokens.accent}22`,
                    boxShadow: `0 8px 24px ${tokens.accent}30`,
                  }}
                >
                  {avatar || "•"}
                </div>
                <div className="min-w-0 flex-1">
                  <h1 className="m-0 truncate text-[15px] font-semibold tracking-[0.01em] text-slate-100">
                    {resolvedTitle}
                  </h1>
                  {resolvedSubtitle ? (
                    <p className="m-0 mt-1 truncate text-xs text-slate-300">
                      {resolvedSubtitle}
                    </p>
                  ) : null}
                </div>
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{
                    background: tokens.accent,
                    boxShadow: `0 0 12px ${tokens.accent}`,
                  }}
                />
              </div>
              <div
                className="mt-4 h-px"
                style={{ background: `${tokens.headerBorder}aa` }}
              />
            </header>
          </>
        ) : null}

        <div
          className={`relative flex min-h-0 flex-1 flex-col ${isPlainLayout ? "gap-2" : "p-4"}`}
        >
          <div
            ref={scrollRef}
            className={`chat-scroll min-h-0 flex-1 overflow-y-auto border p-3.5 ${isQickCashTheme ? "rounded-[22px]" : "rounded-2xl"}`}
            style={{
              background: isQickCashTheme
                ? "linear-gradient(180deg, rgba(28, 38, 33, 0.96), rgba(18, 23, 20, 0.98))"
                : `${tokens.shellBg}e8`,
              borderColor: isQickCashTheme
                ? "#2D3530"
                : `${tokens.shellBorder}cc`,
              boxShadow: isQickCashTheme
                ? "inset 0 1px 0 rgba(255,255,255,0.03), 0 18px 36px rgba(0,0,0,0.18)"
                : `inset 0 1px 0 rgba(255,255,255,0.03)`,
              overflowAnchor: "none",
            }}
          >
            <AnimatePresence initial={false}>
              <div className="flex flex-col gap-3">
                {displayMessages.map((message) => {
                  const isUser = message.role === "user";
                  return (
                    <motion.div
                      key={message.id}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.16 }}
                      className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}
                    >
                      <div
                        className="inline-block max-w-[84%] rounded-[18px] px-3.5 py-2.5 text-sm leading-6"
                        style={{
                          background: isUser
                            ? isQickCashTheme
                              ? "linear-gradient(180deg, #38E07A, #32CB6E)"
                              : `linear-gradient(180deg, ${tokens.userBubbleBg}, ${tokens.userBubbleBg})`
                            : isQickCashTheme
                              ? "linear-gradient(180deg, #2D3A31, #29382E)"
                              : `linear-gradient(180deg, ${tokens.aiBubbleBg}, ${tokens.aiBubbleBg})`,
                          color: isUser
                            ? tokens.userBubbleText
                            : tokens.aiBubbleText,
                          borderBottomRightRadius: isUser ? 6 : 18,
                          borderBottomLeftRadius: isUser ? 18 : 6,
                          border: `1px solid ${
                            isUser
                              ? isQickCashTheme
                                ? "#2FC866"
                                : tokens.inputBorder
                              : isQickCashTheme
                                ? "#3D5245"
                                : tokens.inputBorder
                          }`,
                          boxShadow: isUser
                            ? isQickCashTheme
                              ? "0 12px 28px rgba(56,224,122,0.18), inset 0 1px 0 rgba(255,255,255,0.14)"
                              : `0 12px 26px rgba(2,6,23,0.32), 0 0 0 1px ${tokens.userBubbleBg}55, inset 0 1px 0 rgba(255,255,255,0.04)`
                            : isQickCashTheme
                              ? "0 12px 26px rgba(2,6,23,0.22), inset 0 1px 0 rgba(255,255,255,0.04)"
                              : `0 12px 26px rgba(2,6,23,0.32), 0 0 0 1px ${tokens.accent}40, inset 0 1px 0 rgba(255,255,255,0.04)`,
                        }}
                      >
                        <div className="whitespace-pre-wrap break-words">
                          {message.text}
                        </div>
                      </div>
                      {message.timestamp ? (
                        <span className="mt-1 px-1 text-[10px] text-slate-400">
                          {message.timestamp}
                        </span>
                      ) : null}
                    </motion.div>
                  );
                })}
              </div>
            </AnimatePresence>

            {isTyping ? (
              <div
                className="mt-2 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs"
                style={{
                  color: tokens.typingTint,
                  borderColor: `${tokens.typingTint}4d`,
                }}
              >
                <span className="inline-flex gap-1">
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-current"
                    style={typingDotsStyle(0)}
                  />
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-current"
                    style={typingDotsStyle(120)}
                  />
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-current"
                    style={typingDotsStyle(240)}
                  />
                </span>
              </div>
            ) : null}
          </div>
          <div
            className={`flex shrink-0 flex-col gap-1 ${isPlainLayout ? "" : "mt-2"}`}
          >
            <p
              className={`m-0 min-h-4 px-1 text-[11px] ${errorText ? "text-rose-400" : "text-slate-400"}`}
            >
              {errorText || statusText || ""}
            </p>
            <form
              onSubmit={submit}
              autoComplete="off"
              data-1p-ignore="true"
              data-form-type="other"
              data-lpignore="true"
              className={`border p-1.5 ${isQickCashTheme ? "rounded-[24px]" : "rounded-[18px]"}`}
              style={{
                background: isQickCashTheme
                  ? "linear-gradient(180deg, #1C2621, #18211D)"
                  : tokens.inputBg,
                borderColor: isQickCashTheme ? "#2D3530" : tokens.inputBorder,
                boxShadow: isQickCashTheme
                  ? "0 14px 34px rgba(0, 0, 0, 0.2), inset 0 1px 0 rgba(255,255,255,0.02)"
                  : `0 10px 24px rgba(2, 6, 23, 0.28), 0 0 0 1px ${tokens.inputBorder}88`,
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(event) => {
                  const nextFile = event.target.files?.[0] || null;
                  setSelectedFile(nextFile);
                }}
              />
              {selectedFile ? (
                <div
                  className={`mb-2 flex items-center justify-between gap-2 border px-3 py-2 text-xs ${isQickCashTheme ? "rounded-[18px]" : "rounded-[12px]"}`}
                  style={{
                    borderColor: isQickCashTheme
                      ? "#2D3530"
                      : `${tokens.inputBorder}cc`,
                    background: isQickCashTheme
                      ? "#121714"
                      : `${tokens.shellBg}bf`,
                    color: isQickCashTheme ? "#d7fbe5" : "#dbeafe",
                  }}
                >
                  <div className="inline-flex min-w-0 items-center gap-2">
                    <ImagePlus size={14} className="shrink-0" />
                    <span className="truncate">{selectedFile.name}</span>
                  </div>
                  <button
                    type="button"
                    onClick={clearSelectedFile}
                    disabled={sending}
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition hover:brightness-[1.08] disabled:cursor-not-allowed disabled:opacity-60"
                    aria-label="Remove photo"
                    style={{
                      border: `1px solid ${
                        isQickCashTheme ? "#3D5245" : tokens.inputBorder
                      }`,
                      background: isQickCashTheme
                        ? "#1C2621"
                        : `${tokens.inputBg}dd`,
                    }}
                  >
                    <X size={12} />
                  </button>
                </div>
              ) : null}
              <div
                className={`flex items-center gap-1.5 border p-1.5 ${isQickCashTheme ? "rounded-[22px]" : "rounded-[14px]"}`}
                style={{
                  borderColor: isQickCashTheme
                    ? "#2D3530"
                    : `${tokens.inputBorder}cc`,
                  background: isQickCashTheme ? "#121714" : "transparent",
                }}
              >
                <button
                  type="button"
                  onClick={openFilePicker}
                  disabled={sending}
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition hover:brightness-[1.04] disabled:cursor-not-allowed disabled:opacity-60"
                  aria-label="Attach photo"
                  title="Attach photo"
                  style={{
                    background: isQickCashTheme
                      ? "#121714"
                      : `${tokens.shellBg}f2`,
                    color: isQickCashTheme ? "#d7fbe5" : "#e2e8f0",
                    border: `1px solid ${
                      isQickCashTheme ? "#2D3530" : `${tokens.inputBorder}d9`
                    }`,
                  }}
                >
                  <ImagePlus size={16} />
                </button>
                <input
                  ref={messageInputRef}
                  type="text"
                  name="webchat-message"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder={resolvedPlaceholder}
                  autoCapitalize="sentences"
                  autoComplete="off"
                  autoCorrect="off"
                  data-1p-ignore="true"
                  data-form-type="other"
                  data-lpignore="true"
                  data-webchat-composer="true"
                  enterKeyHint="send"
                  inputMode="text"
                  aria-autocomplete="none"
                  spellCheck={false}
                  onPointerDown={handleComposerPointerDown}
                  onFocus={notifyComposerFocus}
                  className="h-10 min-w-0 flex-1 appearance-none rounded-xl border px-3 text-[16px] text-white outline-none placeholder:text-[#9EB8A8]"
                  style={{
                    background: isQickCashTheme
                      ? "#121714"
                      : `${tokens.shellBg}f2`,
                    borderColor: isQickCashTheme
                      ? "#2D3530"
                      : `${tokens.inputBorder}d9`,
                    color: isQickCashTheme ? "#FFFFFF" : "#e2e8f0",
                    boxShadow: `0 0 0 0 ${tokens.inputFocusRing}`,
                  }}
                />
                <button
                  type="submit"
                  disabled={sending || !canSubmit}
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition hover:brightness-[1.02] disabled:cursor-not-allowed disabled:opacity-60"
                  aria-label={resolvedSendLabel}
                  title={resolvedSendLabel}
                  style={{
                    background: isQickCashTheme
                      ? "#38E07A"
                      : `linear-gradient(180deg, ${tokens.sendButtonBg}, ${tokens.sendButtonBg})`,
                    color: tokens.sendButtonText,
                    boxShadow: isQickCashTheme
                      ? "none"
                      : `0 12px 24px ${tokens.sendButtonBg}66`,
                    border: `1px solid ${
                      isQickCashTheme ? "#38E07A" : tokens.sendButtonBg
                    }`,
                  }}
                >
                  <SendHorizontal size={17} />
                </button>
              </div>
            </form>
          </div>
        </div>
      </section>
    </div>
  );
}
