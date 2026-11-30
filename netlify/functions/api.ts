// The Bhoomi API as one Netlify Function. /api/* is rewritten here (netlify.toml);
// documents live in Netlify Blobs, seeded from netlify/seed on first use.
import { connectLambda } from '@netlify/blobs';
import serverless from 'serverless-http';

type Handler = (event: unknown, context: unknown) => Promise<unknown>;
let handle: Handler | null = null;

export const handler = async (event: Parameters<typeof connectLambda>[0], context: unknown) => {
  connectLambda(event);
  if (!handle) {
    process.env.BHOOMI_STORE = 'blobs'; // read when the store module loads
    const { app } = await import('../../server/app');
    handle = serverless(app, { binary: ['image/*', 'application/octet-stream', 'image/vnd.dxf'] }) as Handler;
  }
  return handle(event, context);
};
