import { createServer } from 'node:http';
import dotenv from 'dotenv';
import { createSupabaseContext, fromSupabaseUrl } from '@supabase/server';

dotenv.config();

const requiredEnvironment = [
  'SUPABASE_URL',
  'SUPABASE_PUBLISHABLE_KEY',
  'SUPABASE_JWKS_URL'
];
const missingEnvironment = requiredEnvironment.filter((name) => !process.env[name]);

if (missingEnvironment.length > 0) {
  throw new Error(`Missing required environment variables: ${missingEnvironment.join(', ')}`);
}

const port = Number(process.env.API_PORT || 3001);
const host = process.env.API_HOST || '127.0.0.1';

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('API_PORT must be an integer between 1 and 65535');
}

const issuer = fromSupabaseUrl(process.env.SUPABASE_URL);

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' }
  });
}

async function handleRequest(request) {
  const { pathname } = new URL(request.url);

  if (request.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  if (pathname === '/api/health') {
    return jsonResponse({ status: 'ok' });
  }

  if (pathname !== '/api/me') {
    return jsonResponse({ error: 'Not found' }, 404);
  }

  const { data: context, error } = await createSupabaseContext(request, {
    auth: 'user',
    issuer
  });

  if (error) {
    return jsonResponse({ error: 'Authentication required' }, error.status);
  }

  const { data, error: userError } = await context.supabase.auth.getUser();

  if (userError) {
    const status = userError.status === 401 ? 401 : 502;
    return jsonResponse({ error: 'Unable to retrieve authenticated user' }, status);
  }

  return jsonResponse({
    user: {
      id: data.user.id,
      email: data.user.email
    }
  });
}

const server = createServer(async (incoming, outgoing) => {
  try {
    const headers = new Headers();

    for (const [name, value] of Object.entries(incoming.headers)) {
      if (Array.isArray(value)) {
        value.forEach((item) => headers.append(name, item));
      } else if (value !== undefined) {
        headers.set(name, value);
      }
    }

    const request = new Request(new URL(incoming.url || '/', `http://localhost:${port}`), {
      method: incoming.method,
      headers
    });
    const response = await handleRequest(request);

    for (const [name, value] of response.headers) {
      outgoing.setHeader(name, value);
    }

    outgoing.writeHead(response.status);
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error('API request failed:', error);
    outgoing.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
    outgoing.end(JSON.stringify({ error: 'Internal server error' }));
  }
});

server.listen(port, host, () => {
  console.log(`DeadDrop API listening on http://${host}:${port}`);
});
