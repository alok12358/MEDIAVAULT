// Bounded HTTP range reads with ordered writes and backpressure.
const { once } = require('node:events');
const http = require('http');
const https = require('https');
const { spawn } = require('child_process');
const { getFfmpegPath } = require('./binManager');

const DEFAULT_CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB chunks
const CHUNK_TIMEOUT_MS = 25000; // 25s timeout per range chunk
const DEFAULT_FIRST_BYTE_TIMEOUT_MS = process.platform === 'linux' ? 30000 : 12000; // 30s on Linux (WARP proxy is slow), 12s on Windows

function getActiveProxy() {
  return process.env.YOUTUBE_PROXY ||
         process.env.HTTP_PROXY ||
         process.env.HTTPS_PROXY ||
         (process.platform === 'linux' ? 'http://127.0.0.1:8118' : null);
}

function validateRange(status, header, start, end, total) {
  // Some origins return 200 when the request covers the entire resource.
  if (status === 200 && start === 0 && end + 1 === total && !header) return;
  const range = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(header || '');
  if (status !== 206 || !range || +range[1] !== start || +range[2] !== end ||
      (total && +range[3] !== total)) throw new Error('Unexpected Content-Range');
}

function fetchRangeChunkCurl(url, start, end, proxy = null, abortSignal = null, total) {
  return new Promise((resolve, reject) => {
    if (abortSignal && abortSignal.aborted) {
      return reject(new Error('Aborted'));
    }

    const args = [
      ...(proxy ? ['-x', proxy] : []),
      '-r', `${start}-${end}`,
      '-s', '--dump-header', '-', '--suppress-connect-headers',
      '--max-time', String(Math.round(CHUNK_TIMEOUT_MS / 1000)),
      '--fail', '--max-filesize', String(end - start + 1),
      url,
    ];

    let killed = false;
    const proc = spawn('curl', args, {stdio:['ignore','pipe','ignore']});
    let received = 0;
    const chunks = [];

    const onAbort = () => {
      if (!killed) {
        killed = true;
        try { proc.kill('SIGKILL'); } catch (_) {}
      }
    };

    if (abortSignal) {
      abortSignal.addEventListener('abort', onAbort, { once: true });
    }

    proc.stdout.on('data', (chunk) => {
      received += chunk.length;
      if (received > (end - start + 1) + 32768) return onAbort();
      chunks.push(chunk);
    });

    proc.on('close', (code) => {
      if (abortSignal) {
        abortSignal.removeEventListener('abort', onAbort);
      }
      if (killed) {
        return reject(new Error('Range chunk fetch aborted'));
      }
      if (code !== 0) {
        return reject(new Error(`curl range fetch failed with exit code ${code}`));
      }
      const data = Buffer.concat(chunks);
      const split = data.indexOf('\r\n\r\n');
      if (split < 0 || split > 32768) return reject(new Error('Missing response headers'));
      const headers = data.toString('latin1', 0, split);
      const status = Number(/^HTTP\/\S+ (\d+)/.exec(headers)?.[1]);
      const range = /^content-range:\s*([^\r\n]+)/im.exec(headers)?.[1];
      try { validateRange(status, range, start, end, total); }
      catch (error) { return reject(error); }
      resolve(data.subarray(split + 4));
    });

    proc.on('error', (err) => {
      if (abortSignal) {
        abortSignal.removeEventListener('abort', onAbort);
      }
      reject(err);
    });
  });
}

const httpsKeepAliveAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 16,
  maxFreeSockets: 8,
  keepAliveMsecs: 60000,
  timeout: CHUNK_TIMEOUT_MS,
});

/**
 * Fetch a single range chunk using Node https with persistent keep-alive.
 * Reuses the existing TLS socket to bypass process spawn and TLS handshake delays.
 */
function fetchRangeChunkNode(url, start, end, abortSignal, total) {
  return new Promise((resolve, reject) => {
    if (abortSignal && abortSignal.aborted) {
      return reject(new Error('Aborted'));
    }

    let parsed;
    try {
      parsed = new URL(url);
    } catch (e) {
      return reject(e);
    }

    const options = {
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
      path: parsed.pathname + parsed.search,
      method: 'GET',
      headers: {
        'Range': `bytes=${start}-${end}`,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': '*/*',
        'Connection': 'keep-alive',
      },
      agent: parsed.protocol === 'https:' ? httpsKeepAliveAgent : undefined,
      timeout: CHUNK_TIMEOUT_MS,
    };

    let settled = false;
    let req;

    const onAbort = () => {
      if (!settled) {
        settled = true;
        if (req) {
          try { req.destroy(new Error('Aborted')); } catch (_) {}
        }
        reject(new Error('Range chunk fetch aborted'));
      }
    };

    if (abortSignal) {
      abortSignal.addEventListener('abort', onAbort, { once: true });
    }

    const httpModule = parsed.protocol === 'https:' ? https : http;
    req = httpModule.request(options, (res) => {
      try {
        validateRange(res.statusCode, res.headers['content-range'], start, end, total);
      } catch (error) {
        settled = true;
        abortSignal?.removeEventListener('abort', onAbort);
        res.destroy();
        return reject(error);
      }

      const chunks = [];
      let received = 0;
      res.on('data', c => {
        received += c.length;
        if (received > end - start + 1) res.destroy(new Error('Oversized range'));
        else chunks.push(c);
      });
      res.on('end', () => {
        if (!settled) {
          settled = true;
          if (abortSignal) abortSignal.removeEventListener('abort', onAbort);
          resolve(Buffer.concat(chunks));
        }
      });
      res.on('error', (err) => {
        if (!settled) {
          settled = true;
          if (abortSignal) abortSignal.removeEventListener('abort', onAbort);
          reject(err);
        }
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error(`Node range fetch timed out (${CHUNK_TIMEOUT_MS}ms)`));
    });

    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        if (abortSignal) abortSignal.removeEventListener('abort', onAbort);
        reject(err);
      }
    });

    req.end();
  });
}

async function streamRangeToSocket(url, totalSize, socket, chunkSize, proxy, abortSignal, label = 'STREAM', onFirstChunk) {
  let offset = 0;
  let chunkIndex = 0;

  // Use consistent chunk size (default 2 MB). On production with WARP proxy,
  // large adaptive chunks (4 MB) can overwhelm the slow proxy.
  const effectiveChunkSize = chunkSize || DEFAULT_CHUNK_SIZE;

  function getChunkRange(currentOffset) {
    // Start playback or the browser transfer without waiting on a full 2 MiB.
    const size = currentOffset ? effectiveChunkSize : Math.min(effectiveChunkSize, 256 * 1024);
    const end = Math.min(currentOffset + size - 1, totalSize - 1);
    return { end, size: end - currentOffset + 1 };
  }

  async function fetchChunkWithRetry(start, end, idx) {
    let attempts = 0;
    const maxAttempts = 3;
    while (attempts < maxAttempts) {
      attempts++;
      try {
        const data = proxy
          ? await fetchRangeChunkCurl(url, start, end, proxy, abortSignal, totalSize)
          : await fetchRangeChunkNode(url, start, end, abortSignal, totalSize);
        if (data.length !== end - start + 1) throw new Error('Incomplete range');
        return data;
      } catch (err) {
        if (abortSignal && abortSignal.aborted) throw err;
        if (attempts >= maxAttempts) {
          throw new Error(`[${label}] Failed chunk ${idx} (${start}-${end}) after ${maxAttempts} attempts: ${err.message}`);
        }
        await new Promise(r => setTimeout(r, 200));
      }
    }
    throw new Error(`[${label}] Received empty chunk ${idx} for range ${start}-${end}`);
  }

  if (totalSize <= 0) {
    if (!socket.destroyed) socket.end();
    return;
  }

  // Overlap network reads but commit bytes in order. Never refill while blocked.
  const pending = [];
  const stop = new AbortController();
  const cancel = () => stop.abort();
  socket.once('close', cancel);
  const parent = abortSignal;
  parent?.addEventListener('abort', cancel, { once: true });
  if (parent?.aborted || socket.destroyed) cancel();
  abortSignal = stop.signal;
  try {
    while (!abortSignal.aborted && (pending.length || offset < totalSize)) {
      while (pending.length < 2 && offset < totalSize) {
        const { end } = getChunkRange(offset);
        // A later range can fail before the first one settles.
        pending.push(fetchChunkWithRetry(offset, end, ++chunkIndex)
          .then(data => ({ data }), error => ({ error })));
        offset = end + 1;
      }
      const { data, error } = await pending.shift();
      if (abortSignal.aborted) return;
      if (error) throw error;
      if (onFirstChunk) {
        onFirstChunk();
        onFirstChunk = null;
      }
      if (!socket.write(data) && !abortSignal.aborted) {
        await new Promise(resolve => {
          function resume() {
            socket.off('drain', resume);
            abortSignal.removeEventListener('abort', resume);
            resolve();
          }
          socket.once('drain', resume);
          abortSignal.addEventListener('abort', resume, { once: true });
        });
      }
    }
    if (!socket.destroyed && !abortSignal.aborted) socket.end();
  } finally {
    cancel();
    parent?.removeEventListener('abort', cancel);
    socket.off('close', cancel);
  }
}

// Feed the two tracks concurrently. FFmpeg copies video packets without re-encoding.
// A progressive MP4 goes straight to the browser and needs no child process.
async function streamWithRangeMux(opts) {
  const {
    videoUrl, audioUrl, audioOnly = false, progressive = false, res, filename,
    contentType = 'video/mp4', chunkSize = DEFAULT_CHUNK_SIZE,
    proxy = getActiveProxy(), firstByteTimeoutMs = DEFAULT_FIRST_BYTE_TIMEOUT_MS,
  } = opts;
  const inputs = audioOnly ? [[audioUrl, opts.audioClen]] :
    progressive ? [[videoUrl, opts.videoClen]] : [[videoUrl, opts.videoClen], [audioUrl, opts.audioClen]];
  for (const input of inputs) {
    input[1] = Number(input[0]?.match(/[?&]clen=(\d+)/i)?.[1] || input[1]);
    if (!input[0] || !Number.isSafeInteger(input[1]) || input[1] <= 0) throw new Error('Unknown stream length');
  }
  if (res.destroyed) return {cancelled:true};
  const controller = new AbortController();
  const {signal} = controller;
  let proc, sent = false, bytesSent = 0;
  function stop(reason) {
    controller.abort(reason);
    if (proc && proc.exitCode === null && !proc.killed) proc.kill('SIGKILL');
  }
  function onClose() { if (!res.writableEnded) stop(new Error('Client disconnected')); }
  res.once('close', onClose);
  const timer = setTimeout(() => stop(new Error('Timed out waiting for media')), firstByteTimeoutMs);
  function start() {
    signal.throwIfAborted();
    clearTimeout(timer);
    sent = true;
    res.writeHead(200, {
      'Content-Type':contentType,
      'Content-Disposition':`attachment; filename="${filename.replace(/[^a-zA-Z0-9_.-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      ...(progressive ? {'Content-Length':inputs[0][1]} : {}),
      'Cache-Control':'no-store, no-transform',
      'X-Accel-Buffering':'no',
    });
    opts.onHeadersReady?.();
  }
  try {
    if (progressive && !audioOnly) {
      await streamRangeToSocket(videoUrl, inputs[0][1], res, chunkSize, proxy, signal, 'MP4', start);
      signal.throwIfAborted();
      return {bytesSent:inputs[0][1]};
    }
    const mux = contentType === 'video/x-matroska' ? ['-f','matroska']
      : ['-bsf:a','aac_adtstoasc','-movflags','frag_keyframe+empty_moov+default_base_moof','-f','mp4'];
    const args = ['-nostdin','-loglevel','error','-xerror',
      ...inputs.flatMap((_, i) => ['-i','pipe:' + (3 + i)]),
      ...(audioOnly ? ['-map','0:a:0','-vn','-c:a','libmp3lame','-b:a','320k','-f','mp3']
        : ['-map','0:v:0','-map','1:a:0','-c','copy', ...mux]), 'pipe:1'];
    proc = spawn(getFfmpegPath(), args, {stdio:['ignore','pipe','ignore', ...inputs.map(() => 'pipe')]});
    const completed = new Promise((resolve, reject) => {
      proc.once('error', reject);
      proc.once('close', code => code === 0 ? resolve() : reject(new Error('Media conversion failed')));
    });
    const readers = inputs.map(([url, length], i) => {
      const pipe = proc.stdio[i + 3];
      pipe.once('error', stop);
      return streamRangeToSocket(url, length, pipe, chunkSize, proxy, signal, 'Track ' + i);
    });
    const forward = async () => {
      for await (const chunk of proc.stdout) {
        signal.throwIfAborted();
        if (!sent) start();
        bytesSent += chunk.length;
        if (!res.write(chunk)) await once(res, 'drain', {signal});
      }
    };
    await Promise.all([completed, ...readers, forward()]);
    signal.throwIfAborted();
    if (!bytesSent) throw new Error('Empty conversion');
    res.end();
    return {bytesSent};
  } catch (error) {
    if (res.destroyed) return {cancelled:true};
    if (sent) res.destroy();
    throw signal.reason || error;
  } finally {
    clearTimeout(timer);
    res.off('close', onClose);
    stop();
  }
}

module.exports = {streamRangeToSocket, streamWithRangeMux, fetchRangeChunkCurl, DEFAULT_FIRST_BYTE_TIMEOUT_MS};
