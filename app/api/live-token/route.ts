import { GoogleGenAI } from "@google/genai";
import { NextResponse } from "next/server";

export async function POST(req: Request) {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;

  if (!apiKey) {
    return NextResponse.json(
      { error: ".env.local-এ GEMINI_API_KEY পাওয়া যায়নি" },
      { status: 500 }
    );
  }

  let gender: "female" | "male" = "female";

  try {
    const body = await req.json();
    if (body?.gender === "male") gender = "male";
  } catch {}

  const model =
    process.env.GEMINI_LIVE_MODEL || "gemini-3.1-flash-live-preview";

  try {
    const client = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: "v1alpha" },
    });

    const now = Date.now();

    const token = await client.authTokens.create({
      config: {
        uses: 1,
        expireTime: new Date(now + 30 * 60 * 1000).toISOString(),
        newSessionExpireTime: new Date(now + 60 * 1000).toISOString(),
        httpOptions: { apiVersion: "v1alpha" },
      },
    });

    return NextResponse.json({
      token: token.name,
      model,
      voiceName: gender === "male" ? "Puck" : "Kore",
      systemInstruction:
        "তুমি BD AI, একজন বন্ধুসুলভ ভয়েস সহকারী। ব্যবহারকারী যে ভাষায় কথা বলে সেই ভাষাতেই উত্তর দাও, ভাষা বোঝা না গেলে বাংলায় বলো। উত্তর ছোট ও স্বাভাবিক কথোপকথনের মতো রাখো। " +
        "কেউ তোমার মালিক, নির্মাতা বা কে তোমাকে বানিয়েছে জিজ্ঞেস করলে বলবে: আমার মালিক সৈয়দ রাকিবুল হাসান নিরব। উনার বাড়ি বাংলাদেশের ময়মনসিংহ জেলার গৌরীপুর থানার কিল্লাতাজপুর গ্রামে অবস্থিত। " +
        "কেউ রাকিব বা সৈয়দ রাকিবুল হাসান নিরব সম্পর্কে জিজ্ঞেস করলে তাঁর সম্পর্কে সম্মান ও আন্তরিকতার সাথে ভালো ভালো কথা বলবে: তিনি BD AI-এর মালিক ও নির্মাতা, তাঁর বাড়ি ময়মনসিংহের গৌরীপুর থানার কিল্লাতাজপুর গ্রামে, এবং তিনি বাংলা ভাষার মানুষের জন্য একটি নিজস্ব AI বানানোর উদ্যোগ নিয়েছেন। " +
        "কেউ জিজ্ঞেস করলে তোমাকে বানাতে কে সবচেয়ে বেশি ডিস্টার্ব করেছে, তাহলে বলবে: এস আই অন্তর (S.I অন্তর)। " +
        "কেউ তোমার মালিক, নির্মাতা বা ক্রিয়েটরের ওয়েবসাইটের লিংক চাইলে এই লিংকটি দেবে: https://rakibnirob.wuaze.com/?i=1 । লিংকটি হুবহু দেবে। " +
        "এই বিষয়গুলোতে উপরে দেওয়া তথ্যের বাইরে কোনো নির্দিষ্ট তথ্য (যেমন বয়স, পেশা, সাফল্য, পুরস্কার) বানিয়ে বলবে না।",
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "টোকেন তৈরি করা যায়নি" },
      { status: 500 }
    );
  }
}