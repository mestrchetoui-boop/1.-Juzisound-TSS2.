import express from 'express';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';

interface PhraseCatalogItem {
  id: string;
  startNote: string;
  endNote: string;
  durationSec: number;
  movementScore: number;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '50mb' }));

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  app.get('/api/neural/status', (_req, res) => {
    const hasReplicate = Boolean(process.env.REPLICATE_API_TOKEN?.trim());
    const hasHf = Boolean(process.env.HF_API_TOKEN?.trim());
    res.json({
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      neuralConfigured: hasReplicate || hasHf,
      provider: hasReplicate ? 'replicate' : hasHf ? 'huggingface' : null,
    });
  });

  app.post('/api/gemini/select-phrases', async (req, res) => {
    try {
      const {
        singerNotes,
        singerEndingNote,
        maqam,
        styleName,
        phraseCatalog,
      } = req.body as {
        singerNotes?: { note?: string; labelAr?: string; durationSec?: number }[];
        singerEndingNote?: string;
        maqam?: string;
        styleName?: string;
        phraseCatalog?: PhraseCatalogItem[];
      };

      if (!Array.isArray(phraseCatalog) || phraseCatalog.length === 0) {
        res.status(400).json({ error: 'EMPTY_PHRASE_CATALOG' });
        return;
      }

      const validIds = new Set(phraseCatalog.map((p) => p.id));
      const prompt = `You are a master Arabic Maqam maestro and live accompanist choosing real recorded instrumental phrases to answer a singer immediately in a live hafla/mawal.
Instrument / Style: "${styleName || 'Oriental Taqsim'}"
Detected Maqam: "${maqam || 'Bayati'}"
Singer phrase notes: ${JSON.stringify(singerNotes || [])}
Singer ending resting note (الركوز): "${singerEndingNote || 'unknown'}"

Available real recorded phrases from the original musician (each 2-4 seconds, uncut, authentic tone):
${JSON.stringify(phraseCatalog)}

Select the BEST sequence of 2 to 3 DISTINCT phrase IDs from the catalog that:
1. Start smoothly near the singer's ending note or tonic feel (natural call-and-response).
2. Connect smoothly to each other (previous endNote close to next startNote).
3. Resolve gracefully on a traditional Arabic cadence (قفلة شرقية).
Only use IDs that exist verbatim in phraseCatalog.`;

      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input: prompt,
        store: false,
        generation_config: {
          thinking_level: 'minimal',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              selectedPhraseIds: {
                type: 'array',
                items: { type: 'string' },
              },
              maqamAnalysis: { type: 'string' },
              transitionNote: { type: 'string' },
            },
            required: ['selectedPhraseIds', 'maqamAnalysis'],
          },
        },
      });

      const raw = JSON.parse(interaction.output_text?.trim() || '{}');
      const filteredIds = Array.isArray(raw.selectedPhraseIds)
        ? raw.selectedPhraseIds.filter((id: unknown): id is string => typeof id === 'string' && validIds.has(id)).slice(0, 3)
        : [];

      if (filteredIds.length === 0) {
        res.status(502).json({ error: 'NO_VALID_PHRASES_SELECTED' });
        return;
      }

      res.json({
        selectedPhraseIds: filteredIds,
        maqamAnalysis: typeof raw.maqamAnalysis === 'string' ? raw.maqamAnalysis : '',
        transitionNote: typeof raw.transitionNote === 'string' ? raw.transitionNote : '',
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gemini phrase selection failed';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/gemini/maqam-compose', async (req, res) => {
    try {
      const { notes, maqam, styleName, singerPhrase } = req.body;
      const prompt = `You are a master eastern musician and maestro of Arabic Maqam. The musician is playing a traditional instrument (like Nay, Oud, or Violin) matching the maqam ${maqam || 'Bayati'} and style "${styleName || 'Taqsim'}".
The singer recently sang notes: ${JSON.stringify(notes || [])}. Singer phrase: "${singerPhrase || 'General Mawal'}".
Compose an exquisite humanized eastern answering melody (رد ومحاسبة) with microtonal quarter-tones, grace notes (عُرب), portamento timings (40-80ms), and expressive cadence notes. Return a JSON response with:
- "replyNotes": array of objects [{ "note": "C4", "hz": 261.63, "durationSec": 0.5, "ornament": "mordent" }]
- "maqamAnalysis": string describing the maqam phrasing and emotion in Arabic.
- "advice": short performance advice in Arabic.`;

      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input: prompt,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              replyNotes: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    note: { type: 'string' },
                    hz: { type: 'number' },
                    durationSec: { type: 'number' },
                    ornament: { type: 'string' },
                  },
                  required: ['note', 'hz', 'durationSec'],
                },
              },
              maqamAnalysis: { type: 'string' },
              advice: { type: 'string' },
            },
            required: ['replyNotes', 'maqamAnalysis'],
          },
        },
      });

      const jsonStr = interaction.output_text?.trim() || '{}';
      res.json(JSON.parse(jsonStr));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gemini composition failed';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/neural/musicgen', async (req, res) => {
    const replicateToken = process.env.REPLICATE_API_TOKEN?.trim();
    const hfToken = process.env.HF_API_TOKEN?.trim();

    if (!replicateToken && !hfToken) {
      res.status(503).json({
        error: 'NEURAL_NOT_CONFIGURED',
        fallback: true,
        message: 'No cloud MusicGen token configured in server secrets (REPLICATE_API_TOKEN or HF_API_TOKEN).',
      });
      return;
    }

    const { audioBase64, mimeType, maqam, instrumentName, durationSec, singerNotes } = req.body as {
      audioBase64?: string;
      mimeType?: string;
      maqam?: string;
      instrumentName?: string;
      durationSec?: number;
      singerNotes?: string[];
    };

    const safeDuration = Math.max(4, Math.min(8, Math.round(Number(durationSec) || 6)));
    const prompt = `Authentic solo Arabic ${instrumentName || 'Nay flute'} emotional taqsim response in Maqam ${maqam || 'Bayati'}, expressive microtonal ornamentation, natural acoustic studio reverb, live concert solo melody answering the vocalist${
      Array.isArray(singerNotes) && singerNotes.length > 0 ? ` (${singerNotes.join(', ')})` : ''
    }, no drums, no percussion, pure solo acoustic instrument.`;

    try {
      if (replicateToken) {
        const input: Record<string, unknown> = {
          model_version: 'stereo-melody-large',
          prompt,
          duration: safeDuration,
          output_format: 'wav',
          normalization_strategy: 'loudness',
        };
        if (audioBase64 && mimeType) {
          input.input_audio = `data:${mimeType};base64,${audioBase64}`;
        }

        const createRes = await fetch('https://api.replicate.com/v1/models/meta/musicgen/predictions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${replicateToken}`,
            'Content-Type': 'application/json',
            Prefer: 'wait=20',
          },
          body: JSON.stringify({ input }),
        });

        if (!createRes.ok) {
          const text = await createRes.text().catch(() => '');
          res.status(502).json({ error: `REPLICATE_ERR_${createRes.status}`, detail: text.slice(0, 200), fallback: true });
          return;
        }

        let pred = (await createRes.json()) as {
          id?: string;
          status?: string;
          output?: string | string[];
          urls?: { get?: string };
        };

        const deadline = Date.now() + 24000;
        while ((pred.status === 'starting' || pred.status === 'processing') && pred.urls?.get && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 1200));
          const pollRes = await fetch(pred.urls.get, {
            headers: { Authorization: `Bearer ${replicateToken}` },
          });
          if (!pollRes.ok) break;
          pred = (await pollRes.json()) as typeof pred;
        }

        const outUrl = Array.isArray(pred.output) ? pred.output[0] : pred.output;
        if (pred.status === 'succeeded' && typeof outUrl === 'string' && outUrl.startsWith('http')) {
          const audioRes = await fetch(outUrl);
          if (audioRes.ok) {
            const arr = Buffer.from(await audioRes.arrayBuffer());
            const outMime = audioRes.headers.get('content-type') || 'audio/wav';
            res.json({
              audioBase64: arr.toString('base64'),
              mimeType: outMime,
              provider: 'replicate',
              prompt,
            });
            return;
          }
        }

        res.status(504).json({ error: 'REPLICATE_TIMEOUT_OR_FAILED', status: pred.status, fallback: true });
        return;
      }

      if (hfToken) {
        const hfRes = await fetch('https://api-inference.huggingface.co/models/facebook/musicgen-melody', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${hfToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ inputs: prompt }),
        });

        if (!hfRes.ok) {
          const text = await hfRes.text().catch(() => '');
          res.status(502).json({ error: `HF_ERR_${hfRes.status}`, detail: text.slice(0, 200), fallback: true });
          return;
        }

        const arr = Buffer.from(await hfRes.arrayBuffer());
        const outMime = hfRes.headers.get('content-type') || 'audio/wav';
        res.json({
          audioBase64: arr.toString('base64'),
          mimeType: outMime,
          provider: 'huggingface',
          prompt,
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Cloud neural generation failed';
      res.status(500).json({ error: msg, fallback: true });
    }
  });

  const vite = await createViteServer({
    server: { middlewareMode: true, port: 3000 },
    appType: 'spa',
  });

  app.use(vite.middlewares);

  app.listen(3000, '0.0.0.0', () => {
    console.log('Server running on http://0.0.0.0:3000');
  });
}

startServer();
