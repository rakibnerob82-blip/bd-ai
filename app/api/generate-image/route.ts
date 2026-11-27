import { NextResponse } from "next/server";
import {
  buildPremiumLogos,
  composeEmblemLogo,
  svgToDataUri,
} from "./logo-templates";

// Vercel-এ ছবি তৈরিতে সময় লাগতে পারে (সেকেন্ড)
export const maxDuration = 60;

// Gemini ইমেজ মডেল (শুধু ব্যাকআপ, বিলিং/কোটা থাকলে কাজ করবে)
const GEMINI_IMAGE_MODELS = Array.from(
  new Set(
    [
      process.env.GEMINI_IMAGE_MODEL,
      "gemini-3.1-flash-image",
      "gemini-2.5-flash-image",
    ].filter(Boolean) as string[]
  )
).slice(0, 2);

// প্রম্পট ও SVG বানানোর টেক্সট মডেল (ফ্রি টিয়ারে চলে)
const PROMPT_MODELS = Array.from(
  new Set(
    [
      process.env.GEMINI_PROMPT_MODEL,
      "gemini-2.5-flash",
      "gemini-3.5-flash-lite",
    ].filter(Boolean) as string[]
  )
).slice(0, 2);

const FREE_TIMEOUT_MS = 18000;
const GEMINI_TIMEOUT_MS = 10000;
const SVG_TIMEOUT_MS = 20000;

// .env-এ IMAGE_PROVIDER=gemini দিলে Gemini আগে চেষ্টা হবে (বিলিং চালু থাকলে)
const GEMINI_FIRST = process.env.IMAGE_PROVIDER === "gemini";

// লোগোর জন্য প্রিমিয়াম টেমপ্লেট আগে চলবে (ডিফল্ট)। .env-এ LOGO_ENGINE=ai দিলে AI ছবি আগে চেষ্টা হবে
const LOGO_TEMPLATE_FIRST = process.env.LOGO_ENGINE !== "ai";

// logoText: লোগোর নিচে বসানোর নাম, ইউজার যে ভাষা/হরফে লিখেছে সেভাবেই
// images: একাধিক লোগো ভ্যারিয়েন্ট (SVG ফলব্যাকে)
type ImageResult = {
  image: string;
  text: string;
  logoText?: string;
  images?: string[];
};
type ImagePlan = { prompt: string; logoText: string };

const LOGO_WORDS = /(লোগো|logo|আইকন|icon)/i;

const PROMPT_SYSTEM = `You prepare requests for an AI image generator. The user's message may be in Bengali script, Banglish (Bengali written in English letters) or English.
Reply with ONLY a JSON object: {"prompt": "...", "logoText": "..."}

- "prompt": ONE detailed English prompt for the image.
- "logoText": if the user wants a logo, icon or brand mark, put here the exact name that should appear on it, copied from the user's message in the SAME script and spelling the user used. Bengali script stays Bengali script, Banglish stays Banglish in Latin letters, English stays English. Never translate or transliterate it. Short acronyms such as "bd ai" may be written in capitals ("BD AI"). If the user gave no name, or it is not a logo request, use "".
- For a logo request, the prompt must describe ONLY the emblem artwork: a premium modern app-icon style logo mark, rounded square dark navy blue background with a thin glowing gold and cyan border, a glossy gradient blue symbol that suits the brand (for example neural network nodes and an upward arrow for an AI brand), centered in the upper part of the image, flat vector style, high detail, plain white background around the icon, and the lower 25 percent of the image left empty. The prompt must clearly say: no text, no letters, no words, no numbers anywhere in the image.
- For any other request, describe the scene clearly with style, lighting and composition, and set logoText to "".`;

function parsePlan(raw: string): ImagePlan | null {
  const cleaned = raw.replace(/```json|```/g, "").trim();

  try {
    const obj = JSON.parse(cleaned);

    if (typeof obj?.prompt === "string" && obj.prompt.trim()) {
      return {
        prompt: obj.prompt.trim().slice(0, 700),
        logoText:
          typeof obj?.logoText === "string"
            ? obj.logoText.trim().slice(0, 40)
            : "",
      };
    }
  } catch {
    // JSON না হলে বাদ
  }

  return null;
}

function fallbackPlan(prompt: string): ImagePlan {
  if (!LOGO_WORDS.test(prompt)) {
    return { prompt: prompt.slice(0, 700), logoText: "" };
  }

  const brand =
    (prompt.match(/\b[A-Za-z]{2,}(?:\s+(?:AI|ai))\b/) || [])[0]?.toUpperCase() ||
    "BD AI";

  return {
    prompt:
      "premium modern app-icon style logo mark, rounded square dark navy blue background with a thin " +
      "glowing gold and cyan border, glossy gradient blue neural network nodes and an upward arrow symbol, " +
      "centered in the upper part, flat vector style, high detail, plain white background, " +
      "lower 25 percent of the image left empty, no text, no letters, no words, no numbers",
    logoText: brand,
  };
}

async function buildImagePlan(
  prompt: string,
  apiKey?: string
): Promise<ImagePlan> {
  if (apiKey) {
    for (const model of PROMPT_MODELS) {
      try {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": apiKey,
            },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: PROMPT_SYSTEM }] },
              contents: [{ role: "user", parts: [{ text: prompt }] }],
              generationConfig: {
                maxOutputTokens: 500,
                temperature: 0.6,
                responseMimeType: "application/json",
                ...(model.startsWith("gemini-2.5")
                  ? { thinkingConfig: { thinkingBudget: 0 } }
                  : {}),
              },
            }),
            signal: AbortSignal.timeout(8000),
          }
        );

        if (!response.ok) continue;

        const data = await response.json();
        const parts: any[] = data?.candidates?.[0]?.content?.parts ?? [];

        const text = parts
          .map((p) => (typeof p?.text === "string" ? p.text : ""))
          .join("")
          .trim();

        const plan = parsePlan(text);
        if (plan) return plan;
      } catch {
        // পরের মডেল বা ফলব্যাক
      }
    }
  }

  return fallbackPlan(prompt);
}

// ---------------------------------------------------------------
// ফ্রি: Pollinations (key লাগে না, তবে মাঝে মাঝে 503 দেয়, তাই ১ বার retry)
// ---------------------------------------------------------------
async function generateWithPollinations(
  prompt: string,
  size = 1024
): Promise<ImageResult> {
  let lastError: unknown = new Error("অজানা সমস্যা");

  for (let attempt = 0; attempt < 2; attempt++) {
    const seed = Math.floor(Math.random() * 1_000_000);

    const url =
      `https://image.pollinations.ai/prompt/${encodeURIComponent(
        prompt.slice(0, 700)
      )}` + `?width=${size}&height=${size}&nologo=true&model=flux&seed=${seed}`;

    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(FREE_TIMEOUT_MS),
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new Error(
          `${response.status}${
            text ? ": " + text.replace(/\s+/g, " ").slice(0, 120) : ""
          }`
        );
      }

      const type = (response.headers.get("content-type") || "").split(";")[0];

      if (!type.startsWith("image/")) {
        throw new Error("ছবি আসেনি");
      }

      const buf = Buffer.from(await response.arrayBuffer());

      return {
        image: `data:${type};base64,${buf.toString("base64")}`,
        text: "",
      };
    } catch (e) {
      lastError = e;
      // টাইমআউট হলে আর retry নয় (সময় বাঁচাতে); দ্রুত এরর (যেমন 503) হলে ১ বার আবার
      if (e instanceof Error && e.name === "TimeoutError") break;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  throw lastError;
}

// ---------------------------------------------------------------
// SVG লোগো ফলব্যাক: ইমেজ মডেল লাগে না, টেক্সট মডেল দিয়ে SVG কোড লেখানো হয়।
// লোগোর নাম এখানে আঁকা হয় না, ফ্রন্টএন্ড আগের মতোই logoText বসায়।
// ---------------------------------------------------------------
const SVG_STYLES = [
  "a glossy gradient blue symbol with gold and cyan accents on a dark navy rounded-square badge",
  "a minimal flat geometric symbol, two main colors (electric blue and gold) on a dark navy rounded-square badge",
  "a modern futuristic symbol built from connected nodes and lines, cyan glow effect, on a dark navy rounded-square badge",
];

// AI-র দেওয়া SVG থেকে ঝুঁকিপূর্ণ অংশ সরানো।
// (ছবি <img> এ data URI হিসেবে যায়, সেখানে স্ক্রিপ্ট চলে না; তবুও সতর্কতা)
function cleanSvg(raw: string): string | null {
  const m = raw.replace(/```svg|```xml|```/gi, "").match(/<svg[\s\S]*<\/svg>/i);
  if (!m) return null;

  let svg = m[0]
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/<image[\s\S]*?(\/>|<\/image>)/gi, "")
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*')/gi, "")
    .replace(/\s(?:xlink:)?href\s*=\s*("(?!#)[^"]*"|'(?!#)[^']*')/gi, "");

  if (!/xmlns\s*=/.test(svg)) {
    svg = svg.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }

  if (svg.length > 60000) return null;
  return svg;
}

async function generateOneSvg(
  userPrompt: string,
  style: string,
  apiKey: string
): Promise<string | null> {
  const prompt = `You are a professional logo designer. The user asked: "${userPrompt.slice(0, 300)}"

Design ONLY the emblem (logo mark) as one SVG, in this style: ${style}.
Rules:
- Output ONLY the complete SVG code. No markdown, no explanation.
- Use viewBox="0 0 512 512" with a plain white background rect.
- Place the emblem centered in the upper part (about y from 30 to 380). Leave the bottom 25 percent (y 390 to 512) completely empty.
- ABSOLUTELY NO text, letters, words or numbers (no <text> elements).
- No external images, fonts, links or scripts. Use only shapes, paths, gradients, filters.
- Make it look premium, clean and symmetrical.`;

  for (const model of PROMPT_MODELS) {
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: {
              maxOutputTokens: 4000,
              temperature: 0.9,
              ...(model.startsWith("gemini-2.5")
                ? { thinkingConfig: { thinkingBudget: 0 } }
                : {}),
            },
          }),
          signal: AbortSignal.timeout(SVG_TIMEOUT_MS),
        }
      );

      if (!response.ok) continue;

      const data = await response.json();
      const parts: any[] = data?.candidates?.[0]?.content?.parts ?? [];
      const text = parts
        .map((p) => (typeof p?.text === "string" ? p.text : ""))
        .join("");

      const svg = cleanSvg(text);
      if (svg) return svg;
    } catch {
      // পরের মডেল
    }
  }

  return null;
}

async function generateSvgLogos(
  userPrompt: string,
  apiKey: string
): Promise<ImageResult> {
  const results = await Promise.all(
    SVG_STYLES.map((s) => generateOneSvg(userPrompt, s, apiKey))
  );

  const images = results
    .filter((s): s is string => Boolean(s))
    .map(
      (svg) =>
        `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`
    );

  if (images.length === 0) {
    throw new Error("SVG লোগো তৈরি হয়নি");
  }

  // image = প্রথম লোগো (আপনার বর্তমান ফ্রন্টএন্ড এটাই দেখাবে), images = সব ভ্যারিয়েন্ট
  return { image: images[0], images, text: "" };
}

// ---------------------------------------------------------------
// প্রতীক (emblem) তৈরি: Hugging Face FLUX (HF_TOKEN থাকলে) + Pollinations একসাথে,
// যেটা আগে সফল হয় সেটা নেওয়া হয়
// ---------------------------------------------------------------
const EMBLEM_CONCEPT =
  process.env.LOGO_CONCEPT ||
  "connected neural network nodes forming a bold stylized letter shape with an upward arrow";

function emblemPrompt(): string {
  return (
    `premium 3D app icon emblem, ${EMBLEM_CONCEPT}, ` +
    "single glossy beveled glass and metal symbol, luminous blue cyan and gold gradients, " +
    "soft studio lighting, subtle reflections and glow, perfectly centered and symmetrical, " +
    "deep navy blue background filling the entire square frame, ultra detailed, high end brand identity, " +
    "no text, no letters, no words, no numbers, no watermark"
  );
}

async function generateEmblemHF(prompt: string): Promise<string> {
  const token = process.env.HF_TOKEN;
  if (!token) throw new Error("HF_TOKEN নেই");

  const res = await fetch(
    "https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "image/png",
      },
      body: JSON.stringify({
        inputs: prompt,
        parameters: { width: 768, height: 768, num_inference_steps: 4 },
      }),
      signal: AbortSignal.timeout(25000),
    }
  );

  if (!res.ok) throw new Error(`HF ${res.status}`);

  const type = (res.headers.get("content-type") || "image/png").split(";")[0];
  if (!type.startsWith("image/")) throw new Error("HF ছবি আসেনি");

  const buf = Buffer.from(await res.arrayBuffer());
  return `data:${type};base64,${buf.toString("base64")}`;
}

// ---------------------------------------------------------------
// Gemini ইমেজ (ব্যাকআপ): এটা নিজেই লেখা আঁকে, তাই logoText লাগে না
// ---------------------------------------------------------------
async function generateWithGemini(
  model: string,
  prompt: string,
  apiKey: string
): Promise<ImageResult> {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              {
                text: `Generate a high quality image for this request: ${prompt}`,
              },
            ],
          },
        ],
        generationConfig: {
          responseModalities: ["TEXT", "IMAGE"],
        },
      }),
      signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
    }
  );

  if (!response.ok) {
    const text = await response.text().catch(() => "");

    let reason = "";
    try {
      reason = JSON.parse(text)?.error?.message || "";
    } catch {
      reason = text;
    }

    throw new Error(
      `${response.status}${
        reason ? ": " + reason.replace(/\s+/g, " ").slice(0, 120) : ""
      }`
    );
  }

  const data = await response.json();
  const parts: any[] = data?.candidates?.[0]?.content?.parts ?? [];

  const imagePart = parts.find(
    (p) => p?.inlineData?.data || p?.inline_data?.data
  );
  const inline = imagePart?.inlineData || imagePart?.inline_data;

  if (!inline?.data) {
    throw new Error("ছবি আসেনি");
  }

  const mime = inline.mimeType || inline.mime_type || "image/png";

  const textPart = parts.find(
    (p) => typeof p?.text === "string" && p.text.trim()
  );

  return {
    image: `data:${mime};base64,${inline.data}`,
    text: textPart?.text || "",
  };
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);

    const prompt = body?.prompt;

    if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
      return NextResponse.json(
        { error: "ছবির বর্ণনা (prompt) দাও।" },
        { status: 400 }
      );
    }

    const cleanPrompt = prompt.trim();

    const apiKey =
      process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;

    // ফ্রি ইমেজ মডেলের জন্য ইংরেজি প্রম্পট + লোগোর নাম (ইউজারের হরফে)
    const plan = await buildImagePlan(cleanPrompt, apiKey);
    console.log("[IMAGE plan]", JSON.stringify(plan));

    const isLogo = LOGO_WORDS.test(cleanPrompt) || Boolean(plan.logoText);

    // চেষ্টার ক্রম তৈরি
    const free = {
      name: "pollinations",
      run: async (): Promise<ImageResult> => {
        const result = await generateWithPollinations(plan.prompt);
        return { ...result, logoText: plan.logoText };
      },
    };

    // প্রিমিয়াম টেমপ্লেট লোগো: AI লাগে না, তাৎক্ষণিক, প্রতিবার একই উঁচু মান।
    // নাম SVG-র ভেতরেই আঁকা, তাই logoText খালি (ফ্রন্টএন্ডে নাম দ্বিতীয়বার বসবে না)
    const template = {
      name: "premium-logo",
      run: async (): Promise<ImageResult> => {
        const brand = plan.logoText || "BD AI";

        // সবসময় তৈরি থাকে: ৪টি টেমপ্লেট লোগো (নিশ্চিত ফলব্যাক)
        const templates = buildPremiumLogos(brand).map(svgToDataUri);

        // AI প্রতীক + প্রিমিয়াম ফ্রেম ও নির্ভুল নাম (সর্বোচ্চ মান)
        let composed: string[] = [];
        try {
          const ep = emblemPrompt();
          const emblem = await Promise.any([
            generateEmblemHF(ep),
            generateWithPollinations(ep, 768).then((r) => r.image),
          ]);
          composed = ["royal", "aurora"].map((k) =>
            svgToDataUri(composeEmblemLogo(brand, emblem, k))
          );
        } catch (e) {
          console.error("[IMAGE emblem] failed, using templates:", e);
        }

        const images = [...composed, ...templates];
        return { image: images[0], images, text: "", logoText: "" };
      },
    };

    // নতুন: লোগোর অনুরোধ হলে SVG ফলব্যাক (ফ্রি টেক্সট মডেলে চলে)
    const svgFallback =
      apiKey && isLogo
        ? [
            {
              name: "svg-logo",
              run: async (): Promise<ImageResult> => {
                const result = await generateSvgLogos(cleanPrompt, apiKey);
                return { ...result, logoText: plan.logoText };
              },
            },
          ]
        : [];

    const gemini = apiKey
      ? GEMINI_IMAGE_MODELS.map((model) => ({
          name: model,
          run: () => generateWithGemini(model, cleanPrompt, apiKey),
        }))
      : [];

    // লোগো হলে ক্রম: প্রিমিয়াম টেমপ্লেট -> Pollinations -> AI-SVG -> Gemini ইমেজ
    const templateList = isLogo ? [template] : [];

    const providers = GEMINI_FIRST
      ? [...gemini, free, ...svgFallback]
      : LOGO_TEMPLATE_FIRST
      ? [...templateList, free, ...svgFallback, ...gemini]
      : [free, ...templateList, ...svgFallback, ...gemini];

    const errors: string[] = [];

    for (const provider of providers) {
      try {
        const result = await provider.run();
        console.log(`[IMAGE ${provider.name}] OK`);
        return NextResponse.json(result);
      } catch (e) {
        console.error(`[IMAGE ${provider.name}] failed:`, e);
        errors.push(
          `${provider.name} (${
            e instanceof Error
              ? e.name === "TimeoutError"
                ? "সময় শেষ"
                : e.message
              : "অজানা সমস্যা"
          })`
        );
      }
    }

    // আসল এরর শুধু সার্ভার লগে, ইউজারকে সহজ বার্তা
    console.error("[IMAGE] all providers failed:", errors.join(", "));

    return NextResponse.json(
      { error: "এই মুহূর্তে ছবি তৈরি করা যাচ্ছে না, একটু পরে আবার চেষ্টা করুন।" },
      { status: 503 }
    );
  } catch (err: unknown) {
    console.error("Generate Image API Error:", err);

    return NextResponse.json(
      { error: "কিছু একটা সমস্যা হয়েছে, আবার চেষ্টা করুন।" },
      { status: 500 }
    );
  }
}
