// প্রিমিয়াম লোগো টেমপ্লেট জেনারেটর (AI ছাড়া, ফ্রি, তাৎক্ষণিক)
// ব্যবহার: buildPremiumLogos("BD AI") => ৪টি স্টাইলের SVG স্ট্রিং

export type LogoTheme = {
  name: string;
  bg1: string;
  bg2: string;
  ring1: string;
  ring2: string;
  accent: string;
  g1: string;
  g2: string;
  word: string;
};

export const LOGO_THEMES: Record<string, LogoTheme> = {
  royal: {
    name: "Royal Gold",
    bg1: "#12214A", bg2: "#050A1A",
    ring1: "#FFE9A8", ring2: "#B8860B",
    accent: "#38BDF8",
    g1: "#FFF1C1", g2: "#D4A017",
    word: "#0B1530",
  },
  neon: {
    name: "Neon Tech",
    bg1: "#1E1250", bg2: "#06030F",
    ring1: "#22D3EE", ring2: "#A855F7",
    accent: "#F0ABFC",
    g1: "#A5F3FC", g2: "#A855F7",
    word: "#1E1250",
  },
  aurora: {
    name: "Aurora Blue",
    bg1: "#0F3A66", bg2: "#04101F",
    ring1: "#7DD3FC", ring2: "#2563EB",
    accent: "#FDE68A",
    g1: "#E0F2FE", g2: "#3B82F6",
    word: "#0A2540",
  },
  emerald: {
    name: "Emerald Luxe",
    bg1: "#0B4A38", bg2: "#02110D",
    ring1: "#F5E3A1", ring2: "#10B981",
    accent: "#FDE68A",
    g1: "#D1FAE5", g2: "#10B981",
    word: "#06281F",
  },
};

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// নাম থেকে মনোগ্রাম অক্ষর বের করা (ইংরেজি/বাংলা দুটোতেই কাজ করে)
function monogramOf(brand: string): string {
  const words = brand.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "A";
  const first = Array.from(words[0]);
  // প্রথম শব্দ ছোট (যেমন BD) হলে সেটাই মনোগ্রাম
  if (first.length <= 3 && /^[A-Za-z]+$/.test(words[0])) {
    return words[0].toUpperCase();
  }
  const letters = words.slice(0, 2).map((w) => Array.from(w)[0]);
  return letters.join("").toUpperCase();
}

export function buildPremiumLogo(brand: string, themeKey = "royal"): string {
  const t = LOGO_THEMES[themeKey] || LOGO_THEMES.royal;
  const name = brand.trim().slice(0, 24) || "BRAND";
  const mono = monogramOf(name);
  const monoChars = Array.from(mono).length;
  const monoSize = monoChars === 1 ? 150 : monoChars === 2 ? 112 : 84;

  const isLatin = /^[\x00-\x7F\s]+$/.test(name);
  const wordText = isLatin ? name.toUpperCase() : name;
  const len = Array.from(wordText).length;
  const wordSize = Math.max(26, Math.min(52, Math.floor(420 / (len * 0.72))));
  const spacing = isLatin ? Math.max(2, Math.min(8, Math.round(60 / len))) : 1;

  // ষড়ভুজের কোণ (কেন্দ্র 256,196; ব্যাসার্ধ 108)
  const cx = 256, cy = 196, R = 108;
  const pts: [number, number][] = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 90);
    pts.push([
      Math.round((cx + R * Math.cos(a)) * 10) / 10,
      Math.round((cy + R * Math.sin(a)) * 10) / 10,
    ]);
  }
  const hex = pts.map((p) => p.join(",")).join(" ");
  const dots = pts
    .map(
      (p) =>
        `<circle cx="${p[0]}" cy="${p[1]}" r="5.5" fill="${t.accent}" filter="url(#glow)"/>`
    )
    .join("");
  const lines = [
    [0, 2], [2, 4], [4, 0], [1, 3], [3, 5], [5, 1],
  ]
    .map(
      ([a, b]) =>
        `<line x1="${pts[a][0]}" y1="${pts[a][1]}" x2="${pts[b][0]}" y2="${pts[b][1]}" stroke="${t.accent}" stroke-opacity="0.28" stroke-width="1.5"/>`
    )
    .join("");

  const font = `'Segoe UI','Nirmala UI','Noto Sans Bengali','Helvetica Neue',Arial,sans-serif`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${t.bg1}"/><stop offset="1" stop-color="${t.bg2}"/>
  </linearGradient>
  <linearGradient id="ring" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${t.ring1}"/><stop offset="0.5" stop-color="${t.ring2}"/><stop offset="1" stop-color="${t.ring1}"/>
  </linearGradient>
  <linearGradient id="mono" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="${t.g1}"/><stop offset="1" stop-color="${t.g2}"/>
  </linearGradient>
  <radialGradient id="halo" cx="0.5" cy="0.5" r="0.5">
    <stop offset="0" stop-color="${t.g2}" stop-opacity="0.55"/><stop offset="1" stop-color="${t.g2}" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="shine" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#ffffff" stop-opacity="0.22"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
  </linearGradient>
  <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
    <feGaussianBlur stdDeviation="3" result="b"/>
    <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
  </filter>
  <filter id="shadow" x="-20%" y="-20%" width="140%" height="150%">
    <feDropShadow dx="0" dy="10" stdDeviation="10" flood-color="#000" flood-opacity="0.35"/>
  </filter>
</defs>
<rect width="512" height="512" fill="#ffffff"/>
<rect x="96" y="36" width="320" height="320" rx="76" fill="url(#bg)" stroke="url(#ring)" stroke-width="6" filter="url(#shadow)"/>
<rect x="104" y="44" width="304" height="150" rx="68" fill="url(#shine)"/>
<circle cx="${cx}" cy="${cy}" r="150" fill="url(#halo)"/>
<polygon points="${hex}" fill="${t.bg2}" fill-opacity="0.55" stroke="url(#ring)" stroke-width="4" stroke-linejoin="round"/>
${lines}
${dots}
<text x="${cx}" y="${cy + monoSize * 0.34}" text-anchor="middle" font-family="${font}" font-weight="800" font-size="${monoSize}" fill="url(#mono)" filter="url(#glow)">${esc(mono)}</text>
<path d="M395 78 l5 14 14 5 -14 5 -5 14 -5 -14 -14 -5 14 -5z" fill="${t.ring1}" filter="url(#glow)"/>
<text x="256" y="425" text-anchor="middle" font-family="${font}" font-weight="800" font-size="${wordSize}" letter-spacing="${spacing}" fill="${t.word}">${esc(wordText)}</text>
<rect x="196" y="450" width="120" height="4" rx="2" fill="url(#ring)"/>
</svg>`;
}

export function buildPremiumLogos(brand: string): string[] {
  return Object.keys(LOGO_THEMES).map((k) => buildPremiumLogo(brand, k));
}

export function svgToDataUri(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}


// AI-র আঁকা প্রতীক (emblem) ছবিকে প্রিমিয়াম ফ্রেম + নির্ভুল নামসহ লোগোতে বসানো
export function composeEmblemLogo(
  brand: string,
  emblemDataUri: string,
  themeKey = "royal"
): string {
  const t = LOGO_THEMES[themeKey] || LOGO_THEMES.royal;
  const name = brand.trim().slice(0, 24) || "BRAND";
  const isLatin = /^[\x00-\x7F\s]+$/.test(name);
  const wordText = isLatin ? name.toUpperCase() : name;
  const len = Array.from(wordText).length;
  const wordSize = Math.max(26, Math.min(52, Math.floor(420 / (len * 0.72))));
  const spacing = isLatin ? Math.max(2, Math.min(8, Math.round(60 / len))) : 1;
  const font = `'Segoe UI','Nirmala UI','Noto Sans Bengali','Helvetica Neue',Arial,sans-serif`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
<defs>
  <linearGradient id="ring" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${t.ring1}"/><stop offset="0.5" stop-color="${t.ring2}"/><stop offset="1" stop-color="${t.ring1}"/>
  </linearGradient>
  <linearGradient id="shine" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#ffffff" stop-opacity="0.18"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
  </linearGradient>
  <clipPath id="clip"><rect x="96" y="36" width="320" height="320" rx="76"/></clipPath>
  <filter id="shadow" x="-20%" y="-20%" width="140%" height="150%">
    <feDropShadow dx="0" dy="12" stdDeviation="12" flood-color="#000" flood-opacity="0.38"/>
  </filter>
  <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
    <feGaussianBlur stdDeviation="3" result="b"/>
    <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
  </filter>
</defs>
<rect width="512" height="512" fill="#ffffff"/>
<rect x="96" y="36" width="320" height="320" rx="76" fill="${t.bg2}" filter="url(#shadow)"/>
<image href="${emblemDataUri}" x="96" y="36" width="320" height="320" preserveAspectRatio="xMidYMid slice" clip-path="url(#clip)"/>
<rect x="104" y="44" width="304" height="150" rx="68" fill="url(#shine)"/>
<rect x="96" y="36" width="320" height="320" rx="76" fill="none" stroke="url(#ring)" stroke-width="7"/>
<path d="M395 78 l5 14 14 5 -14 5 -5 14 -5 -14 -14 -5 14 -5z" fill="${t.ring1}" filter="url(#glow)"/>
<text x="256" y="425" text-anchor="middle" font-family="${font}" font-weight="800" font-size="${wordSize}" letter-spacing="${spacing}" fill="${t.word}">${esc(wordText)}</text>
<rect x="196" y="450" width="120" height="4" rx="2" fill="url(#ring)"/>
</svg>`;
}
