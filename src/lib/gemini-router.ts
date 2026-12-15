import { GoogleGenAI, ThinkingLevel } from '@google/genai';

const MODEL = 'gemini-3.8-flash';

const PROMPT = `This is a scan of a J&F Machine Shop "Route Sheet" (router), maybe followed by
the part's drawing. Transcribe ONLY the route sheet pages as plain text, exactly as printed:
first the title and the header fields, then one line per operation ("NN  description"),
including anything handwritten (employee, machine, dates, check marks) on that line.
Do not summarize, translate or complete cut-off text. Write [?] for what you can't read.
If there is no route sheet, transcribe the readable text instead. If nothing is readable,
answer with an empty message.`;

/**
 * Reads a router scan with Gemini vision, for the ones plain OCR can't read.
 * Returns '' if Gemini isn't configured or fails.
 */
export async function readRouterWithGemini(buffer: Buffer, mimeType: string): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return '';
  try {
    const ai = new GoogleGenAI({ apiKey });
    const res = await ai.models.generateContent({
      model: MODEL,
      contents: [
        { role: 'user', parts: [{ inlineData: { mimeType, data: buffer.toString('base64') } }, { text: PROMPT }] },
      ],
      config: { temperature: 0, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
    });
    return (res.text ?? '').trim();
  } catch (error) {
    console.error('Gemini router read error:', error);
    return '';
  }
}
