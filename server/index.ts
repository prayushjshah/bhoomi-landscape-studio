import 'dotenv/config';
import { app } from './app';
import { initBlocks } from './blocks';
import { geminiStatus } from './gemini';
import { species } from './store';

const PORT = Number(process.env.PORT ?? 8787);

void initBlocks();

app.listen(PORT, async () => {
  const g = geminiStatus();
  console.log(`Bhoomi API on http://localhost:${PORT} · Gemini ${g.geminiConfigured ? `on (${g.reasoningModel} / ${g.fastModel})` : 'off — rules engine'} · ${(await species.all()).length} species`);
});
