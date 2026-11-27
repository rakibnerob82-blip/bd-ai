import { GoogleGenAI, Modality } from "@google/genai";

type Phase = "listening" | "thinking" | "speaking";

export type LiveVoiceOptions = {
  getGender: () => "female" | "male";
  onPhase: (phase: Phase) => void;
  onUserText: (text: string) => void;
  onReplyText: (text: string) => void;
  onTurn: (userText: string, replyText: string) => void;
  onError: (message: string) => void;
  onClosed: () => void;
};

export type LiveVoice = {
  start: () => Promise<void>;
  stop: () => void;
  interrupt: () => void;
};

// মাইকের শব্দকে 16kHz 16-bit PCM-এ বদলে ছোট ছোট টুকরো করে পাঠায়
const WORKLET_CODE = `
class PCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Int16Array(1280);
    this.n = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      const s = Math.max(-1, Math.min(1, ch[i]));
      this.buf[this.n++] = s < 0 ? s * 32768 : s * 32767;
      if (this.n === this.buf.length) {
        this.port.postMessage(this.buf.slice().buffer);
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor("pcm-processor", PCMProcessor);
`;

export function createLiveVoice(opts: LiveVoiceOptions): LiveVoice {
  let session: any = null;
  let stopped = false;
  let micStream: MediaStream | null = null;
  let inCtx: AudioContext | null = null;
  let outCtx: AudioContext | null = null;
  let workletNode: AudioWorkletNode | null = null;

  let nextStart = 0;
  const active = new Set<AudioBufferSourceNode>();

  let turnComplete = false;
  let ignoreAudio = false;
  let inputText = "";
  let outputText = "";
  let phase: Phase = "listening";

  function setPhase(p: Phase) {
    if (p !== phase) {
      phase = p;
      opts.onPhase(p);
    }
  }

  function stopPlayback() {
    active.forEach((src) => {
      src.onended = null;
      try {
        src.stop();
      } catch {}
    });
    active.clear();
    nextStart = 0;
  }

  function playChunk(b64: string) {
    if (!outCtx) return;

    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

    const view = new DataView(bytes.buffer);
    const n = Math.floor(bytes.length / 2);
    if (n === 0) return;

    const buffer = outCtx.createBuffer(1, n, 24000);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < n; i++) {
      channel[i] = view.getInt16(i * 2, true) / 32768;
    }

    const src = outCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(outCtx.destination);

    const startAt = Math.max(outCtx.currentTime + 0.03, nextStart);
    src.start(startAt);
    nextStart = startAt + buffer.duration;

    active.add(src);
    src.onended = () => {
      active.delete(src);
      if (active.size === 0 && turnComplete && !stopped) {
        setPhase("listening");
      }
    };
  }

  function flushTurn() {
    const u = inputText.trim();
    const a = outputText.trim();
    inputText = "";
    outputText = "";
    if (u || a) opts.onTurn(u, a);
  }

  function handleMessage(msg: any) {
    const sc = msg?.serverContent;
    if (!sc || stopped) return;

    // ব্যবহারকারী মাঝখানে কথা বললে AI থেমে যায়
    if (sc.interrupted) {
      stopPlayback();
      ignoreAudio = false;
      turnComplete = false;
      flushTurn();
      setPhase("listening");
      return;
    }

    // ব্যবহারকারী যা বলছে (লেখা আকারে)
    const inText = sc.inputTranscription?.text;
    if (inText) {
      if (outputText) flushTurn();
      if (!inputText) {
        opts.onReplyText("");
        ignoreAudio = false;
      }
      inputText += inText;
      opts.onUserText(inputText.trim());
    }

    // AI-এর কণ্ঠের টুকরো: আসামাত্র বাজানো হয়
    const parts = sc.modelTurn?.parts;
    if (Array.isArray(parts)) {
      for (const p of parts) {
        const data = p?.inlineData?.data;
        if (data && !ignoreAudio) {
          turnComplete = false;
          playChunk(data);
          setPhase("speaking");
        }
      }
    }

    // AI যা বলছে (লেখা আকারে)
    const outText = sc.outputTranscription?.text;
    if (outText) {
      outputText += outText;
      opts.onReplyText(outputText.trim());
    }

    if (sc.turnComplete) {
      turnComplete = true;
      ignoreAudio = false;
      flushTurn();
      if (active.size === 0) setPhase("listening");
    }
  }

  function cleanup() {
    stopped = true;

    stopPlayback();

    try {
      session?.close();
    } catch {}
    session = null;

    try {
      workletNode?.port.close();
      workletNode?.disconnect();
    } catch {}
    workletNode = null;

    micStream?.getTracks().forEach((t) => t.stop());
    micStream = null;

    inCtx?.close().catch(() => {});
    outCtx?.close().catch(() => {});
    inCtx = null;
    outCtx = null;
  }

  async function start() {
    stopped = false;

    const check = () => {
      if (stopped) throw new Error("বন্ধ করা হয়েছে");
    };

    try {
      // ১. সার্ভার থেকে সাময়িক টোকেন
      const res = await fetch("/api/live-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gender: opts.getGender() }),
      });
      const data = await res.json().catch(() => null);
      check();

      if (!res.ok || !data?.token) {
        throw new Error(data?.error || `টোকেন পাওয়া যায়নি (${res.status})`);
      }

      // ২. মাইক
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      check();

      inCtx = new AudioContext({ sampleRate: 16000 });
      outCtx = new AudioContext({ sampleRate: 24000 });
      await inCtx.resume();
      await outCtx.resume();

      const url = URL.createObjectURL(
        new Blob([WORKLET_CODE], { type: "application/javascript" })
      );
      await inCtx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      check();

      // ৩. Gemini Live-এর সঙ্গে সংযোগ
      const ai = new GoogleGenAI({
        apiKey: data.token,
        httpOptions: { apiVersion: "v1alpha" },
      });

      session = await ai.live.connect({
        model: data.model,
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: data.systemInstruction,
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: data.voiceName } },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
        callbacks: {
          onopen: () => {},
          onmessage: (m: any) => handleMessage(m),
          onerror: (e: any) => {
            if (!stopped) {
              opts.onError("Live সংযোগে সমস্যা: " + (e?.message || "অজানা"));
            }
          },
          onclose: (e: any) => {
            if (!stopped) {
              cleanup();
              opts.onError(
                "Live সংযোগ বন্ধ হয়ে গেছে" + (e?.reason ? ": " + e.reason : "")
              );
              opts.onClosed();
            }
          },
        },
      });
      check();

      // ৪. মাইকের অডিও স্ট্রিম করা শুরু
      const source = inCtx.createMediaStreamSource(micStream);
      workletNode = new AudioWorkletNode(inCtx, "pcm-processor");

      workletNode.port.onmessage = (e: MessageEvent) => {
        if (stopped || !session) return;

        const bytes = new Uint8Array(e.data as ArrayBuffer);
        let bin = "";
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);

        try {
          session.sendRealtimeInput({
            audio: { data: btoa(bin), mimeType: "audio/pcm;rate=16000" },
          });
        } catch {}
      };

      const mute = inCtx.createGain();
      mute.gain.value = 0;
      source.connect(workletNode);
      workletNode.connect(mute);
      mute.connect(inCtx.destination);

      phase = "thinking";
      setPhase("listening");
    } catch (e) {
      cleanup();
      throw e;
    }
  }

  function stop() {
    cleanup();
  }

  // স্ক্রিনে ট্যাপ করলে AI-এর কথা থামানো
  function interrupt() {
    stopPlayback();
    if (!turnComplete) ignoreAudio = true;
    setPhase("listening");
  }

  return { start, stop, interrupt };
}