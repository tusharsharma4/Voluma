import assert from 'node:assert/strict';
import { test } from 'node:test';
import handler from '../api/gutenberg.ts';

async function request(path) {
  const response = {
    headers: new Map(),
    setHeader(name, value) { this.headers.set(name, value); },
    end(body) { this.body = body; },
  };
  await handler({ url: `/api/gutenberg?${path}`, method: 'GET', headers: {} }, response);
  return response;
}

const target = new URLSearchParams({ url: 'https://www.gutenberg.org/book' });

test('redirects are accepted only after checking the next destination', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'manual');
    if (url.hostname === 'www.gutenberg.org') return Response.redirect('https://archive.org/book');
    return new Response('text sample');
  });
  const response = await request(target);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.toString(), 'text sample');
});

test('a disallowed redirect destination is never fetched', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.redirect('https://example.com/book'));
  assert.equal((await request(target)).statusCode, 403);
  assert.equal(fetch.mock.callCount(), 1);
});

test('redirect loops end at the hop limit', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, {
    status: 302, headers: { location: '/book' },
  }));
  assert.equal((await request(target)).statusCode, 502);
  assert.equal(fetch.mock.callCount(), 6);
});

test('an oversized response without a size header is cancelled', async (t) => {
  let cancelled = false;
  let pulls = 0;
  const chunk = new Uint8Array(1024 * 1024);
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    pull(controller) { pulls++; controller.enqueue(chunk); },
    cancel() { cancelled = true; },
  })));
  const response = await request(target);
  assert.equal(response.statusCode, 413);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(cancelled, true);
  assert.ok(pulls >= 16 && pulls <= 17);
});

test('a slow fallback is aborted within its budget while usable search results survive', async (t) => {
  let fallbackAborted = false;
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    if (url.hostname === 'gutendex.com') return Response.json({ count: 1, results: [{
      id: 11, title: 'Alice in Wonderland', authors: [{ name: 'Carroll, Lewis' }],
      formats: { 'text/plain': 'https://www.gutenberg.org/ebooks/11.txt.utf-8' },
    }] });
    if (url.hostname === 'openlibrary.org') return Response.json({ docs: [] });
    return new Promise((_, reject) => signal.addEventListener('abort', () => {
      fallbackAborted = true;
      reject(signal.reason);
    }, { once: true }));
  });
  const response = await request(new URLSearchParams({ search: 'Alice in Wonderland' }));
  assert.equal(response.statusCode, 200);
  assert.equal(JSON.parse(response.body).results[0].id, 11);
  assert.equal(fallbackAborted, true);
});

test('a misleading size header cannot bypass the streaming limit', async (t) => {
  let cancelled = false;
  const chunk = new Uint8Array(1024 * 1024);
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    pull(controller) { controller.enqueue(chunk); },
    cancel() { cancelled = true; },
  }), { headers: { 'Content-Length': '10' } }));
  assert.equal((await request(target)).statusCode, 413);
  assert.equal(cancelled, true);
});

test('a fast fallback can return matches before the primary times out', async (t) => {
  let primaryAborted = false;
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    if (url.hostname === 'gutendex.com') {
      return new Promise((_, reject) => signal.addEventListener('abort', () => {
        primaryAborted = true;
        reject(signal.reason);
      }, { once: true }));
    }
    if (url.hostname === 'openlibrary.org') return Response.json({ docs: [] });
    return new Response('<li class="booklink"><a href="/ebooks/11"><span class="title">Alice</span></a></li>');
  });
  const start = performance.now();
  const response = await request('search=Alice');
  assert.equal(JSON.parse(response.body).results[0].id, 11);
  assert.ok(primaryAborted);
  assert.ok(performance.now() - start < 1500);
});
