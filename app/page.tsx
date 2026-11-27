"use client";

import { useState, useRef, useEffect, type ChangeEvent, type ReactNode } from "react";
import { createLiveVoice, type LiveVoice } from "./live-voice";

type Message = {
  role: "user" | "assistant";
  text: string;
  image?: string; // ছবি (data URL)
  images?: string[]; // লোগোর একাধিক ডিজাইন (বেছে নেওয়ার জন্য)
};

type Chat = {
  id: number;
  title: string;
  messages: Message[];
};

type VoicePhase = "idle" | "listening" | "thinking" | "speaking";

type SpeechRecognitionInstance = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((event: any) => void) | null;
  onerror: ((event: any) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

// ম্যানুয়াল ছবি এডিটরের সেটিংস
type EditorState = {
  brightness: number;
  contrast: number;
  saturate: number;
  grayscale: number;
  sepia: number;
  blur: number;
  rotation: number;
  flipH: boolean;
  flipV: boolean;
  crop: string;
  text: string;
  textColor: string;
  textSize: number;
  textPos: "top" | "center" | "bottom";
};

type NumericEditorKey =
  | "brightness"
  | "contrast"
  | "saturate"
  | "grayscale"
  | "sepia"
  | "blur"
  | "textSize";

const DEFAULT_EDITOR: EditorState = {
  brightness: 100,
  contrast: 100,
  saturate: 100,
  grayscale: 0,
  sepia: 0,
  blur: 0,
  rotation: 0,
  flipH: false,
  flipV: false,
  crop: "original",
  text: "",
  textColor: "#ffffff",
  textSize: 8,
  textPos: "bottom",
};

const CROP_RATIOS: Record<string, number | null> = {
  original: null,
  "1:1": 1,
  "4:3": 4 / 3,
  "3:4": 3 / 4,
  "16:9": 16 / 9,
  "9:16": 9 / 16,
};

// এডিটরে ছবির সর্বোচ্চ দৈর্ঘ্য/প্রস্থ (পিক্সেল)
const EDITOR_MAX_SIZE = 1600;

// কতবার চুপ থাকলে Voice AI বন্ধ হবে
const MAX_SILENCE_RETRIES = 60;

// ছবির সর্বোচ্চ সাইজ (MB)
const MAX_IMAGE_MB = 8;

// হিস্টরি সেভের কী ও সীমা
const HISTORY_KEY = "bd-ai-chats-v1";
const MAX_SAVED_CHATS = 50;

// ===== অটো ইমেজ জেনারেটর: মেসেজ দেখে বোঝা ইউজার ছবি বানাতে চাইছে কিনা =====
const IMAGE_NOUN_RE =
  /(ছবি|চিত্র|লোগো|ইমেজ|পোস্টার|ওয়ালপেপার|ব্যানার|আইকন|logo|image|picture|photo|poster|wallpaper|banner|icon|artwork|illustration|\bpic\b)/i;

const IMAGE_VERB_RE =
  /(আঁক|আঁকো|আঁকা|বানাও|বানিয়ে|বানাই|তৈরি|তৈরী|দাও|দেও|দে\b|জেনারেট|চাই|generate|create|make|draw|design|dau|deo|banao|banai|ako|aki|chai)/i;

// "কিভাবে" ধরনের প্রশ্ন বা কোডের অনুরোধ হলে ছবি বানানো হবে না
const IMAGE_SKIP_RE =
  /(কিভাবে|কীভাবে|কি করে|কেমন করে|কোড|code|how to|how do|kivabe|kibhabe|api|বাটন|button|ফিচার|feature)/i;

// "/image ..." বা "ছবি: ..." লিখলে সরাসরি ছবি বানানো হবে
const IMAGE_FORCE_RE = /^\s*(\/image|\/img|image:|ছবি:)\s*/i;

function isImageGenerationRequest(text: string): boolean {
  if (IMAGE_FORCE_RE.test(text)) return true;
  if (IMAGE_SKIP_RE.test(text)) return false;
  return IMAGE_NOUN_RE.test(text) && IMAGE_VERB_RE.test(text);
}

// লোগোর নিচে নামের লেখা কোড দিয়ে বসানো।
// ছবির মডেল লেখা ঠিকমতো আঁকতে পারে না (বাংলা তো প্রায় পারেই না),
// তাই ইউজার যে হরফে লিখেছে (বাংলা / English / Banglish) সেই লেখাই আসল ফন্টে বসে।
async function addLogoText(imageSrc: string, text: string): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("ছবি লোড হয়নি"));
    el.src = imageSrc;
  });

  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;

  const ctx = canvas.getContext("2d");
  if (!ctx) return imageSrc;

  ctx.drawImage(img, 0, 0);

  const W = canvas.width;
  const H = canvas.height;

  const fontStack =
    '"Noto Sans Bengali", "Nirmala UI", "Kalpurush", "Segoe UI", Arial, sans-serif';

  // লেখা ছবির প্রস্থের ৭০%-এর মধ্যে আঁটানো
  const maxTextWidth = W * 0.7;
  let size = Math.round(H * 0.075);

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `bold ${size}px ${fontStack}`;

  while (ctx.measureText(text).width > maxTextWidth && size > 14) {
    size -= 2;
    ctx.font = `bold ${size}px ${fontStack}`;
  }

  const textWidth = ctx.measureText(text).width;
  const padX = size * 0.9;
  const padY = size * 0.55;
  const boxW = textWidth + padX * 2;
  const boxH = size + padY * 2;
  const boxX = (W - boxW) / 2;
  const boxY = H * 0.86 - boxH / 2;
  const radius = boxH / 2;

  // গোল-কোণা নেভি প্লেট
  ctx.beginPath();
  ctx.moveTo(boxX + radius, boxY);
  ctx.lineTo(boxX + boxW - radius, boxY);
  ctx.arcTo(boxX + boxW, boxY, boxX + boxW, boxY + radius, radius);
  ctx.arcTo(boxX + boxW, boxY + boxH, boxX + boxW - radius, boxY + boxH, radius);
  ctx.lineTo(boxX + radius, boxY + boxH);
  ctx.arcTo(boxX, boxY + boxH, boxX, boxY + boxH - radius, radius);
  ctx.arcTo(boxX, boxY, boxX + radius, boxY, radius);
  ctx.closePath();

  const gradient = ctx.createLinearGradient(0, boxY, 0, boxY + boxH);
  gradient.addColorStop(0, "#12306b");
  gradient.addColorStop(1, "#061633");
  ctx.fillStyle = gradient;
  ctx.fill();

  ctx.lineWidth = Math.max(2, size / 22);
  ctx.strokeStyle = "#d9b45a";
  ctx.stroke();

  // নামের লেখা
  ctx.fillStyle = "#ffffff";
  ctx.fillText(text, W / 2, boxY + boxH / 2 + size * 0.04);

  return canvas.toDataURL("image/png");
}

function isSvgImage(src: string): boolean {
  return src.startsWith("data:image/svg+xml");
}

// SVG ছবিকে PNG-তে রূপান্তর (ডাউনলোড ও এডিটের জন্য)
async function svgToPng(src: string, size = 1024): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("ছবি লোড হয়নি"));
    el.src = src;
  });

  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;

  const ctx = canvas.getContext("2d");
  if (!ctx) return src;

  ctx.drawImage(img, 0, 0, size, size);
  return canvas.toDataURL("image/png");
}

function triggerDownload(href: string, name: string) {
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function downloadImage(src: string, kind: "png" | "svg" = "png") {
  try {
    if (isSvgImage(src)) {
      if (kind === "svg") {
        triggerDownload(src, "bd-ai-logo.svg");
      } else {
        triggerDownload(await svgToPng(src), "bd-ai-logo.png");
      }
    } else {
      triggerDownload(src, "bd-ai-image.png");
    }
  } catch {
    // ডাউনলোড ব্যর্থ হলে চুপচাপ বাদ
  }
}

// মেসেজের লেখা দেখানো: ``` কোড ব্লক আলাদা বক্সে, বাকিটা সাধারণ লেখা
function renderMessageText(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const re = /```([\w+-]*)\n?([\s\S]*?)(?:```|$)/g;
  let last = 0;
  let key = 0;
  let m: RegExpExecArray | null;

  while ((m = re.exec(text)) !== null) {
    if (m.index > last) {
      parts.push(
        <p key={key++} className="whitespace-pre-wrap break-words">
          {text.slice(last, m.index)}
        </p>
      );
    }

    const lang = m[1] || "code";
    const code = m[2];

    parts.push(
      <div
        key={key++}
        className="my-3 overflow-hidden rounded-xl border border-gray-700 bg-[#0d0d0d]"
      >
        <div className="flex items-center justify-between bg-[#1a1a1a] px-3 py-1.5 text-xs text-gray-400">
          <span>{lang}</span>
          <button
            onClick={() => {
              void navigator.clipboard?.writeText(code);
            }}
            className="rounded px-2 py-0.5 hover:bg-gray-700 hover:text-white"
          >
            📋 কপি
          </button>
        </div>
        <pre className="overflow-x-auto p-3 text-sm leading-relaxed">
          <code>{code}</code>
        </pre>
      </div>
    );

    last = m.index + m[0].length;
  }

  if (last < text.length) {
    parts.push(
      <p key={key++} className="whitespace-pre-wrap break-words">
        {text.slice(last)}
      </p>
    );
  }

  return parts;
}

export default function Home() {
  const [message, setMessage] = useState("");
  const [chats, setChats] = useState<Chat[]>([]);
  const [activeChat, setActiveChat] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // ছবি এডিট
  const [fileName, setFileName] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState("");
  const [editingImage, setEditingImage] = useState(false);

  // অটো ইমেজ জেনারেটর (লেখা থেকে ছবি তৈরি)
  const [generatingImage, setGeneratingImage] = useState(false);

  // ম্যানুয়াল এডিটর
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorReady, setEditorReady] = useState(false);
  const [ed, setEd] = useState<EditorState>(DEFAULT_EDITOR);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const editorImgRef = useRef<HTMLImageElement | null>(null);

  // পুরোনো ভয়েস টাইপিং
  const [isListening, setIsListening] = useState(false);
  const [speechLang, setSpeechLang] = useState("bn-BD");

  const speechLanguages = [
    { code: "bn-BD", name: "বাংলা" },
    { code: "bn-IN", name: "বাংলা (ভারত)" },
    { code: "en-US", name: "English" },
    { code: "hi-IN", name: "हिन्दी" },
    { code: "ur-PK", name: "اردو" },
    { code: "ar-SA", name: "العربية" },
    { code: "es-ES", name: "Español" },
    { code: "fr-FR", name: "Français" },
    { code: "de-DE", name: "Deutsch" },
    { code: "pt-BR", name: "Português" },
    { code: "ru-RU", name: "Русский" },
    { code: "zh-CN", name: "中文" },
    { code: "ja-JP", name: "日本語" },
    { code: "ko-KR", name: "한국어" },
    { code: "it-IT", name: "Italiano" },
    { code: "tr-TR", name: "Türkçe" },
    { code: "id-ID", name: "Bahasa Indonesia" },
    { code: "ms-MY", name: "Bahasa Melayu" },
    { code: "th-TH", name: "ไทย" },
    { code: "vi-VN", name: "Tiếng Việt" },
    { code: "nl-NL", name: "Nederlands" },
    { code: "pl-PL", name: "Polski" },
    { code: "fa-IR", name: "فارسی" },
    { code: "he-IL", name: "עברית" },
    { code: "ta-IN", name: "தமிழ்" },
    { code: "te-IN", name: "తెలుగు" },
    { code: "ne-NP", name: "नेपाली" },
    { code: "si-LK", name: "සිංහල" },
    { code: "uk-UA", name: "Українська" },
    { code: "sv-SE", name: "Svenska" },
    { code: "da-DK", name: "Dansk" },
    { code: "fi-FI", name: "Suomi" },
    { code: "el-GR", name: "Ελληνικά" },
    { code: "sw-KE", name: "Kiswahili" },
  ];

  // নতুন Voice AI (রিয়েল-টাইম কথোপকথন)
  const [voiceMode, setVoiceMode] = useState(false);
  const [voicePhase, setVoicePhase] = useState<VoicePhase>("idle");
  // ব্যবহারকারী যা বলছে তা লাইভ দেখানোর জন্য
  const [liveText, setLiveText] = useState("");
  // AI যা বলছে তা লাইভ দেখানোর জন্য
  const [voiceReply, setVoiceReply] = useState("");

  // AI এর কণ্ঠ: মেয়ে বা ছেলে
  const [voiceGender, setVoiceGender] = useState<"female" | "male">("female");
  const voiceGenderRef = useRef<"female" | "male">("female");

  const voiceStatusText: Record<VoicePhase, string> = {
    idle: "বন্ধ",
    listening: "শুনছি... বলো",
    thinking: "ভাবছি...",
    speaking: "বলছি... (থামাতে ট্যাপ করো)",
  };

  const fileRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const voiceRecognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  // উত্তর স্ট্রিম বন্ধ করার জন্য
  const abortRef = useRef<AbortController | null>(null);
  const stoppedRef = useRef(false);

  // Gemini Live (সরাসরি অডিও স্ট্রিম) এর কন্ট্রোলার
  const liveRef = useRef<LiveVoice | null>(null);

  // Voice loop-এর জন্য ref (যাতে পুরোনো state-এর সমস্যা না হয়)
  const voiceModeRef = useRef(false);
  const turnBusyRef = useRef(false);
  const silenceCountRef = useRef(0);
  const speakTokenRef = useRef(0);
  const chatsRef = useRef<Chat[]>([]);
  const activeChatRef = useRef<number | null>(null);
  const speechLangRef = useRef("bn-BD");

  // বাংলা শনাক্তকরণের সমস্যা বোঝার জন্য
  const lastSpeechErrorRef = useRef("");
  const bnFallbackTriedRef = useRef(false);

  // Gemini ভয়েস চালানোর জন্য অডিও রেফ
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioSourceRef = useRef<AudioBufferSourceNode | null>(null);

  const currentChat = chats.find((chat) => chat.id === activeChat);
  const lastMessage = currentChat?.messages[currentChat.messages.length - 1];
  // উত্তরের প্রথম শব্দ আসার আগ পর্যন্ত ডট অ্যানিমেশন
  const showDots = loading && (!lastMessage || lastMessage.role === "user");

  // state -> ref সিঙ্ক
  useEffect(() => {
    chatsRef.current = chats;
  }, [chats]);

  // ===== হিস্টরি সেভ (ব্রাউজারে) =====
  const [historyLoaded, setHistoryLoaded] = useState(false);

  // পেজ খুললে আগের চ্যাট ফিরিয়ে আনা
  useEffect(() => {
    try {
      const saved = localStorage.getItem(HISTORY_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setChats(parsed as Chat[]);
        }
      }
    } catch (e) {
      console.warn("হিস্টরি লোড করা যায়নি:", e);
    }
    setHistoryLoaded(true);
  }, []);

  // চ্যাট বদলালেই সেভ করা (খালি চ্যাট বাদ)। উত্তর আসার সময় বারবার সেভ না করে শেষে করা হয়।
  useEffect(() => {
    if (!historyLoaded || loading) return;

    // লোগোর একাধিক ডিজাইন (images) সেভ করা হয় না, শুধু নির্বাচিত ছবিটা থাকে
    const list = chats
      .filter((chat) => chat.messages.length > 0)
      .slice(0, MAX_SAVED_CHATS)
      .map((chat) => ({
        ...chat,
        messages: chat.messages.map((m) => ({ ...m, images: undefined })),
      }));

    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
    } catch {
      // জায়গা শেষ হলে ছবি বাদ দিয়ে শুধু লেখা সেভ হবে
      try {
        const withoutImages = list.map((chat) => ({
          ...chat,
          messages: chat.messages.map((m) => ({ role: m.role, text: m.text })),
        }));
        localStorage.setItem(HISTORY_KEY, JSON.stringify(withoutImages));
      } catch (e) {
        console.warn("হিস্টরি সেভ করা যায়নি:", e);
      }
    }
  }, [chats, historyLoaded, loading]);

  useEffect(() => {
    activeChatRef.current = activeChat;
  }, [activeChat]);

  useEffect(() => {
    speechLangRef.current = speechLang;
  }, [speechLang]);

  useEffect(() => {
    voiceGenderRef.current = voiceGender;
  }, [voiceGender]);

  // নতুন লেখা এলে নিচে স্ক্রল (উত্তর আসার সময় ঝাঁকুনি এড়াতে সরাসরি)
  useEffect(() => {
    bottomRef.current?.scrollIntoView({
      behavior: loading ? "auto" : "smooth",
    });
  }, [chats, loading]);

  // লম্বা প্রশ্ন লিখলে বক্স নিজে বড় হবে
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 240) + "px";
  }, [message]);

  // এডিটরের যেকোনো পরিবর্তনে ছবি আবার আঁকা
  useEffect(() => {
    if (editorOpen && editorReady) {
      renderEditorCanvas();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editorOpen, editorReady, ed]);

  // ব্রাউজারের ভয়েস লিস্ট আগে থেকে লোড করা (ফলব্যাকের জন্য)
  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.getVoices();
    const handler = () => {
      window.speechSynthesis.getVoices();
    };
    window.speechSynthesis.addEventListener("voiceschanged", handler);
    return () => {
      window.speechSynthesis.removeEventListener("voiceschanged", handler);
    };
  }, []);

  useEffect(() => {
    return () => {
      liveRef.current?.stop();
      voiceModeRef.current = false;
      speakTokenRef.current++;
      abortRef.current?.abort();
      recognitionRef.current?.stop();
      voiceRecognitionRef.current?.stop();
      stopAllSpeech();
      audioCtxRef.current?.close().catch(() => {});
      audioCtxRef.current = null;
    };
  }, []);

  // AI-কে জানানো: ব্যবহারকারী এখন কোন ভাষা নির্বাচন করেছে
  function currentLanguageHint(): string {
    const found = speechLanguages.find(
      (item) => item.code === speechLangRef.current
    );
    return found ? found.name : "Auto";
  }

  // =====================================
  // ছবি আপলোড
  // =====================================

  function clearFile() {
    setFileName("");
    setImageFile(null);
    setFilePreview("");
    if (fileRef.current) {
      fileRef.current.value = "";
    }
  }

  function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      setError("এখন শুধু ছবি আপলোড করা যাবে।");
      clearFile();
      return;
    }

    if (file.size > MAX_IMAGE_MB * 1024 * 1024) {
      setError(`ছবির সাইজ ${MAX_IMAGE_MB}MB-এর বেশি হওয়া যাবে না।`);
      clearFile();
      return;
    }

    const reader = new FileReader();
    reader.onload = () => setFilePreview(String(reader.result));
    reader.readAsDataURL(file);

    setImageFile(file);
    setFileName(file.name);
    setError("");
  }

  // চ্যাটে মেসেজ যোগ করা (চ্যাট না থাকলে নতুন বানায়)
  function appendMessage(chatId: number, msg: Message) {
    setChats((old) => {
      const updated = [...old];

      if (!updated.some((chat) => chat.id === chatId)) {
        updated.unshift({
          id: chatId,
          title: (msg.text || "ছবি এডিট").slice(0, 25),
          messages: [],
        });
      }

      return updated.map((chat) =>
        chat.id === chatId
          ? {
              ...chat,
              title:
                chat.messages.length === 0
                  ? (msg.text || "ছবি এডিট").slice(0, 25)
                  : chat.title,
              messages: [...chat.messages, msg],
            }
          : chat
      );
    });
  }

  // লোগোর ডিজাইন বদলানো (থাম্বনেইলে ক্লিক করলে)
  function selectVariant(chatId: number, msgIndex: number, image: string) {
    setChats((old) =>
      old.map((chat) =>
        chat.id !== chatId
          ? chat
          : {
              ...chat,
              messages: chat.messages.map((m, i) =>
                i === msgIndex ? { ...m, image } : m
              ),
            }
      )
    );
  }

  // স্ট্রিমে আসা উত্তর শেষ AI মেসেজে বসানো (না থাকলে নতুন মেসেজ বানায়)
  function setAssistantText(chatId: number, text: string) {
    setChats((old) =>
      old.map((chat) => {
        if (chat.id !== chatId) return chat;

        const msgs = [...chat.messages];
        const last = msgs[msgs.length - 1];

        if (last && last.role === "assistant") {
          msgs[msgs.length - 1] = { ...last, text };
        } else {
          msgs.push({ role: "assistant", text });
        }

        return { ...chat, messages: msgs };
      })
    );
  }

  // =====================================
  // AI দিয়ে ছবি এডিট (Gemini; বিলিং/কোটা লাগতে পারে)
  // =====================================

  async function editImageWithAI(prompt: string) {
    if (!imageFile) return;

    const file = imageFile;
    const original = filePreview;

    const chatId = activeChatRef.current ?? Date.now();
    activeChatRef.current = chatId;

    setError("");
    setLoading(true);
    setEditingImage(true);

    appendMessage(chatId, { role: "user", text: prompt, image: original });
    setActiveChat(chatId);
    clearFile();

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120000);

    try {
      const formData = new FormData();
      formData.append("image", file);
      formData.append("prompt", prompt);

      const response = await fetch("/api/edit-image", {
        method: "POST",
        body: formData,
        signal: controller.signal,
      });

      const data = await response.json().catch(() => null);

      if (!response.ok || !data?.image) {
        throw new Error(
          data?.error || `ছবি এডিট করা যায়নি। (সার্ভার কোড: ${response.status})`
        );
      }

      appendMessage(chatId, {
        role: "assistant",
        text: data.text || "এই নাও তোমার এডিট করা ছবি।",
        image: data.image,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.name === "AbortError"
            ? "ছবি এডিটে অনেক সময় লাগছে। আবার চেষ্টা করো।"
            : err.message
          : "ছবি এডিটে সমস্যা হয়েছে।"
      );
    } finally {
      clearTimeout(timeout);
      setLoading(false);
      setEditingImage(false);
    }
  }

  // =====================================
  // অটো ইমেজ জেনারেটর: লেখা থেকে নতুন ছবি তৈরি
  // =====================================

  async function generateImageFromText(rawPrompt: string) {
    // "/image" বা "ছবি:" প্রিফিক্স থাকলে বাদ দিয়ে আসল বর্ণনা নেওয়া
    const prompt = rawPrompt.replace(IMAGE_FORCE_RE, "").trim() || rawPrompt;

    const chatId = activeChatRef.current ?? Date.now();
    activeChatRef.current = chatId;

    setError("");
    setLoading(true);
    setGeneratingImage(true);

    appendMessage(chatId, { role: "user", text: rawPrompt });
    setActiveChat(chatId);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120000);

    try {
      const response = await fetch("/api/generate-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
        signal: controller.signal,
      });

      const data = await response.json().catch(() => null);

      if (!response.ok || !data?.image) {
        throw new Error(
          data?.error ||
            `ছবি তৈরি করা যায়নি। (সার্ভার কোড: ${response.status})`
        );
      }

      // লোগো হলে ইউজারের হরফে নামের লেখা ছবির নিচে বসানো
      let finalImage: string = data.image;

      if (data.logoText) {
        try {
          finalImage = await addLogoText(data.image, String(data.logoText));
        } catch {
          finalImage = data.image;
        }
      }

      const variants: string[] =
        Array.isArray(data.images) && data.images.length > 1 ? data.images : [];

      appendMessage(chatId, {
        role: "assistant",
        text:
          data.text ||
          (variants.length > 1
            ? `এই নাও তোমার লোগোর ${variants.length}টি ডিজাইন। নিচ থেকে পছন্দেরটা বেছে নাও। 🎨`
            : "এই নাও তোমার তৈরি করা ছবি। 🎨"),
        image: finalImage,
        images: variants.length > 1 ? variants : undefined,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.name === "AbortError"
            ? "ছবি তৈরিতে অনেক সময় লাগছে। আবার চেষ্টা করো।"
            : err.message
          : "ছবি তৈরিতে সমস্যা হয়েছে।"
      );
    } finally {
      clearTimeout(timeout);
      setLoading(false);
      setGeneratingImage(false);
    }
  }

  // এডিট করা ছবিটাকেই আবার এডিটের জন্য নেওয়া
  async function useAsInput(dataUrl: string) {
    try {
      const src = isSvgImage(dataUrl) ? await svgToPng(dataUrl) : dataUrl;
      const blob = await (await fetch(src)).blob();
      const file = new File([blob], "edited-image.png", {
        type: blob.type || "image/png",
      });

      setImageFile(file);
      setFilePreview(src);
      setFileName(file.name);
      setError("");
    } catch {
      setError("ছবিটি আবার লোড করা যায়নি।");
    }
  }

  // =====================================
  // ম্যানুয়াল ছবি এডিটর (ফ্রি, ব্রাউজারেই চলে)
  // =====================================

  function openEditor() {
    if (!filePreview) return;

    setEd(DEFAULT_EDITOR);
    setEditorReady(false);

    const img = new Image();
    img.onload = () => {
      editorImgRef.current = img;
      setEditorReady(true);
    };
    img.src = filePreview;

    setEditorOpen(true);
  }

  function closeEditor() {
    setEditorOpen(false);
    setEditorReady(false);
  }

  function renderEditorCanvas() {
    const canvas = canvasRef.current;
    const img = editorImgRef.current;
    if (!canvas || !img) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // ক্রপ: মাঝখান থেকে কাটা
    let sw = img.naturalWidth;
    let sh = img.naturalHeight;
    let sx = 0;
    let sy = 0;

    const ratio = CROP_RATIOS[ed.crop];
    if (ratio) {
      if (sw / sh > ratio) {
        const newWidth = sh * ratio;
        sx = (sw - newWidth) / 2;
        sw = newWidth;
      } else {
        const newHeight = sw / ratio;
        sy = (sh - newHeight) / 2;
        sh = newHeight;
      }
    }

    const scale = Math.min(1, EDITOR_MAX_SIZE / Math.max(sw, sh));
    const dw = Math.round(sw * scale);
    const dh = Math.round(sh * scale);

    const rotated = ed.rotation % 180 !== 0;
    canvas.width = rotated ? dh : dw;
    canvas.height = rotated ? dw : dh;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // ছবি + ফিল্টার + ঘোরানো + উল্টানো
    ctx.save();
    ctx.filter =
      `brightness(${ed.brightness}%) contrast(${ed.contrast}%) ` +
      `saturate(${ed.saturate}%) grayscale(${ed.grayscale}%) ` +
      `sepia(${ed.sepia}%) blur(${ed.blur}px)`;
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((ed.rotation * Math.PI) / 180);
    ctx.scale(ed.flipH ? -1 : 1, ed.flipV ? -1 : 1);
    ctx.drawImage(img, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();

    // ছবির ওপর লেখা
    const text = ed.text.trim();
    if (text) {
      ctx.filter = "none";

      const fontSize = Math.max(10, Math.round((canvas.width * ed.textSize) / 100));
      ctx.font = `bold ${fontSize}px sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineJoin = "round";
      ctx.lineWidth = Math.max(2, fontSize / 7);
      ctx.strokeStyle = "rgba(0,0,0,0.75)";
      ctx.fillStyle = ed.textColor;

      const x = canvas.width / 2;
      const y =
        ed.textPos === "top"
          ? fontSize
          : ed.textPos === "center"
          ? canvas.height / 2
          : canvas.height - fontSize;

      const maxWidth = canvas.width * 0.95;
      ctx.strokeText(text, x, y, maxWidth);
      ctx.fillText(text, x, y, maxWidth);
    }
  }

  function applyEditor() {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const result = canvas.toDataURL("image/png");
    const original = filePreview;

    const chatId = activeChatRef.current ?? Date.now();
    activeChatRef.current = chatId;

    appendMessage(chatId, {
      role: "user",
      text: "🛠️ ম্যানুয়াল এডিট",
      image: original,
    });
    appendMessage(chatId, {
      role: "assistant",
      text: "এই নাও তোমার এডিট করা ছবি।",
      image: result,
    });

    setActiveChat(chatId);
    clearFile();
    closeEditor();
  }

  function renderSlider(
    label: string,
    key: NumericEditorKey,
    min: number,
    max: number,
    unit = "%"
  ) {
    return (
      <label className="block text-sm" key={key}>
        <span className="flex justify-between text-gray-300">
          <span>{label}</span>
          <span>
            {ed[key]}
            {unit}
          </span>
        </span>
        <input
          type="range"
          min={min}
          max={max}
          value={ed[key]}
          onChange={(e) =>
            setEd((old) => ({ ...old, [key]: Number(e.target.value) }))
          }
          className="w-full"
        />
      </label>
    );
  }

  function newChat() {
    const chat: Chat = {
      id: Date.now(),
      title: "New Chat",
      messages: [],
    };

    setChats((old) => [chat, ...old]);
    setActiveChat(chat.id);
    activeChatRef.current = chat.id;
    setMessage("");
    clearFile();
    setError("");
  }

  // =====================================
  // পুরোনো মাইক্রোফোন: শুধু ভয়েস টাইপিং
  // =====================================

  function toggleVoiceTyping() {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      return;
    }

    // Voice AI চালু থাকলে আগে সেটা বন্ধ
    if (voiceModeRef.current) {
      stopVoiceAI();
    }

    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setError("তোমার ব্রাউজারে ভয়েস টাইপিং সাপোর্ট নেই। Chrome ব্যবহার করো।");
      return;
    }

    const recognition = new SpeechRecognition();

    recognition.lang = speechLang;
    recognition.continuous = true;
    recognition.interimResults = true;

    recognition.onresult = (event: any) => {
      let finalText = "";

      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) {
          finalText += event.results[i][0].transcript;
        }
      }

      if (finalText.trim()) {
        setMessage(
          (previous) =>
            previous +
            (previous && !previous.endsWith(" ") ? " " : "") +
            finalText.trim()
        );
      }
    };

    recognition.onerror = (event: any) => {
      console.warn("Dictation error:", event.error);

      setError(
        event.error === "not-allowed"
          ? "মাইক্রোফোন ব্যবহারের অনুমতি দাও।"
          : event.error === "language-not-supported"
          ? "এই ভাষা ভয়েস টাইপিংয়ে সাপোর্ট করছে না। অন্য ভাষা (যেমন বাংলা (ভারত)) নির্বাচন করে দেখো।"
          : "ভয়েস টাইপিংয়ে সমস্যা হয়েছে: " + event.error
      );

      setIsListening(false);
      recognitionRef.current = null;
    };

    recognition.onend = () => {
      setIsListening(false);
      recognitionRef.current = null;
    };

    try {
      setError("");
      recognitionRef.current = recognition;
      recognition.start();
      setIsListening(true);
    } catch {
      recognitionRef.current = null;
      setIsListening(false);
      setError("মাইক্রোফোন চালু করা যায়নি।");
    }
  }

  // =====================================
  // AI-এর উত্তর মুখে পড়ে শোনানো
  // প্রথমে মানুষের মতো কণ্ঠ, ব্যর্থ হলে ব্রাউজারের ভয়েস
  // =====================================

  function cleanForSpeech(text: string): string {
    return text
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/`([^`]*)`/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/https?:\/\/\S+/g, " ")
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
      .replace(/^#{1,6}\s*/gm, "")
      .replace(/^\s*[-*•]\s+/gm, "")
      .replace(/[*_~#>|]/g, "")
      .replace(/[ \t]+/g, " ")
      .trim();
  }

  function splitForSpeech(text: string): string[] {
    const sentences = text.match(/[^।.!?\n]+[।.!?]*/g) || [];
    const chunks: string[] = [];
    let current = "";

    for (const sentence of sentences) {
      const part = sentence.trim();
      if (!part) continue;

      if (current && (current + " " + part).length > 180) {
        chunks.push(current);
        current = part;
      } else {
        current = current ? current + " " + part : part;
      }
    }

    if (current) chunks.push(current);
    return chunks;
  }

  function pickVoice(language: string): SpeechSynthesisVoice | undefined {
    const voices = window.speechSynthesis.getVoices();
    const target = language.toLowerCase();
    const base = target.split("-")[0];

    const sameLang = voices.filter((voice) =>
      voice.lang.replace("_", "-").toLowerCase().startsWith(base)
    );

    const exact = sameLang.filter(
      (voice) => voice.lang.replace("_", "-").toLowerCase() === target
    );

    const pool = exact.length > 0 ? exact : sameLang;

    // ব্রাউজারের ভয়েসেও মেয়ে/ছেলে বাছার চেষ্টা (নাম দেখে)
    const wantMale = voiceGenderRef.current === "male";
    const maleHint = /male|man|ravi|hemant|david|mark|james|google uk english male/i;
    const femaleHint = /female|woman|zira|heera|samantha|susan|google/i;

    const byGender = pool.find((voice) =>
      wantMale
        ? maleHint.test(voice.name) && !/female/i.test(voice.name)
        : femaleHint.test(voice.name)
    );

    return byGender || pool[0];
  }

  function getAudioContext(): AudioContext | null {
    if (!audioCtxRef.current) {
      const Ctx =
        window.AudioContext || (window as any).webkitAudioContext;
      if (!Ctx) return null;
      audioCtxRef.current = new Ctx();
    }

    if (audioCtxRef.current && audioCtxRef.current.state === "suspended") {
      void audioCtxRef.current.resume();
    }

    return audioCtxRef.current;
  }

  function base64ToFloat32(base64: string): Float32Array {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);

    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    const view = new DataView(bytes.buffer);
    const sampleCount = Math.floor(bytes.length / 2);
    const output = new Float32Array(sampleCount);

    for (let i = 0; i < sampleCount; i++) {
      output[i] = view.getInt16(i * 2, true) / 32768;
    }

    return output;
  }

  function stopAllSpeech() {
    const source = audioSourceRef.current;

    if (source) {
      audioSourceRef.current = null;
      try {
        source.stop();
      } catch {}
    }

    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  // একটি ছোট অংশের কণ্ঠ তৈরি (সার্ভার থেকে)
  async function fetchGeminiAudio(
    text: string,
    ctx: AudioContext
  ): Promise<AudioBuffer | null> {
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "tts",
          text,
          gender: voiceGenderRef.current,
        }),
      });

      const data = await response.json().catch(() => null);

      if (!response.ok || !data?.audio) {
        setError(
          "কণ্ঠ তৈরি হয়নি: " +
            (data?.error || "সার্ভার থেকে সাড়া নেই (" + response.status + ")")
        );
        return null;
      }

      const samples = base64ToFloat32(data.audio);
      const buffer = ctx.createBuffer(
        1,
        samples.length,
        data.sampleRate || 24000
      );
      buffer.getChannelData(0).set(samples as Float32Array<ArrayBuffer>);

      return buffer;
    } catch (e) {
      setError(
        "কণ্ঠ তৈরিতে সংযোগ সমস্যা: " +
          (e instanceof Error ? e.message : "অজানা সমস্যা")
      );
      return null;
    }
  }

  function playBuffer(ctx: AudioContext, buffer: AudioBuffer): Promise<void> {
    return new Promise<void>((resolve) => {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);

      source.onended = () => {
        if (audioSourceRef.current === source) {
          audioSourceRef.current = null;
        }
        resolve();
      };

      audioSourceRef.current = source;

      if (voiceModeRef.current) setVoicePhase("speaking");

      source.start();
    });
  }

  // বাক্য ধরে ধরে কণ্ঠ তৈরি ("🔊 শুনুন" বাটনের জন্য):
  // প্রথম বাক্য চলার সময়ই পরেরগুলো তৈরি হয়।
  async function speakWithGemini(
    text: string,
    token: number,
    language: string
  ): Promise<boolean> {
    const ctx = getAudioContext();
    if (!ctx) return false;

    const chunks = splitForSpeech(text);
    if (chunks.length === 0) return true;

    const jobs: (Promise<AudioBuffer | null> | undefined)[] = [];

    const ensure = (i: number) => {
      if (i < chunks.length && !jobs[i]) {
        jobs[i] = fetchGeminiAudio(chunks[i], ctx);
      }
    };

    ensure(0);
    ensure(1);

    for (let i = 0; i < chunks.length; i++) {
      ensure(i + 1);
      ensure(i + 2);

      const buffer = await jobs[i]!;

      if (token !== speakTokenRef.current) return true;

      if (!buffer) {
        // প্রথম অংশেই ব্যর্থ হলে পুরোটা ব্রাউজারের কণ্ঠে হবে
        if (i === 0) return false;
        await speakWithBrowser(chunks.slice(i).join(" "), language, token);
        return true;
      }

      await playBuffer(ctx, buffer);

      if (token !== speakTokenRef.current) return true;
    }

    return true;
  }

  function speakWithBrowser(
    text: string,
    language: string,
    token: number
  ): Promise<void> {
    return new Promise<void>((resolve) => {
      if (!("speechSynthesis" in window)) {
        setError("এই ব্রাউজারে কথা বলার সুবিধা নেই।");
        resolve();
        return;
      }

      const chunks = splitForSpeech(text);
      if (chunks.length === 0) {
        resolve();
        return;
      }

      const voice = pickVoice(language);

      if (!voice) {
        setError(
          (prev) =>
            (prev ? prev + " | " : "") +
            "এই কম্পিউটারে এই ভাষার কণ্ঠ ইনস্টল করা নেই, তাই ব্রাউজার কথা বলতে পারছে না।"
        );
      }

      let index = 0;

      const speakNext = () => {
        if (token !== speakTokenRef.current || index >= chunks.length) {
          resolve();
          return;
        }

        const utterance = new SpeechSynthesisUtterance(chunks[index++]);
        utterance.lang = language;
        utterance.rate = 1;
        utterance.pitch = voiceGenderRef.current === "male" ? 0.8 : 1.1;
        if (voice) utterance.voice = voice;

        utterance.onstart = () => {
          if (voiceModeRef.current) setVoicePhase("speaking");
        };
        utterance.onend = speakNext;
        utterance.onerror = () => resolve();

        window.speechSynthesis.speak(utterance);
      };

      speakNext();
    });
  }

  async function speakAnswer(
    text: string,
    language: string = speechLangRef.current
  ): Promise<void> {
    const cleaned = cleanForSpeech(text).slice(0, 1500);
    if (!cleaned) return;

    stopAllSpeech();
    const token = ++speakTokenRef.current;

    const played = await speakWithGemini(cleaned, token, language);
    if (played || token !== speakTokenRef.current) return;

    await speakWithBrowser(cleaned, language, token);
  }

  // কথা বা উত্তর তৈরি দুটোই থামিয়ে দেওয়া (Voice-এ ট্যাপ করলে)
  function interruptSpeech() {
    liveRef.current?.interrupt();
    speakTokenRef.current++;
    stoppedRef.current = true;
    abortRef.current?.abort();
    stopAllSpeech();
  }

  // টেক্সট চ্যাটে "থামাও" বাটন
  function stopGenerating() {
    stoppedRef.current = true;
    abortRef.current?.abort();
  }

  // =====================================
  // AI-কে প্রশ্ন পাঠানো (স্ট্রিমিং: শব্দ আসতে আসতেই দেখানো)
  // =====================================

  async function streamFromServer(
    payload: Record<string, unknown>,
    signal: AbortSignal,
    onDelta: (delta: string, full: string) => void
  ): Promise<string> {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, stream: true }),
      signal,
    });

    if (!response.ok || !response.body) {
      const data = await response.json().catch(() => null);
      throw new Error(
        data?.error || `AI থেকে উত্তর পাওয়া যায়নি। (সার্ভার কোড: ${response.status})`
      );
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let full = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const chunk = decoder.decode(value, { stream: true });
      if (chunk) {
        full += chunk;
        onDelta(chunk, full);
      }
    }

    const tail = decoder.decode();
    if (tail) {
      full += tail;
      onDelta(tail, full);
    }

    return full;
  }

  async function askAI(
    question: string,
    fromVoice = false,
    onDelta?: (delta: string, full: string) => void
  ): Promise<{ reply: string; lang: string } | null> {
    const userMessage = question.trim();
    if (!userMessage) return null;

    const chatId = activeChatRef.current ?? Date.now();
    activeChatRef.current = chatId;

    const existingChat = chatsRef.current.find((chat) => chat.id === chatId);
    const history = (existingChat?.messages ?? [])
      .filter((m) => m.text)
      .slice(-20)
      .map((m) => ({
        role: m.role,
        content: m.text,
      }));

    setError("");
    setLoading(true);

    appendMessage(chatId, { role: "user", text: userMessage });
    setActiveChat(chatId);

    const controller = new AbortController();
    abortRef.current = controller;
    stoppedRef.current = false;
    const timeout = setTimeout(() => controller.abort(), 180000);

    let full = "";

    try {
      full = await streamFromServer(
        {
          message: userMessage,
          language: currentLanguageHint(),
          history,
          mode: fromVoice ? "voice" : "text",
        },
        controller.signal,
        (delta, soFar) => {
          full = soFar;
          setAssistantText(chatId, soFar);
          onDelta?.(delta, soFar);
        }
      );

      if (!full.trim()) {
        throw new Error("AI থেকে উত্তর পাওয়া যায়নি।");
      }

      return { reply: full, lang: speechLangRef.current };
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        if (!full.trim() && !stoppedRef.current) {
          setError("উত্তর পেতে অনেক সময় লাগছে।");
        }
        return full.trim() ? { reply: full, lang: speechLangRef.current } : null;
      }

      setError(err instanceof Error ? err.message : "AI সংযোগে সমস্যা হয়েছে।");
      return null;
    } finally {
      clearTimeout(timeout);
      if (abortRef.current === controller) abortRef.current = null;
      setLoading(false);
    }
  }

  // =====================================
  // পুরোনো Voice AI (ব্যাকআপ): শোনা -> ভাবা -> বলা -> আবার শোনা
  // Live চালু না হলে এটা নিজে থেকে চলবে
  // =====================================

  async function handleVoiceTurn(question: string) {
    turnBusyRef.current = true;
    setVoicePhase("thinking");
    setVoiceReply("");

    const ctx = getAudioContext();
    const token = ++speakTokenRef.current;
    const lang = speechLangRef.current;

    const queue: { text: string; promise: Promise<AudioBuffer | null> }[] = [];
    let streamDone = false;
    let wake: (() => void) | null = null;

    const poke = () => {
      const w = wake as (() => void) | null;
      wake = null;
      if (w) w();
    };

    const pushChunk = (raw: string) => {
      const text = cleanForSpeech(raw);
      if (!text || !ctx) return;
      queue.push({ text, promise: fetchGeminiAudio(text, ctx) });
      poke();
    };

    // যতটুকু বলা শেষ হয়েছে সেই লেখা
    let spoken = "";

    const showTail = (t: string) => {
      setVoiceReply(t.length > 260 ? "…" + t.slice(-260) : t);
    };

    // একটি অংশ বাজার সময়ই অক্ষর একটা একটা করে দেখানো
    const revealChunk = (chunkText: string, seconds: number) => {
      const total = chunkText.length;
      const startTime = performance.now();
      const ms = Math.max(300, seconds * 1000);

      const timer = setInterval(() => {
        const p = Math.min(1, (performance.now() - startTime) / ms);
        const part = chunkText.slice(0, Math.ceil(total * p));
        showTail((spoken ? spoken + " " : "") + part);
        if (p >= 1) clearInterval(timer);
      }, 40);

      return () => clearInterval(timer);
    };

    // প্লেয়ার: তৈরি হওয়া অংশগুলো একটার পর একটা বাজায়, লেখাও সাথে সাথে ফোটে
    const player = (async () => {
      let i = 0;

      while (token === speakTokenRef.current) {
        if (i < queue.length) {
          const job = queue[i++];
          const buffer = await job.promise;

          if (token !== speakTokenRef.current) return;

          if (buffer && ctx) {
            const stopReveal = revealChunk(job.text, buffer.duration);
            await playBuffer(ctx, buffer);
            stopReveal();
          } else {
            const stopReveal = revealChunk(
              job.text,
              Math.max(1, job.text.length * 0.07)
            );
            await speakWithBrowser(job.text, lang, token);
            stopReveal();
          }

          if (token !== speakTokenRef.current) return;

          spoken = (spoken ? spoken + " " : "") + job.text;
          showTail(spoken);
          continue;
        }

        if (streamDone) return;

        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    })();

    // স্ট্রিমে আসা লেখা বাক্য ধরে ধরে কণ্ঠ তৈরিতে পাঠানো
    // প্রথম অংশ কমা/দাঁড়িতেও কাটা হয়, যাতে কথা তাড়াতাড়ি শুরু হয়
    let pending = "";
    let firstSent = false;

    const flush = (final: boolean) => {
      let cut = -1;

      if (final) {
        cut = pending.length;
      } else {
        const re = firstSent ? /[।.!?\n]/g : /[।.!?\n,;:]/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(pending)) !== null) {
          cut = m.index + 1;
        }
      }

      if (cut > 0) {
        pushChunk(pending.slice(0, cut));
        firstSent = true;
        pending = pending.slice(cut);
      }
    };

    await askAI(question, true, (delta) => {
      if (token !== speakTokenRef.current) return;
      pending += delta;
      flush(false);
    });

    if (token === speakTokenRef.current) flush(true);

    streamDone = true;
    poke();
    await player;

    turnBusyRef.current = false;
    setLiveText("");

    if (voiceModeRef.current) {
      setVoicePhase("listening");
      setTimeout(listenOnce, 250);
    }
  }

  function listenOnce() {
    if (!voiceModeRef.current || voiceRecognitionRef.current) return;

    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      stopVoiceAI();
      return;
    }

    const recognition = new SpeechRecognition();

    recognition.lang = speechLangRef.current;
    recognition.continuous = false;
    recognition.interimResults = true;

    let gotResult = false;

    recognition.onstart = () => {
      if (voiceModeRef.current) {
        setVoicePhase("listening");
        setLiveText("");
      }
    };

    recognition.onresult = (event: any) => {
      if (!voiceModeRef.current || gotResult) return;

      let interim = "";
      let finalText = "";

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) {
          finalText += result[0].transcript;
        } else {
          interim += result[0].transcript;
        }
      }

      // কথা বলার সময় লাইভ লেখা দেখানো
      if (interim && !finalText) {
        setLiveText(interim.trim());
        return;
      }

      const question = finalText.trim();
      if (!question) return;

      gotResult = true;
      silenceCountRef.current = 0;
      setLiveText(question);
      void handleVoiceTurn(question);
    };

    recognition.onerror = (event: any) => {
      lastSpeechErrorRef.current = event.error || "";
      if (event.error === "no-speech" || event.error === "aborted") return;

      if (event.error === "language-not-supported") {
        if (speechLangRef.current === "bn-BD" && !bnFallbackTriedRef.current) {
          bnFallbackTriedRef.current = true;
          speechLangRef.current = "bn-IN";
          setSpeechLang("bn-IN");
          return;
        }
        stopVoiceAI();
        return;
      }

      if (
        event.error === "not-allowed" ||
        event.error === "service-not-allowed" ||
        event.error === "audio-capture"
      ) {
        setError("মাইক্রোফোন ব্যবহারের অনুমতি দাও।");
        stopVoiceAI();
        return;
      }
    };

    recognition.onend = () => {
      voiceRecognitionRef.current = null;

      if (!voiceModeRef.current || gotResult || turnBusyRef.current) return;

      silenceCountRef.current += 1;

      if (silenceCountRef.current >= MAX_SILENCE_RETRIES) {
        stopVoiceAI();
        return;
      }

      setTimeout(listenOnce, 300);
    };

    try {
      voiceRecognitionRef.current = recognition;
      recognition.start();
    } catch {
      voiceRecognitionRef.current = null;
      stopVoiceAI();
    }
  }

  // পুরোনো পদ্ধতির Voice AI চালু করা (ব্যাকআপ)
  function startLegacyVoiceAI() {
    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setError("তোমার ব্রাউজারে ভয়েস সাপোর্ট নেই। Chrome ব্যবহার করো।");
      return;
    }

    if (recognitionRef.current) {
      recognitionRef.current.stop();
    }

    stopAllSpeech();
    getAudioContext();

    voiceModeRef.current = true;
    turnBusyRef.current = false;
    silenceCountRef.current = 0;
    lastSpeechErrorRef.current = "";
    bnFallbackTriedRef.current = false;

    setVoiceMode(true);
    setVoicePhase("listening");
    setLiveText("");
    setVoiceReply("");
    setError("");

    listenOnce();
  }

  function stopVoiceAI() {
    liveRef.current?.stop();
    liveRef.current = null;

    voiceModeRef.current = false;
    turnBusyRef.current = false;
    speakTokenRef.current++;
    stoppedRef.current = true;
    abortRef.current?.abort();

    setVoiceMode(false);
    setVoicePhase("idle");
    setLiveText("");
    setVoiceReply("");

    voiceRecognitionRef.current?.stop();
    voiceRecognitionRef.current = null;

    stopAllSpeech();
  }

  // নতুন Voice AI: Gemini Live (সরাসরি অডিও স্ট্রিম, প্রায় শূন্য দেরি)
  async function startVoiceAI() {
    if (voiceModeRef.current) return;

    if (recognitionRef.current) {
      recognitionRef.current.stop();
    }
    stopAllSpeech();

    voiceModeRef.current = true;
    setVoiceMode(true);
    setVoicePhase("thinking");
    setLiveText("");
    setVoiceReply("সংযোগ হচ্ছে...");
    setError("");

    const live: LiveVoice = createLiveVoice({
      getGender: () => voiceGenderRef.current,
      onPhase: (phase: string) => {
        setVoicePhase(phase as VoicePhase);
        if (phase === "listening") {
          setVoiceReply((prev) => (prev === "সংযোগ হচ্ছে..." ? "" : prev));
        }
      },
      onUserText: (text: string) => setLiveText(text),
      onReplyText: (text: string) => setVoiceReply(text),
      onTurn: (userText: string, replyText: string) => {
        const chatId = activeChatRef.current ?? Date.now();
        activeChatRef.current = chatId;

        if (userText) appendMessage(chatId, { role: "user", text: userText });
        if (replyText) appendMessage(chatId, { role: "assistant", text: replyText });

        setActiveChat(chatId);
        setLiveText("");
      },
      onError: (msg: string) => setError(msg),
      onClosed: () => {
        if (liveRef.current === live) {
          liveRef.current = null;
          stopVoiceAI();
        }
      },
    });

    liveRef.current = live;

    try {
      await live.start();
    } catch (e) {
      live.stop();
      if (liveRef.current === live) liveRef.current = null;

      // ব্যবহারকারী নিজেই বন্ধ করে দিলে আর কিছু করার নেই
      if (!voiceModeRef.current) return;

      const reason = e instanceof Error ? e.message : "অজানা সমস্যা";

      // Live না চললে পুরোনো পদ্ধতিতে চালু হবে
      voiceModeRef.current = false;
      setVoiceReply("");
      startLegacyVoiceAI();
      setError(
        "Live ভয়েস চালু হয়নি (" + reason + "), তাই সাধারণ ভয়েস চালু হলো।"
      );
    }
  }

  function toggleVoiceAI() {
    if (voiceMode) {
      stopVoiceAI();
    } else {
      void startVoiceAI();
    }
  }

  async function sendMessage() {
    if (!message.trim() || loading) return;

    const userMessage = message.trim();
    setMessage("");

    // ছবি সিলেক্ট করা থাকলে AI দিয়ে ছবি এডিট
    if (imageFile) {
      await editImageWithAI(userMessage);
      return;
    }

    // ছবি বানানোর অনুরোধ হলে অটো ইমেজ জেনারেটর, না হলে সাধারণ চ্যাট
    if (isImageGenerationRequest(userMessage)) {
      await generateImageFromText(userMessage);
      return;
    }

    await askAI(userMessage, false);
  }

  function deleteChat(id: number) {
    setChats((old) => old.filter((chat) => chat.id !== id));

    if (activeChat === id) {
      setActiveChat(null);
      activeChatRef.current = null;
    }
  }

  const quickActions: { label: string; onClick: () => void }[] = [
    {
      label: "✨ GPT Model",
      onClick: () => setMessage("✨ GPT Model: "),
    },
    {
      label: "🎨 Image AI",
      // ছবি বাছাই করার জানালা খুলবে
      onClick: () => fileRef.current?.click(),
    },
    {
      label: "🎤 Voice AI",
      onClick: toggleVoiceAI,
    },
    {
      label: "💻 Coding",
      onClick: () => setMessage("💻 Coding: "),
    },
  ];

  // Voice ওভারলের অর্বের (গোল বলের) রং ও অ্যানিমেশন
  const orbAnimation =
    voicePhase === "speaking"
      ? "orb-speak 1.2s ease-in-out infinite"
      : voicePhase === "thinking"
      ? "orb-think 2.4s linear infinite"
      : "orb-breathe 3.2s ease-in-out infinite";

  const orbBackground =
    voicePhase === "speaking"
      ? "radial-gradient(circle at 30% 30%, #ffffff, #7dd3fc 45%, #3b82f6)"
      : voicePhase === "thinking"
      ? "radial-gradient(circle at 30% 30%, #f3e8ff, #a78bfa 45%, #6d28d9)"
      : "radial-gradient(circle at 30% 30%, #ccfbf1, #5eead4 45%, #0ea5e9)";

  return (
    <main className="flex h-screen overflow-hidden bg-[#212121] text-white">
      {/* Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col bg-[#171717] p-4 md:flex">
        <h1 className="mb-8 text-2xl font-bold text-blue-400">BD AI</h1>

        <button
          onClick={newChat}
          className="mb-6 rounded-xl border border-gray-600 p-3 text-left hover:bg-gray-700"
        >
          + New Chat
        </button>

        <h2 className="mb-3 text-sm text-gray-400">Recent Chats</h2>

        <div className="flex-1 overflow-y-auto">
          {chats.map((chat) => (
            <div
              key={chat.id}
              className={`mb-2 flex items-center justify-between rounded-lg p-3 ${
                activeChat === chat.id ? "bg-gray-700" : "hover:bg-gray-800"
              }`}
            >
              <button
                onClick={() => {
                  setActiveChat(chat.id);
                  activeChatRef.current = chat.id;
                  setError("");
                }}
                className="flex-1 truncate text-left text-sm"
              >
                {chat.title}
              </button>

              <button
                onClick={() => deleteChat(chat.id)}
                className="ml-2 text-gray-400 hover:text-red-400"
              >
                ×
              </button>
            </div>
          ))}
        </div>

        <div className="border-t border-gray-700 pt-4">
          <button
            onClick={() => alert("Settings feature পরে সংযুক্ত করা হবে।")}
            className="w-full rounded-lg p-3 text-left hover:bg-gray-700"
          >
            ⚙️ Settings
          </button>

          <button
            onClick={() => alert("Account feature পরে সংযুক্ত করা হবে।")}
            className="w-full rounded-lg p-3 text-left hover:bg-gray-700"
          >
            👤 My Account
          </button>
        </div>
      </aside>

      {/* Main Chat */}
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-gray-700 p-4">
          <h2 className="text-xl font-bold">BD AI</h2>

          <div className="flex gap-2">
            <button
              onClick={() => alert("Login feature পরে সংযুক্ত করা হবে।")}
              className="rounded-lg bg-gray-700 px-4 py-2"
            >
              Log In
            </button>

            <button
              onClick={() => alert("Sign Up feature পরে সংযুক্ত করা হবে।")}
              className="rounded-lg bg-blue-600 px-4 py-2"
            >
              Sign Up
            </button>
          </div>
        </header>

        <div className="flex flex-1 flex-col overflow-y-auto">
          {!currentChat || currentChat.messages.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center px-4">
              <h1 className="mb-4 text-center text-4xl font-bold md:text-5xl">
                Welcome to <span className="text-blue-400">BD AI</span>
              </h1>

              <p className="mb-10 text-center text-gray-400">
                How can I help you today?
              </p>

              <div className="mb-6 flex flex-wrap justify-center gap-3">
                {quickActions.map((item) => (
                  <button
                    key={item.label}
                    onClick={item.onClick}
                    className="rounded-xl border border-gray-600 px-4 py-3 hover:bg-gray-700"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto w-full max-w-3xl flex-1 space-y-6 p-5">
              {currentChat.messages.map((msg, index) => (
                <div
                  key={index}
                  className={`rounded-2xl p-4 ${
                    msg.role === "user"
                      ? "ml-auto max-w-[85%] bg-[#303030]"
                      : "mr-auto max-w-[95%] bg-transparent"
                  }`}
                >
                  <p className="mb-2 text-sm font-semibold text-blue-400">
                    {msg.role === "user" ? "You" : "BD AI"}
                  </p>

                  {msg.image && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={msg.image}
                      alt={
                        msg.role === "user" ? "আপলোড করা ছবি" : "এডিট করা ছবি"
                      }
                      className="mb-3 max-h-96 w-auto max-w-full rounded-xl border border-gray-600"
                    />
                  )}

                  <div className="space-y-1">{renderMessageText(msg.text)}</div>

                  {msg.role === "assistant" &&
                    msg.images &&
                    msg.images.length > 1 && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {msg.images.map((img, i) => (
                          <button
                            key={i}
                            onClick={() =>
                              selectVariant(currentChat.id, index, img)
                            }
                            aria-label={`ডিজাইন ${i + 1}`}
                            className={`overflow-hidden rounded-lg border-2 ${
                              msg.image === img
                                ? "border-blue-500"
                                : "border-gray-600 hover:border-gray-400"
                            }`}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={img}
                              alt={`ডিজাইন ${i + 1}`}
                              className="h-16 w-16 bg-white object-cover"
                            />
                          </button>
                        ))}
                      </div>
                    )}

                  {msg.role === "assistant" && msg.image && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        onClick={() => {
                          void downloadImage(msg.image as string, "png");
                        }}
                        className="rounded-lg bg-blue-600 px-3 py-2 text-sm hover:bg-blue-500"
                      >
                        ⬇️ ডাউনলোড (PNG)
                      </button>

                      {isSvgImage(msg.image) && (
                        <button
                          onClick={() => {
                            void downloadImage(msg.image as string, "svg");
                          }}
                          className="rounded-lg bg-gray-700 px-3 py-2 text-sm hover:bg-gray-600"
                        >
                          ⬇️ SVG
                        </button>
                      )}

                      <button
                        onClick={() => {
                          void useAsInput(msg.image as string);
                        }}
                        className="rounded-lg bg-gray-700 px-3 py-2 text-sm hover:bg-gray-600"
                      >
                        ✏️ আবার এডিট করো
                      </button>
                    </div>
                  )}

                  {msg.role === "assistant" &&
                    !msg.image &&
                    !(loading && index === currentChat.messages.length - 1) && (
                      <button
                        onClick={() => {
                          void speakAnswer(msg.text);
                        }}
                        className="mt-3 rounded-lg bg-gray-700 px-3 py-2 text-sm hover:bg-gray-600"
                      >
                        🔊 শুনুন
                      </button>
                    )}
                </div>
              ))}

              {showDots && (
                <div className="mr-auto rounded-xl p-4">
                  <p className="mb-3 text-sm text-gray-400">
                    {editingImage
                      ? "BD AI ছবি এডিট করছে..."
                      : generatingImage
                      ? "BD AI ছবি তৈরি করছে..."
                      : "BD AI উত্তর তৈরি করছে..."}
                  </p>
                  <div className="flex gap-2">
                    <span className="h-2 w-2 animate-bounce rounded-full bg-blue-400" />
                    <span className="h-2 w-2 animate-bounce rounded-full bg-blue-400 [animation-delay:150ms]" />
                    <span className="h-2 w-2 animate-bounce rounded-full bg-blue-400 [animation-delay:300ms]" />
                  </div>
                </div>
              )}

              <div ref={bottomRef} />
            </div>
          )}
        </div>

        {/* Input Box */}
        <div className="w-full px-4 pb-5">
          <div className="mx-auto max-w-3xl rounded-2xl border border-gray-600 bg-[#303030] p-4 shadow-xl">
            {imageFile && (
              <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl bg-[#262626] p-2">
                {filePreview && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={filePreview}
                    alt="নির্বাচিত ছবি"
                    className="h-16 w-16 rounded-lg object-cover"
                  />
                )}

                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-blue-300">
                    🖼️ {fileName}
                  </p>
                  <p className="text-xs text-gray-400">
                    ফ্রিতে এডিট করতে ডানের বাটন চাপো। AI দিয়ে করতে নিচে লিখে Edit চাপো।
                  </p>
                </div>

                <button
                  onClick={openEditor}
                  className="rounded-lg bg-green-600 px-3 py-2 text-sm font-semibold hover:bg-green-500"
                >
                  🛠️ ম্যানুয়াল এডিটর
                </button>

                <button
                  onClick={clearFile}
                  className="px-2 text-xl text-gray-400 hover:text-red-400"
                  aria-label="ছবি সরাও"
                >
                  ×
                </button>
              </div>
            )}

            <textarea
              ref={textareaRef}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void sendMessage();
                }
              }}
              placeholder={
                imageFile
                  ? "AI এডিটের জন্য লিখো, যেমন: ব্যাকগ্রাউন্ড সাদা করো..."
                  : "Message BD AI..."
              }
              className="max-h-60 min-h-20 w-full resize-none overflow-y-auto bg-transparent p-2 outline-none"
            />

            {error && <p className="px-2 pt-2 text-sm text-red-400">{error}</p>}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => fileRef.current?.click()}
                  className="rounded-full bg-gray-700 px-4 py-2 hover:bg-gray-600"
                >
                  + Attach
                </button>

                <input
                  ref={fileRef}
                  type="file"
                  className="hidden"
                  accept="image/*"
                  onChange={handleFileSelect}
                />

                <select
                  value={speechLang}
                  onChange={(e) => {
                    setSpeechLang(e.target.value);
                    speechLangRef.current = e.target.value;
                    bnFallbackTriedRef.current = false;
                  }}
                  aria-label="ভয়েস ইনপুটের ভাষা নির্বাচন"
                  className="max-w-36 rounded-full bg-gray-700 px-3 py-2 text-sm text-white outline-none"
                >
                  {speechLanguages.map((language) => (
                    <option key={language.code} value={language.code}>
                      {language.name}
                    </option>
                  ))}
                </select>

                <select
                  value={voiceGender}
                  onChange={(e) => {
                    const value = e.target.value as "female" | "male";
                    setVoiceGender(value);
                    voiceGenderRef.current = value;
                  }}
                  aria-label="AI এর কণ্ঠ নির্বাচন"
                  className="rounded-full bg-gray-700 px-3 py-2 text-sm text-white outline-none"
                >
                  <option value="female">👩 মেয়ের কণ্ঠ</option>
                  <option value="male">👨 ছেলের কণ্ঠ</option>
                </select>

                <button
                  onClick={toggleVoiceTyping}
                  title="শুধু কথা লিখুন"
                  className={`rounded-full px-4 py-2 hover:bg-gray-600 ${
                    isListening ? "bg-red-600" : "bg-gray-700"
                  }`}
                >
                  {isListening ? "⏹️ Stop" : "🎤"}
                </button>

                <button
                  onClick={toggleVoiceAI}
                  title="Voice AI Conversation"
                  className="rounded-full bg-blue-600 px-4 py-2 font-semibold transition hover:bg-blue-500"
                >
                  🎙️ Voice AI
                </button>
              </div>

              {loading && !editingImage && !generatingImage ? (
                <button
                  onClick={stopGenerating}
                  className="rounded-full bg-gray-200 px-6 py-2 font-semibold text-black hover:bg-white"
                >
                  ⏹ থামাও
                </button>
              ) : (
                <button
                  onClick={() => {
                    void sendMessage();
                  }}
                  disabled={loading || !message.trim()}
                  className="rounded-full bg-blue-600 px-6 py-2 font-semibold hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {loading ? "..." : imageFile ? "🎨 AI Edit" : "↑ Send"}
                </button>
              )}
            </div>
          </div>

          <p className="mt-3 text-center text-xs text-gray-500">
            BD AI can make mistakes. Check important information.
          </p>
        </div>

        <footer className="border-t border-gray-700 p-3 text-center text-xs text-gray-500">
          © 2026 BD AI. All Rights Reserved.
        </footer>
      </section>

      {/* ChatGPT-র মতো ফুল-স্ক্রিন Voice ইন্টারফেস */}
      {voiceMode && (
        <div className="fixed inset-0 z-[60] flex flex-col items-center justify-between bg-[#0d0d0f] px-6 py-10 text-white">
          <style>{`
            @keyframes orb-breathe { 0%,100% { transform: scale(1); } 50% { transform: scale(1.07); } }
            @keyframes orb-think { 0% { transform: scale(0.94) rotate(0deg); } 50% { transform: scale(1.02) rotate(180deg); } 100% { transform: scale(0.94) rotate(360deg); } }
            @keyframes orb-speak { 0%,100% { transform: scale(1); } 25% { transform: scale(1.16); } 50% { transform: scale(1.04); } 75% { transform: scale(1.22); } }
            @keyframes orb-ring { 0% { transform: scale(1); opacity: 0.45; } 100% { transform: scale(1.9); opacity: 0; } }
          `}</style>

          <div className="text-center">
            <p className="text-lg font-semibold">BD AI Voice</p>
            <p className="mt-1 text-sm text-gray-400">
              {voiceStatusText[voicePhase]}
            </p>
          </div>

          <div className="flex w-full flex-1 flex-col items-center justify-center gap-8">
            <button
              onClick={() => {
                if (voicePhase === "speaking" || voicePhase === "thinking") {
                  interruptSpeech();
                }
              }}
              aria-label="অর্ব"
              className="relative flex h-56 w-56 items-center justify-center"
            >
              {voicePhase === "listening" && (
                <>
                  <span
                    className="absolute inset-0 rounded-full bg-teal-300/40"
                    style={{ animation: "orb-ring 2.2s ease-out infinite" }}
                  />
                  <span
                    className="absolute inset-0 rounded-full bg-sky-300/30"
                    style={{ animation: "orb-ring 2.2s ease-out 1.1s infinite" }}
                  />
                </>
              )}

              <span
                className="relative block h-44 w-44 rounded-full shadow-[0_0_80px_rgba(96,165,250,0.45)]"
                style={{ background: orbBackground, animation: orbAnimation }}
              />
            </button>

            <div className="flex min-h-28 w-full max-w-xl flex-col items-center gap-3 text-center">
              {liveText && (
                <p className="line-clamp-3 text-base text-gray-400">
                  “{liveText}”
                </p>
              )}

              {voiceReply && (
                <p className="line-clamp-4 text-lg text-white">{voiceReply}</p>
              )}
            </div>

            {error && (
              <p className="max-w-xl text-center text-sm text-red-400">{error}</p>
            )}
          </div>

          <div className="flex items-center gap-4">
            <select
              value={voiceGender}
              onChange={(e) => {
                const value = e.target.value as "female" | "male";
                setVoiceGender(value);
                voiceGenderRef.current = value;
              }}
              aria-label="AI এর কণ্ঠ নির্বাচন"
              className="rounded-full bg-[#26262a] px-4 py-3 text-sm text-white outline-none"
            >
              <option value="female">👩 মেয়ের কণ্ঠ</option>
              <option value="male">👨 ছেলের কণ্ঠ</option>
            </select>

            <button
              onClick={stopVoiceAI}
              aria-label="Voice বন্ধ করো"
              className="flex h-16 w-16 items-center justify-center rounded-full bg-red-600 text-2xl hover:bg-red-500"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* ম্যানুয়াল ছবি এডিটর */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="flex max-h-[92vh] w-full max-w-5xl flex-col gap-4 overflow-y-auto rounded-2xl bg-[#262626] p-4 md:flex-row">
            {/* ছবির প্রিভিউ */}
            <div className="flex min-h-48 flex-1 items-center justify-center rounded-xl bg-[#1a1a1a] p-2">
              {!editorReady && (
                <p className="text-sm text-gray-400">ছবি লোড হচ্ছে...</p>
              )}
              <canvas
                ref={canvasRef}
                className={`max-h-[60vh] max-w-full rounded-lg ${
                  editorReady ? "" : "hidden"
                }`}
              />
            </div>

            {/* কন্ট্রোল */}
            <div className="w-full space-y-3 md:w-80 md:shrink-0">
              <h3 className="text-lg font-bold text-green-400">
                🛠️ ম্যানুয়াল ছবি এডিটর
              </h3>

              {renderSlider("উজ্জ্বলতা", "brightness", 0, 200)}
              {renderSlider("কনট্রাস্ট", "contrast", 0, 200)}
              {renderSlider("রঙের তীব্রতা", "saturate", 0, 200)}
              {renderSlider("সাদাকালো", "grayscale", 0, 100)}
              {renderSlider("সেপিয়া", "sepia", 0, 100)}
              {renderSlider("ঝাপসা (ব্লার)", "blur", 0, 10, "px")}

              <div className="grid grid-cols-2 gap-2 text-sm">
                <button
                  onClick={() =>
                    setEd((o) => ({ ...o, rotation: (o.rotation + 270) % 360 }))
                  }
                  className="rounded-lg bg-gray-700 px-3 py-2 hover:bg-gray-600"
                >
                  ↺ বামে ঘোরাও
                </button>
                <button
                  onClick={() =>
                    setEd((o) => ({ ...o, rotation: (o.rotation + 90) % 360 }))
                  }
                  className="rounded-lg bg-gray-700 px-3 py-2 hover:bg-gray-600"
                >
                  ↻ ডানে ঘোরাও
                </button>
                <button
                  onClick={() => setEd((o) => ({ ...o, flipH: !o.flipH }))}
                  className={`rounded-lg px-3 py-2 hover:bg-gray-600 ${
                    ed.flipH ? "bg-blue-600" : "bg-gray-700"
                  }`}
                >
                  ⇋ আড়াআড়ি উল্টাও
                </button>
                <button
                  onClick={() => setEd((o) => ({ ...o, flipV: !o.flipV }))}
                  className={`rounded-lg px-3 py-2 hover:bg-gray-600 ${
                    ed.flipV ? "bg-blue-600" : "bg-gray-700"
                  }`}
                >
                  ⇅ লম্বালম্বি উল্টাও
                </button>
              </div>

              <label className="block text-sm">
                <span className="text-gray-300">ক্রপ (মাঝখান থেকে কাটা)</span>
                <select
                  value={ed.crop}
                  onChange={(e) => setEd((o) => ({ ...o, crop: e.target.value }))}
                  className="mt-1 w-full rounded-lg bg-gray-700 px-3 py-2 text-white outline-none"
                >
                  {Object.keys(CROP_RATIOS).map((key) => (
                    <option key={key} value={key}>
                      {key === "original" ? "মূল মাপ" : key}
                    </option>
                  ))}
                </select>
              </label>

              <div className="space-y-2 rounded-xl bg-[#1f1f1f] p-3">
                <p className="text-sm text-gray-300">ছবির ওপর লেখা</p>

                <input
                  type="text"
                  value={ed.text}
                  onChange={(e) => setEd((o) => ({ ...o, text: e.target.value }))}
                  placeholder="এখানে লেখো..."
                  className="w-full rounded-lg bg-gray-700 px-3 py-2 text-sm text-white outline-none"
                />

                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={ed.textColor}
                    onChange={(e) =>
                      setEd((o) => ({ ...o, textColor: e.target.value }))
                    }
                    className="h-9 w-12 cursor-pointer rounded bg-transparent"
                    aria-label="লেখার রং"
                  />

                  <select
                    value={ed.textPos}
                    onChange={(e) =>
                      setEd((o) => ({
                        ...o,
                        textPos: e.target.value as "top" | "center" | "bottom",
                      }))
                    }
                    className="flex-1 rounded-lg bg-gray-700 px-3 py-2 text-sm text-white outline-none"
                  >
                    <option value="top">ওপরে</option>
                    <option value="center">মাঝখানে</option>
                    <option value="bottom">নিচে</option>
                  </select>
                </div>

                {renderSlider("লেখার সাইজ", "textSize", 3, 20)}
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  onClick={() => setEd(DEFAULT_EDITOR)}
                  className="rounded-lg bg-gray-700 px-3 py-2 text-sm hover:bg-gray-600"
                >
                  রিসেট
                </button>

                <button
                  onClick={closeEditor}
                  className="rounded-lg bg-gray-700 px-3 py-2 text-sm hover:bg-gray-600"
                >
                  বাতিল
                </button>

                <button
                  onClick={applyEditor}
                  disabled={!editorReady}
                  className="flex-1 rounded-lg bg-green-600 px-3 py-2 text-sm font-semibold hover:bg-green-500 disabled:opacity-50"
                >
                  ✓ চ্যাটে যোগ করো
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
