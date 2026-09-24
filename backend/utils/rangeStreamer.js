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
const DEFAULT_FIRST_BYTE_TIMEOUT_MS = 3000; // 3s first-byte gate timeout to abort cleanly before headers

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
      '--retry', '2',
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
 * Streams range chunks to an HTTP client socket with backpressure
 */
async function streamRangeToSocket(url, totalSize, socket, chunkSize, proxy, abortSignal, label = 'STREAM') {
  let offset = 0;
  let chunkIndex = 0;

  while (offset < totalSize && !socket.destroyed) {
    if (abortSignal && abortSignal.aborted) break;

    const end = Math.min(offset + chunkSize - 1, totalSize - 1);
    const expectedBytes = end - offset + 1;
    chunkIndex++;

    let chunkData = null;
    let attempts = 0;
    const maxAttempts = 3;

    while (attempts < maxAttempts) {
      attempts++;
      try {
        chunkData = await fetchRangeChunkCurl(url, offset, end, proxy, abortSignal);
        if (chunkData && chunkData.length > 0) {
          break;
        }
      } catch (err) {
        if (abortSignal && abortSignal.aborted) throw err;
        if (attempts >= maxAttempts) {
          throw new Error(`[${label}] Failed chunk ${chunkIndex} (${offset}-${end}) after ${maxAttempts} attempts: ${err.message}`);
        }
        await new Promise(r => setTimeout(r, 400));
      }
    }

    if (socket.destroyed) break;

    if (!chunkData || chunkData.length === 0) {
      throw new Error(`[${label}] Received empty chunk ${chunkIndex} for range ${offset}-${end}`);
    }

    const canContinue = socket.write(chunkData);
    offset = end + 1;

    if (!canContinue && !socket.destroyed) {
      await new Promise(resolve => socket.once('drain', resolve));
    }
  }

  if (!socket.destroyed) {
    socket.end();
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

    const proxy = getActiveProxy();
    const abortController = new AbortController();
    let isCleanedUp = false;
    let ffmpegProc = null;
    let ephemeralServer = null;
    let headersSentToClient = false;
    let bytesSentToClient = 0;
    let firstByteTimer = null;

    // 1. Resolve content lengths
    const vClen = opts.videoClen || parseInt(videoUrl.match(/[?&]clen=(\d+)/i)?.[1] || '0', 10);
    const aClen = audioUrl ? (opts.audioClen || parseInt(audioUrl.match(/[?&]clen=(\d+)/i)?.[1] || '0', 10)) : null;

    if (!vClen || (audioUrl && !aClen)) {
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
      if (!headersSentToClient && !res.headersSent) reject(setupErr);
    }
  });
}

module.exports = {
  streamWithRangeMux,
  fetchRangeChunkCurl,
  probeContentLength,
  DEFAULT_FIRST_BYTE_TIMEOUT_MS,
};
