/**
 * Studio-quality British J.A.R.V.I.S. Text-to-Speech via Google Gemini TTS API.
 * Wraps raw 24kHz 16-bit mono PCM (audio/L16) into a standard playable WAV buffer
 * so Chrome, Safari, iPhone, iPad, and Android play it natively via <audio>.
 */

const TTS_MODELS = [
  'gemini-2.5-flash-preview-tts',
  'gemini-3.8-flash-tts',
  'gemini-2.5-flash-tts',
];

export function wrapPcmAsWav(pcmBuffer, sampleRate = 24000, channels = 1, bitsPerSample = 16) {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // Linear PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcmBuffer]);
}

function parseSampleRate(mimeType) {
  const m = String(mimeType || '').match(/rate=(\d+)/i);
  return m ? Number(m[1]) : 24000;
}

export async function synthesizeGeminiSpeech(
  text,
  { geminiApiKey, voiceName = 'Charon', ttsStyle = 'calm, refined, composed British male butler voice', modelOverride = '' } = {},
) {
  const cleanText = String(text || '').trim().slice(0, 800);
  if (!cleanText) return { ok: false, error: 'Empty text' };
  if (!geminiApiKey) return { ok: false, error: 'No Gemini API key configured.' };

  const modelsToTry = modelOverride ? [modelOverride, ...TTS_MODELS] : TTS_MODELS;
  let lastError = 'TTS request failed';

  for (const model of modelsToTry) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiApiKey)}`;
    const isV38 = model.includes('3.8');
    const promptText = isV38 ? cleanText : `Speak in a ${ttsStyle}: ${cleanText}`;

    const body = {
      contents: [{ role: 'user', parts: [{ text: promptText }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName,
            },
          },
        },
      },
    };

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (!res.ok) {
        const errBody = await res.text();
        lastError = `${model} HTTP ${res.status}: ${errBody.slice(0, 180)}`;
        continue;
      }

      const data = await res.json();
      const parts = data.candidates?.[0]?.content?.parts || [];
      const audioPart = parts.find((p) => p.inlineData?.data);
      if (!audioPart) {
        lastError = `${model} returned no audio data`;
        continue;
      }

      const rawBuf = Buffer.from(audioPart.inlineData.data, 'base64');
      const mime = audioPart.inlineData.mimeType || 'audio/L16;codec=pcm;rate=24000';
      const isWav = mime.includes('wav') || rawBuf.subarray(0, 4).toString('ascii') === 'RIFF';
      const wavBuffer = isWav ? rawBuf : wrapPcmAsWav(rawBuf, parseSampleRate(mime));

      return {
        ok: true,
        model,
        voiceName,
        mimeType: 'audio/wav',
        audioBuffer: wavBuffer,
      };
    } catch (err) {
      lastError = `${model}: ${err.message}`;
    }
  }

  return { ok: false, error: lastError };
}
