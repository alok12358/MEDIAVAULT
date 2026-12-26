/**
 * MediaVault — High-Performance Range Streamer & DASH Muxer
 * 
 * Bypasses YouTube's CDN throttling on high-resolution DASH streams (720p/1080p)
 * by fetching media using bounded HTTP Range requests over Privoxy/WARP, then
 * muxing video + audio on-the-fly via FFmpeg into a fragmented MP4 stream.
 * 
 * Features:
 * - In-process ephemeral HTTP bridge on 127.0.0.1:0
 * - Bounded memory usage (at most 2 chunks / 4 MB in flight per stream)
 * - Strict backpressure handling (socket.write & drain)
 * - Zero full-file disk buffering
 * - Automatic cancellation & process cleanup on client disconnect
 * - Clean error propagation to trigger fallback if needed
 */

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

/**
 * Fetch a single range chunk using curl for maximum proxy compatibility and speed
 */
function fetchRangeChunkCurl(url, start, end, proxy = null, abortSignal = null) {
  return new Promise((resolve, reject) => {
    if (abortSignal && abortSignal.aborted) {
      return reject(new Error('Aborted'));
    }

    const args = [
      ...(proxy ? ['-x', proxy] : []),
      '-r', `${start}-${end}`,
      '-s',
      '--max-time', String(Math.round(CHUNK_TIMEOUT_MS / 1000)),
      '--fail', '--max-filesize', String(end - start + 1),
      url,
    ];

    let killed = false;
    const proc = spawn('curl', args, { maxBuffer: 10 * 1024 * 1024 });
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
      resolve(data);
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
function fetchRangeChunkNode(url, start, end, abortSignal = null) {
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
      if (res.statusCode !== 200 && res.statusCode !== 206) {
        settled = true;
        if (abortSignal) abortSignal.removeEventListener('abort', onAbort);
        res.resume();
        return reject(new Error(`Node range fetch returned status ${res.statusCode}`));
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

/**
 * Probe Content-Length of a signed Google Video URL
 */
async function probeContentLength(url, proxy = null) {
  // 1. Try URL clen parameter
  const match = url.match(/[?&]clen=(\d+)/i);
  if (match) {
    const clen = parseInt(match[1], 10);
    if (clen > 0) return clen;
  }

  // 2. Range probe 0-1023
  try {
    const chunk = await fetchRangeChunkCurl(url, 0, 1023, proxy);
    // If successful, estimate or read headers if possible
    if (chunk && chunk.length > 0) {
      return null;
    }
  } catch (_) {}

  return null;
}

/**
 * Streams range chunks to an HTTP client socket with consistent chunk sizing and lookahead prefetching.
 * Uses consistent chunk size (default 2 MB) to prevent overwhelming slow proxies like WARP.
 * A 1-chunk sliding window lookahead keeps network saturation continuous with strictly bounded memory (~4 MB).
 */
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
        let data;
        if (!proxy) {
          try {
            data = await fetchRangeChunkNode(url, start, end, abortSignal);
          } catch (nodeErr) {
            if (abortSignal && abortSignal.aborted) throw nodeErr;
            data = await fetchRangeChunkCurl(url, start, end, proxy, abortSignal);
          }
        } else {
          data = await fetchRangeChunkCurl(url, start, end, proxy, abortSignal);
        }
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

/**
 * Main Range Muxer Pipeline:
 * Muxes remote video and audio streams via in-process ephemeral HTTP server and FFmpeg.
 * Pipes fragmented MP4 directly to Express response.
 *
 * @param {object} opts
 * @param {string} opts.videoUrl - Signed YouTube video CDN URL
 * @param {string} opts.audioUrl - Signed YouTube audio CDN URL
 * @param {object} opts.res - Express response object
 * @param {string} opts.filename - Clean attachment filename
 * @param {string} [opts.contentType='video/mp4'] - MIME type
 * @param {number} [opts.chunkSize=DEFAULT_CHUNK_SIZE] - Range chunk size in bytes
 * @param {function} [opts.onHeadersReady] - Callback invoked when stream is verified ready
 */
function streamWithRangeMux(opts) {
  const {
    videoUrl,
    audioUrl,
    res,
    filename,
    contentType = 'video/mp4',
    chunkSize = DEFAULT_CHUNK_SIZE,
    firstByteTimeoutMs = DEFAULT_FIRST_BYTE_TIMEOUT_MS,
    onHeadersReady,
  } = opts;

  return new Promise(async (resolve, reject) => {
    if (!videoUrl || !res) {
      return reject(new Error('Missing required parameters for streamWithRangeMux'));
    }

    const proxy = opts.proxy === undefined ? getActiveProxy() : opts.proxy;
    const abortController = new AbortController();
    let isCleanedUp = false;
    let ffmpegProc = null;
    let ephemeralServer = null;
    let headersSentToClient = false;
    let bytesSentToClient = 0;
    let firstByteTimer = null;

    // 1. Resolve content lengths
    const vClen = Number(videoUrl.match(/[?&]clen=(\d+)/i)?.[1] || opts.videoClen);
    const aClen = audioUrl ? (opts.audioClen || parseInt(audioUrl.match(/[?&]clen=(\d+)/i)?.[1] || '0', 10)) : null;

    if (!Number.isSafeInteger(vClen) || vClen <= 0 || (audioUrl && !aClen)) {
      return reject(new Error('Could not parse clen for video or audio stream'));
    }

    const cleanup = () => {
      if (isCleanedUp) return;
      isCleanedUp = true;

      if (firstByteTimer) {
        clearTimeout(firstByteTimer);
        firstByteTimer = null;
      }

      abortController.abort();

      if (ffmpegProc && ffmpegProc.exitCode === null) {
        try { ffmpegProc.kill('SIGKILL'); } catch (_) {}
      }

      if (ephemeralServer) {
        try { ephemeralServer.close(); } catch (_) {}
      }
    };

    // Client abort handler
    const onClientClose = () => {
      cleanup();
      if (!res.writableEnded) resolve({ cancelled: true });
    };
    res.on('close', onClientClose);

    function sendClientHeadersOnce() {
      if (headersSentToClient || res.headersSent) return;
      headersSentToClient = true;

      const encodedFilename = encodeURIComponent(filename).replace(/['()]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
      const asciiFilename = filename.replace(/[^a-zA-Z0-9_.-]/g, '_').replace(/_+/g, '_');

      try {
        res.writeHead(200, {
          'Content-Type': contentType,
          'Content-Disposition': `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodedFilename}`,
          'Access-Control-Expose-Headers': 'Content-Disposition, Content-Type',
          'X-Accel-Buffering': 'no',
          'Cache-Control': 'no-cache, no-transform',
        });
      } catch (_) {}

      if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
      }

      if (typeof onHeadersReady === 'function') {
        try { onHeadersReady(); } catch (_) {}
      }
    }

    try {
      // A complete MP4 needs neither the local HTTP bridge nor an FFmpeg child.
      // Delay headers until the first validated range so the fallback can still run.
      if (opts.progressive && !audioUrl) {
        firstByteTimer = setTimeout(() => {
          cleanup();
          reject(new Error('Progressive first-byte timeout'));
        }, firstByteTimeoutMs);
        await streamRangeToSocket(videoUrl, vClen, res, chunkSize, proxy, abortController.signal, 'MP4', () => {
          clearTimeout(firstByteTimer);
          res.setHeader('Content-Length', vClen);
          sendClientHeadersOnce();
        });
        cleanup();
        res.removeListener('close', onClientClose);
        return resolve({ bytesSent: res.writableEnded ? vClen : 0 });
      }

      // 2. Setup ephemeral HTTP server on localhost
      ephemeralServer = http.createServer(async (req, clientRes) => {
        try {
          if (req.url === '/video') {
            clientRes.writeHead(200, {
              'Content-Type': 'video/mp4',
              'Content-Length': vClen,
              'Accept-Ranges': 'bytes',
            });
            await streamRangeToSocket(videoUrl, vClen, clientRes, chunkSize, proxy, abortController.signal, 'VIDEO');
          } else if (req.url === '/audio' && audioUrl && aClen) {
            clientRes.writeHead(200, {
              'Content-Type': 'audio/mp4',
              'Content-Length': aClen,
              'Accept-Ranges': 'bytes',
            });
            await streamRangeToSocket(audioUrl, aClen, clientRes, chunkSize, proxy, abortController.signal, 'AUDIO');
          } else {
            clientRes.writeHead(404);
            clientRes.end();
          }
        } catch (err) {
          if (!clientRes.destroyed) clientRes.destroy();
        }
      });

      await new Promise(r => ephemeralServer.listen(0, '127.0.0.1', r));
      const port = ephemeralServer.address().port;

      // 3. Spawn FFmpeg to mux video + audio from ephemeral server
      const ffmpegBin = getFfmpegPath();
      const ffmpegArgs = [
        '-hide_banner',
        '-y',
        '-i', `http://127.0.0.1:${port}/video`,
        ...(audioUrl ? ['-i', `http://127.0.0.1:${port}/audio`] : []),
        '-c', 'copy',
        '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
        '-f', 'mp4',
        '-',
      ];

      ffmpegProc = spawn(ffmpegBin, ffmpegArgs);

      // Requirement 2: Guarded first-byte timeout (default ~3000ms).
      // If FFmpeg produces ZERO stdout bytes within this window, abort Range Engine
      // cleanly without sending headers (res.headersSent remains false) so fallback can execute.
      firstByteTimer = setTimeout(() => {
        if (bytesSentToClient === 0 && !headersSentToClient && !res.headersSent) {
          cleanup();
          res.removeListener('close', onClientClose);
          reject(new Error(`Range engine first-byte timeout (${firstByteTimeoutMs}ms)`));
        }
      }, firstByteTimeoutMs);
      if (firstByteTimer.unref) firstByteTimer.unref();

      // Requirement 1: First-Byte Gate
      // Wait for FFmpeg stdout to produce the first actual media chunk.
      // Send HTTP headers ONLY upon receiving this first chunk, write the chunk, and continue normal streaming.
      ffmpegProc.stdout.on('data', (chunk) => {
        if (firstByteTimer) {
          clearTimeout(firstByteTimer);
          firstByteTimer = null;
        }

        if (!headersSentToClient && !res.headersSent) {
          sendClientHeadersOnce();
        }

        bytesSentToClient += chunk.length;
        const canContinue = res.write(chunk);
        if (!canContinue && ffmpegProc && ffmpegProc.stdout && typeof ffmpegProc.stdout.pause === 'function') {
          ffmpegProc.stdout.pause();
          res.once('drain', () => {
            if (ffmpegProc && ffmpegProc.stdout && typeof ffmpegProc.stdout.resume === 'function') {
              ffmpegProc.stdout.resume();
            }
          });
        }
      });

      let ffmpegStderr = '';
      ffmpegProc.stderr.on('data', (d) => {
        ffmpegStderr += d.toString();
      });

      ffmpegProc.on('error', (err) => {
        cleanup();
        res.removeListener('close', onClientClose);
        if (!headersSentToClient && !res.headersSent) {
          reject(err);
        }
      });

      ffmpegProc.on('close', (code) => {
        cleanup();
        res.removeListener('close', onClientClose);

        if (code === 0 || bytesSentToClient > 0) {
          try { res.end(); } catch (_) {}
          resolve({ bytesSent: bytesSentToClient, code });
        } else {
          if (!headersSentToClient && !res.headersSent) {
            reject(new Error(`FFmpeg exited with code ${code}: ${ffmpegStderr.slice(-300)}`));
          } else {
            try { res.end(); } catch (_) {}
            resolve({ bytesSent: bytesSentToClient, code });
          }
        }
      });
    } catch (setupErr) {
      cleanup();
      res.removeListener('close', onClientClose);
      reject(setupErr);
    }
  });
}

module.exports = {
  streamRangeToSocket,
  streamWithRangeMux,
  fetchRangeChunkCurl,
  probeContentLength,
  DEFAULT_FIRST_BYTE_TIMEOUT_MS,
};
