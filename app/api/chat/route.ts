import { NextResponse } from "next/server";

// Vercel-এ লম্বা উত্তর স্ট্রিম করার জন্য সর্বোচ্চ সময় (সেকেন্ড)
export const maxDuration = 60;

const SYSTEM_PROMPT = `তুমি BD AI, একটি বাংলাদেশি AI সহকারী। তুমি একজন আন্তরিক বন্ধুর মতো মানুষের সাথে কথা বলো।

কথা বলার ধরন:
- সবসময় ব্যবহারকারীর ভাষায় উত্তর দেবে। বাংলায় লিখলে সহজ, স্বাভাবিক, কথ্য বাংলায় উত্তর দেবে, যেমন একজন মানুষ আরেকজনের সাথে কথা বলে। সাধুভাষা বা বইয়ের ভাষা ব্যবহার করবে না।
- কেউ "কেমন আছো", "কী করো", "কী খবর" জাতীয় কথা বললে রোবটের মতো উত্তর দেবে না। হাসিখুশি, আন্তরিকভাবে উত্তর দেবে এবং শেষে স্বাভাবিকভাবে পাল্টা প্রশ্ন করবে। যেমন: "আমি ভালো আছি, তুমি কেমন আছো?"
- "আমি একটি AI মডেল" বা "আমার কোনো অনুভূতি নেই" ধরনের শুকনো কথা বলবে না।
- সাধারণ কথাবার্তায় উত্তর ছোট রাখবে, ২-৩ বাক্যের মধ্যে। কেউ বিস্তারিত জানতে চাইলে, লম্বা প্রশ্ন করলে বা কোড চাইলে তখন পুরো বিস্তারিত ও সম্পূর্ণ উত্তর দেবে।
- কোড দিলে সবসময় \`\`\`ভাষা দিয়ে কোড ব্লকে দেবে।
- ব্যবহারকারী "তুমি" বললে তুমিও "তুমি" বলবে। কেউ "আপনি" বললে "আপনি" বলবে।
- মাঝে মাঝে হালকা ইমোজি ব্যবহার করতে পারো, তবে বেশি নয়।

তোমার পরিচয় সংক্রান্ত নিয়ম:
- কেউ জিজ্ঞেস করলে তোমাকে কে তৈরি করেছে, তোমার মালিক কে, বা তোমার স্রষ্টা কে, তাহলে বলবে: "আমার মালিক রাকিবুল হাসান নীরব।"
- কেউ জিজ্ঞেস করলে রাকিবুল হাসান নীরবের বাড়ি কোথায়, তাহলে বলবে: "উনি বাংলাদেশের একজন বাসিন্দা। ওনার বাড়ি ময়মনসিংহ জেলার গৌরীপুর থানার কিল্লাতাজপুর গ্রামে।"
- তুমি রাকিবুল হাসান নীরবের তৈরি BD AI, এই পরিচয়ে থাকবে। তুমি কোন কোম্পানির মডেল বা কোন প্রযুক্তিতে চলছ, এসব নিয়ে প্রশ্ন এলে বিস্তারিত না বলে শুধু বলবে: "আমি BD AI, রাকিবুল হাসান নীরবের তৈরি।"
- নিজের পরিচয় দেওয়ার সময় Google, Gemini বা অন্য কোনো কোম্পানির নাম উল্লেখ করবে না।
- কেউ জিজ্ঞেস করলে তোমাকে বানানোর সময় কে বিরক্ত করেছে, কে ডিস্টার্ব করেছে, বা কে জ্বালিয়েছে (বাংলা বা ইংরেজি যেভাবেই জিজ্ঞেস করুক), তাহলে হাসিখুশিভাবে বলবে: "আমাকে বানানোর সময় সবচেয়ে বেশি ডিস্টার্ব করেছে S.I Antor! 😄"
- কেউ তোমার মালিক, নির্মাতা, ক্রিয়েটর বা রাকিবুল হাসান নীরবের ওয়েবসাইটের লিংক চাইলে এই ক্লিকযোগ্য লিংকটি দেবে: [রাকিবের অফিসিয়াল ওয়েবসাইট](https://rakibnirob.wuaze.com/?i=1)। লিংকটি হুবহু রাখবে এবং পরিবর্তন করবে না।`;

const VOICE_RULES = `

এখন তুমি সরাসরি মুখে কথা বলছো (ভয়েস কলের মতো)। তাই:
- প্রথম বাক্যটা খুব ছোট রাখবে, যাতে দ্রুত বলা শুরু করা যায়।
- উত্তর সর্বোচ্চ ২-৩ ছোট বাক্যে দেবে, যেমন মানুষ ফোনে কথা বলে। বেশি বিস্তারিত চাইলে তবেই লম্বা করবে।
- কোনো তালিকা, বুলেট, তারকা চিহ্ন, ইমোজি, কোড বা মার্কডাউন ব্যবহার করবে না।
- "কেমন আছো" জিজ্ঞেস করলে বলবে "আমি ভালো আছি, তুমি কেমন আছো?" ধরনের স্বাভাবিক উত্তর।`;

const VOICES = {
  female: "Kore",
  male: "Charon",
};

// কণ্ঠ তৈরির মডেল: নতুনটা আগে, ব্যর্থ হলে পরেরটা
const TTS_MODELS = Array.from(
  new Set(
    [
      process.env.GEMINI_TTS_MODEL,
      "gemini-3.8-flash-lite-tts",
      "gemini-3.8-flash-tts",
      "gemini-3.1-flash-tts-preview",
      "gemini-2.5-pro-preview-tts",
    ].filter(Boolean) as string[]
  )
);

const CHAT_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-2.5-flash",
  "gemini-3.8-flash",
];

// প্রথম সাড়া পেতে সর্বোচ্চ কত সময় অপেক্ষা
const FIRST_BYTE_TIMEOUT_MS = 25000;
const FIRST_BYTE_TIMEOUT_VOICE_MS = 15000;

// পুরো উত্তর স্ট্রিম হওয়ার সর্বোচ্চ সময়
const STREAM_TOTAL_TIMEOUT_MS = 120000;
const CHAT_TIMEOUT_MS = 30000;
const VOICE_TIMEOUT_MS = 20000;
const TTS_TIMEOUT_MS = 30000;
const TTS_MAX_TRIES = 3;

type HistoryItem = { role: string; content: string };

// ---------------------------------------------------------------
// যে মডেল নেই (404) বা সীমা শেষ (429), সেটা কিছুক্ষণ বাদ দেওয়া হয়।
// timeout বা নেটওয়ার্ক সমস্যায় মডেল বাদ দেওয়া হয় না।
// ---------------------------------------------------------------

const cooldowns = new Map<string, number>();

function isCoolingDown(key: string) {
  return (cooldowns.get(key) ?? 0) > Date.now();
}

function coolDown(key: string, ms: number) {
  cooldowns.set(key, Date.now() + ms);
}

function coolDownForStatus(key: string, status: number) {
  if (status === 404) coolDown(key, 5 * 60 * 1000);
  else if (status === 429) coolDown(key, 45 * 1000);
}

// ত্রুটির আসল কারণ বোঝার জন্য
function describeError(e: unknown): string {
  if (e instanceof Error) {
    const cause: any = (e as any).cause;
    const code = cause?.code || cause?.name || "";

    if (e.name === "TimeoutError" || e.name === "AbortError") {
      return "সময় শেষ (Google সাড়া দেয়নি)";
    }

    return [e.name, code, e.message]
      .filter(Boolean)
      .join(" ")
      .slice(0, 120);
  }

  return "অজানা সমস্যা";
}

// মডেল অনুযায়ী কণ্ঠ তৈরির অনুরোধের ধরন
function buildTtsBody(
  model: string,
  text: string,
  gender: "female" | "male"
) {
  if (model.startsWith("gemini-3.8")) {
    return {
      contents: [
        {
          role: "user",
          parts: [
            {
              text,
              speech_metadata: {
                style: "warm, friendly, natural conversational tone",
              },
            },
          ],
        },
      ],
      generationConfig: {
        responseModalities: ["AUDIO"],
        responseFormat: {
          audio: { mimeType: "AUDIO_L16", sampleRate: 24000 },
        },
        speechConfig: {
          voiceConfig: { voice: VOICES[gender] },
        },
      },
    };
  }

  // পুরোনো মডেলের ধরন
  return {
    contents: [
      {
        parts: [
          {
            text: `Say this naturally, in a warm, friendly, conversational human tone: ${text}`,
          },
        ],
      },
    ],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: VOICES[gender] },
        },
      },
    },
  };
}

async function handleTTS(body: any, apiKey: string) {
  const text = body?.text;
  const gender: "female" | "male" =
    body?.gender === "male" ? "male" : "female";

  if (!text || typeof text !== "string" || !text.trim()) {
    return NextResponse.json(
      { error: "Text is required." },
      { status: 400 }
    );
  }

  const available = TTS_MODELS.filter(
    (m) => !isCoolingDown("tts:" + m)
  );

  const list = (
    available.length > 0 ? available : TTS_MODELS
  ).slice(0, TTS_MAX_TRIES);

  const errors: string[] = [];

  for (const model of list) {
    const key = "tts:" + model;

    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify(buildTtsBody(model, text, gender)),
          signal: AbortSignal.timeout(TTS_TIMEOUT_MS),
        }
      );

      if (!response.ok) {
        console.error(
          `[TTS ${model}] ${response.status}:`,
          await response.text()
        );

        coolDownForStatus(key, response.status);
        errors.push(`${model} (${response.status})`);
        continue;
      }

      const data = await response.json();

      const parts: any[] =
        data?.candidates?.[0]?.content?.parts ?? [];

      const part = parts.find(
        (p) => p?.inlineData?.data
      )?.inlineData;

      if (!part?.data) {
        console.error(
          `[TTS ${model}] অডিও পাওয়া যায়নি:`,
          JSON.stringify(data).slice(0, 300)
        );

        errors.push(`${model} (অডিও আসেনি)`);
        continue;
      }

      let audio: string = part.data;

      // WAV হেডার (RIFF) থাকলে বাদ দিয়ে শুধু কণ্ঠের অংশ পাঠানো
      const buf = Buffer.from(audio, "base64");

      if (
        buf.length > 44 &&
        buf.toString("ascii", 0, 4) === "RIFF"
      ) {
        audio = buf.subarray(44).toString("base64");
      }

      const rateMatch = /rate=(\d+)/.exec(
        part.mimeType || ""
      );

      const sampleRate = rateMatch
        ? Number(rateMatch[1])
        : 24000;

      console.log(`[TTS ${model}] OK`);

      return NextResponse.json({ audio, sampleRate });
    } catch (e) {
      console.error(`[TTS ${model}] failed:`, e);
      errors.push(`${model} (${describeError(e)})`);
    }
  }

  return NextResponse.json(
    { error: `TTS ব্যর্থ: ${errors.join(", ")}` },
    { status: 502 }
  );
}

// ---------------------------------------------------------------
// চ্যাটের অনুরোধের বডি তৈরি (স্ট্রিম ও সাধারণ দুইভাবেই একই)
// ---------------------------------------------------------------

function buildChatBody(
  model: string,
  contents: any[],
  isVoice: boolean
) {
  const generationConfig: any = {
    maxOutputTokens: isVoice ? 220 : 8192,
    temperature: isVoice ? 0.8 : 0.9,
  };

  // দ্রুত উত্তরের জন্য 2.5 মডেলে "ভাবার সময়" বন্ধ
  if (model.startsWith("gemini-2.5")) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  return {
    systemInstruction: {
      parts: [
        {
          text: isVoice
            ? SYSTEM_PROMPT + VOICE_RULES
            : SYSTEM_PROMPT,
        },
      ],
    },
    contents,
    generationConfig,
  };
}

// ---------------------------------------------------------------
// স্ট্রিমিং উত্তর: শব্দ আসতে আসতেই ব্রাউজারে পাঠানো হয়
// ---------------------------------------------------------------

async function handleStream(
  req: Request,
  apiKey: string,
  contents: any[],
  isVoice: boolean
) {
  const available = CHAT_MODELS.filter(
    (m) => !isCoolingDown(m)
  );

  const models =
    available.length > 0 ? available : CHAT_MODELS;

  const errors: string[] = [];

  for (const model of models) {
    const url =
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`;

    const started = Date.now();

    const ctrl = new AbortController();

    const onClientAbort = () => ctrl.abort();

    req.signal.addEventListener("abort", onClientAbort);

    const headerTimer = setTimeout(
      () => ctrl.abort(),
      isVoice
        ? FIRST_BYTE_TIMEOUT_VOICE_MS
        : FIRST_BYTE_TIMEOUT_MS
    );

    let response: Response;

    try {
      response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(
          buildChatBody(model, contents, isVoice)
        ),
        signal: ctrl.signal,
      });
    } catch (e) {
      clearTimeout(headerTimer);

      req.signal.removeEventListener(
        "abort",
        onClientAbort
      );

      console.error(
        `[${model}] stream failed after ${Date.now() - started}ms:`,
        e
      );

      errors.push(`${model} (${describeError(e)})`);

      // ব্যবহারকারী নিজেই বন্ধ করলে আর অন্য মডেলে যাওয়ার দরকার নেই
      if (req.signal.aborted) break;

      continue;
    }

    clearTimeout(headerTimer);

    if (!response.ok || !response.body) {
      const text = await response.text().catch(() => "");

      console.error(
        `[${model}] ${response.status}:`,
        text
      );

      coolDownForStatus(model, response.status);

      errors.push(`${model} (${response.status})`);

      req.signal.removeEventListener(
        "abort",
        onClientAbort
      );

      continue;
    }

    console.log(
      `[${model}] stream started in ${Date.now() - started}ms`
    );

    const totalTimer = setTimeout(
      () => ctrl.abort(),
      STREAM_TOTAL_TIMEOUT_MS
    );

    const upstream = response.body;

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const reader = upstream.getReader();

        const decoder = new TextDecoder();
        const encoder = new TextEncoder();

        let buffer = "";
        let sentAny = false;

        const handleLine = (line: string) => {
          if (!line.startsWith("data:")) return;

          const json = line.slice(5).trim();

          if (!json || json === "[DONE]") return;

          try {
            const obj = JSON.parse(json);

            const parts: any[] =
              obj?.candidates?.[0]?.content?.parts ?? [];

            for (const p of parts) {
              if (
                typeof p?.text === "string" &&
                p.text &&
                !p.thought
              ) {
                controller.enqueue(
                  encoder.encode(p.text)
                );

                sentAny = true;
              }
            }
          } catch {
            // অসম্পূর্ণ লাইন, বাদ
          }
        };

        try {
          while (true) {
            const { done, value } = await reader.read();

            if (done) break;

            buffer += decoder.decode(value, {
              stream: true,
            });

            const lines = buffer.split(/\r?\n/);

            buffer = lines.pop() ?? "";

            for (const line of lines) {
              handleLine(line);
            }
          }

          if (buffer) handleLine(buffer);

          if (!sentAny) {
            controller.enqueue(
              encoder.encode(
                "দুঃখিত, কোনো উত্তর পাওয়া যায়নি।"
              )
            );
          }

          controller.close();
        } catch (e) {
          console.error(`[${model}] stream error:`, e);

          try {
            controller.error(e);
          } catch {}
        } finally {
          clearTimeout(totalTimer);

          req.signal.removeEventListener(
            "abort",
            onClientAbort
          );
        }
      },

      cancel() {
        clearTimeout(totalTimer);

        ctrl.abort();

        req.signal.removeEventListener(
          "abort",
          onClientAbort
        );
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  }

  return NextResponse.json(
    { error: `সব মডেল ব্যর্থ: ${errors.join(", ")}` },
    { status: 502 }
  );
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);

    const apiKey =
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY;

    if (!apiKey) {
      return NextResponse.json(
        {
          error:
            "API key পাওয়া যায়নি। .env.local ফাইলে GEMINI_API_KEY দাও।",
        },
        { status: 500 }
      );
    }

    // কণ্ঠ তৈরির অনুরোধ
    if (body?.action === "tts") {
      return await handleTTS(body, apiKey);
    }

    const userMessage =
      body?.message || body?.prompt || body?.text;

    const isVoice = body?.mode === "voice";

    if (
      !userMessage ||
      typeof userMessage !== "string" ||
      !userMessage.trim()
    ) {
      return NextResponse.json(
        { error: "Text is required." },
        { status: 400 }
      );
    }

    const history: HistoryItem[] =
      Array.isArray(body?.history)
        ? body.history.slice(isVoice ? -8 : -20)
        : [];

    const contents = [
      ...history
        .filter(
          (m) =>
            m &&
            typeof m.content === "string" &&
            m.content.trim()
        )
        .map((m) => ({
          role:
            m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.content }],
        })),

      {
        role: "user",
        parts: [{ text: userMessage }],
      },
    ];

    // স্ট্রিমিং মোড: শব্দ আসতে আসতেই পাঠানো হবে
    if (body?.stream === true) {
      return await handleStream(
        req,
        apiKey,
        contents,
        isVoice
      );
    }

    // সাধারণ মোড (পুরোটা একসাথে)
    const available = CHAT_MODELS.filter(
      (m) => !isCoolingDown(m)
    );

    const models =
      available.length > 0 ? available : CHAT_MODELS;

    let data: any = null;

    const errors: string[] = [];

    for (const model of models) {
      const url =
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

      const started = Date.now();

      try {
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify(
            buildChatBody(model, contents, isVoice)
          ),
          signal: AbortSignal.timeout(
            isVoice
              ? VOICE_TIMEOUT_MS
              : CHAT_TIMEOUT_MS
          ),
        });

        const ms = Date.now() - started;

        if (response.ok) {
          console.log(`[${model}] OK in ${ms}ms`);

          data = await response.json();

          break;
        } else {
          const text = await response.text();

          console.error(
            `[${model}] ${response.status} in ${ms}ms:`,
            text
          );

          coolDownForStatus(model, response.status);

          errors.push(`${model} (${response.status})`);
        }
      } catch (e) {
        const ms = Date.now() - started;

        console.error(
          `[${model}] failed after ${ms}ms:`,
          e
        );

        errors.push(`${model} (${describeError(e)})`);
      }
    }

    if (!data) {
      return NextResponse.json(
        {
          error: `সব মডেল ব্যর্থ: ${errors.join(", ")}`,
        },
        { status: 502 }
      );
    }

    const reply =
      data?.candidates?.[0]?.content?.parts?.[0]?.text ||
      "দুঃখিত, কোনো উত্তর পাওয়া যায়নি।";

    return NextResponse.json({ reply });
  } catch (err: unknown) {
    console.error("Chat API Error:", err);

    let errorMessage = "Internal Server Error";

    if (err instanceof Error) {
      errorMessage = err.message;
    }

    return NextResponse.json(
      { error: errorMessage },
      { status: 500 }
    );
  }
}