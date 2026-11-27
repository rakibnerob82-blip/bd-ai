import { NextResponse } from "next/server";

export const maxDuration = 60;

type GeminiPart = {
  text?: string;
  inlineData?: { mimeType?: string; data?: string };
  inline_data?: { mime_type?: string; data?: string };
};

// Cloudflare (ফ্রি) মডেল। .env.local-এ CLOUDFLARE_IMAGE_MODEL দিয়ে বদলানো যাবে।
const CF_MODEL =
  process.env.CLOUDFLARE_IMAGE_MODEL || "@cf/black-forest-labs/flux-2-klein-4b";

// Gemini ছবি মডেল (ব্যাকআপ)
const GEMINI_IMAGE_MODELS = Array.from(
  new Set(
    [process.env.GEMINI_IMAGE_MODEL, "gemini-2.5-flash-image"].filter(
      Boolean
    ) as string[]
  )
);

// বাংলা লিখলে ইংরেজিতে অনুবাদ (FLUX ইংরেজিতে ভালো কাজ করে)
async function toEnglish(prompt: string, apiKey?: string): Promise<string> {
  if (!apiKey || /^[\x00-\x7F]*$/.test(prompt)) return prompt;
  try {
    const res = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `Translate this image-editing instruction into clear English. Output only the translation:\n${prompt}`,
                },
              ],
            },
          ],
          generationConfig: { thinkingConfig: { thinkingBudget: 0 } },
        }),
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!res.ok) return prompt;
    const data = await res.json();
    const t = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    return t || prompt;
  } catch {
    return prompt;
  }
}

// Cloudflare দিয়ে ছবি এডিট
async function editWithCloudflare(
  image: File,
  prompt: string,
  accountId: string,
  token: string
): Promise<string | null> {
  try {
    const form = new FormData();
    form.append("prompt", prompt);
    form.append("input_image_0", image);

    const res = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${CF_MODEL}`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
        signal: AbortSignal.timeout(40000),
      }
    );

    const json: any = await res.json().catch(() => null);

    if (!res.ok || json?.success === false) {
      console.error(`[cloudflare ${CF_MODEL}] ${res.status}:`, JSON.stringify(json));
      return null;
    }

    const b64: string | undefined = json?.result?.image;
    if (!b64) {
      console.error("[cloudflare] ছবি পাওয়া যায়নি:", JSON.stringify(json).slice(0, 300));
      return null;
    }

    const mime = b64.startsWith("iVBOR") ? "image/png" : "image/jpeg";
    console.log(`[cloudflare ${CF_MODEL}] OK`);
    return `data:${mime};base64,${b64}`;
  } catch (e) {
    console.error("[cloudflare] failed:", e);
    return null;
  }
}

// Gemini দিয়ে ছবি এডিট (ব্যাকআপ)
async function editWithGemini(
  image: File,
  base64: string,
  prompt: string,
  apiKey: string
): Promise<{ image?: string; text?: string; blocked?: boolean; quota?: boolean }> {
  let quota = false;

  for (const model of GEMINI_IMAGE_MODELS) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: prompt },
                  { inlineData: { mimeType: image.type, data: base64 } },
                ],
              },
            ],
            generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
          }),
          signal: AbortSignal.timeout(40000),
        }
      );

      const data: any = await res.json().catch(() => null);

      if (!res.ok) {
        console.error(`[gemini ${model}] ${res.status}:`, JSON.stringify(data));
        if (res.status === 429) quota = true;
        continue;
      }

      const parts: GeminiPart[] = data?.candidates?.[0]?.content?.parts || [];
      let outImage = "";
      let outText = "";

      for (const part of parts) {
        const inline = part.inlineData || part.inline_data;
        if (inline?.data) {
          const mime =
            part.inlineData?.mimeType || part.inline_data?.mime_type || "image/png";
          outImage = `data:${mime};base64,${inline.data}`;
        } else if (part.text) {
          outText += part.text;
        }
      }

      if (outImage) {
        console.log(`[gemini ${model}] OK`);
        return { image: outImage, text: outText.trim() };
      }

      return { text: outText, blocked: !!data?.promptFeedback?.blockReason };
    } catch (e) {
      console.error(`[gemini ${model}] failed:`, e);
    }
  }

  return { quota };
}

export async function POST(req: Request) {
  try {
    const geminiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    const cfAccount = process.env.CLOUDFLARE_ACCOUNT_ID;
    const cfToken = process.env.CLOUDFLARE_API_TOKEN;

    if (!geminiKey && !(cfAccount && cfToken)) {
      return NextResponse.json(
        { error: "API key পাওয়া যায়নি। .env.local ফাইল ঠিক করো।" },
        { status: 500 }
      );
    }

    const form = await req.formData();
    const image = form.get("image");
    const prompt = String(form.get("prompt") || "").trim();

    if (!(image instanceof File) || !prompt) {
      return NextResponse.json(
        { error: "ছবি এবং কী এডিট করতে হবে তা লিখে দাও।" },
        { status: 400 }
      );
    }

    if (!image.type.startsWith("image/")) {
      return NextResponse.json(
        { error: "শুধু ছবি আপলোড করা যাবে।" },
        { status: 400 }
      );
    }

    // ১) আগে Cloudflare (ফ্রি)
    if (cfAccount && cfToken) {
      const englishPrompt = await toEnglish(prompt, geminiKey);
      const cfImage = await editWithCloudflare(image, englishPrompt, cfAccount, cfToken);
      if (cfImage) {
        return NextResponse.json({ image: cfImage, text: "" });
      }
    }

    // ২) না হলে Gemini
    if (geminiKey) {
      const base64 = Buffer.from(await image.arrayBuffer()).toString("base64");
      const result = await editWithGemini(image, base64, prompt, geminiKey);

      if (result.image) {
        return NextResponse.json({ image: result.image, text: result.text || "" });
      }

      if (result.blocked) {
        return NextResponse.json(
          { error: "এই অনুরোধটি নিরাপত্তার কারণে আটকে গেছে।" },
          { status: 502 }
        );
      }

      if (result.text) {
        return NextResponse.json({ error: result.text }, { status: 502 });
      }

      if (result.quota) {
        return NextResponse.json(
          { error: "ছবি এডিটের সীমা (কোটা) শেষ। কিছুক্ষণ পরে চেষ্টা করো।" },
          { status: 502 }
        );
      }
    }

    return NextResponse.json(
      { error: "ছবি এডিট করা যায়নি। একটু পরে আবার চেষ্টা করো।" },
      { status: 502 }
    );
  } catch (err) {
    console.error("Edit Image Error:", err);
    return NextResponse.json(
      { error: "কিছু একটা সমস্যা হয়েছে। আবার চেষ্টা করো।" },
      { status: 500 }
    );
  }
}