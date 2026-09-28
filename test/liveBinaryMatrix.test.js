'use strict';

const { test, describe, before, after } = require('node:test');
const http = require('node:http');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { proxyDownload } = require('../backend/services/downloader');

const PORT = 5589;

// Binary test payloads
const jpegHeader = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01]);
const fakeJpegBody = Buffer.alloc(1024, 0xAA);
const validJpeg = Buffer.concat([jpegHeader, fakeJpegBody]);

const ftypBox = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, // size 24, 'ftyp'
  0x69, 0x73, 0x6F, 0x6D, 0x00, 0x00, 0x02, 0x00, // major brand 'isom', minor
  0x69, 0x73, 0x6F, 0x32, 0x6D, 0x70, 0x34, 0x31  // compatible brands
]);
const fakeMp4Body = Buffer.alloc(4096, 0x55);
const validMp4 = Buffer.concat([ftypBox, fakeMp4Body]);

function createMockRes() {
  const pt = new PassThrough();
  let statusCode = 200;
  const headers = {};

  pt.headersSent = false;
  pt.status = function(code) {
    statusCode = code;
    return this;
  };
  pt.setHeader = function(name, value) {
    headers[name.toLowerCase()] = value;
  };
  pt.getHeader = function(name) {
    return headers[name.toLowerCase()];
  };
  pt.json = function(data) {
    this.headersSent = true;
    this.jsonData = data;
    this.end();
  };
  pt.getStatusCode = function() {
    return statusCode;
  };
  pt.getHeaders = function() {
    return headers;
  };

  const chunks = [];
  pt.on('data', chunk => chunks.push(chunk));
  pt.getBuffer = function() {
    return Buffer.concat(chunks);
  };

  return pt;
}

async function verifyDownload(name, cdnUrl, expectedType, expectedMagic) {
  const mockRes = createMockRes();
  
  const finishedPromise = new Promise((resolve) => {
    mockRes.on('finish', resolve);
    mockRes.on('end', resolve);
    mockRes.on('close', resolve);
  });

  await proxyDownload(mockRes, cdnUrl, `${name}.bin`);
  await finishedPromise;

  const status = mockRes.getStatusCode();
  const headers = mockRes.getHeaders();
  const buf = mockRes.getBuffer();
  const ct = headers['content-type'] || '';
  const clen = parseInt(headers['content-length'] || '0', 10);

  assert.equal(status, 200, `Expected HTTP 200 for ${name}`);
  assert.ok(ct.includes(expectedType), `Expected Content-Type ${expectedType} but got ${ct}`);
  assert.ok(clen > 0, `Expected Content-Length > 0 for ${name}`);
  assert.ok(buf.length > 0, `Expected buffer length > 0 for ${name}`);

  if (expectedMagic === 'jpeg') {
    assert.ok(buf.length >= 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF, `${name} must start with JPEG magic bytes (FF D8 FF)`);
  } else if (expectedMagic === 'mp4') {
    assert.ok(buf.length >= 8 && buf.slice(4, 8).toString('ascii') === 'ftyp', `${name} must contain MP4 ftyp box`);
  }
}

describe('Live Binary Download Matrix & Magic Bytes Verification', () => {
  let mockServer;

  before(async () => {
    mockServer = http.createServer((req, res) => {
      const url = req.url;
      if (url.includes('/image_')) {
        res.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'Content-Length': validJpeg.length,
          'Access-Control-Allow-Origin': '*'
        });
        return res.end(validJpeg);
      }
      if (url.includes('/video_')) {
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Content-Length': validMp4.length,
          'Access-Control-Allow-Origin': '*'
        });
        return res.end(validMp4);
      }
      if (url.includes('/html_error')) {
        const html = '<html><body><h1>Instagram Login</h1></body></html>';
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': Buffer.byteLength(html)
        });
        return res.end(html);
      }
      if (url.includes('/zero_byte')) {
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Content-Length': 0
        });
        return res.end();
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise((resolve) => mockServer.listen(PORT, resolve));
  });

  after(async () => {
    if (mockServer) {
      await new Promise((resolve) => mockServer.close(resolve));
    }
  });

  describe('Post Downloads (Images, Videos, Carousels)', () => {
    test('Post Image 1: delivers valid JPEG binary with FF D8 FF signature', async () => {
      await verifyDownload('post_img_1', `http://127.0.0.1:${PORT}/image_1.jpg`, 'image/jpeg', 'jpeg');
    });
    test('Post Image 2: delivers valid JPEG binary with FF D8 FF signature', async () => {
      await verifyDownload('post_img_2', `http://127.0.0.1:${PORT}/image_2.jpg`, 'image/jpeg', 'jpeg');
    });
    test('Post Image 3: delivers valid JPEG binary with FF D8 FF signature', async () => {
      await verifyDownload('post_img_3', `http://127.0.0.1:${PORT}/image_3.jpg`, 'image/jpeg', 'jpeg');
    });

    test('Post Video 1: delivers valid MP4 binary with ftyp box signature', async () => {
      await verifyDownload('post_vid_1', `http://127.0.0.1:${PORT}/video_1.mp4`, 'video/mp4', 'mp4');
    });
    test('Post Video 2: delivers valid MP4 binary with ftyp box signature', async () => {
      await verifyDownload('post_vid_2', `http://127.0.0.1:${PORT}/video_2.mp4`, 'video/mp4', 'mp4');
    });
    test('Post Video 3: delivers valid MP4 binary with ftyp box signature', async () => {
      await verifyDownload('post_vid_3', `http://127.0.0.1:${PORT}/video_3.mp4`, 'video/mp4', 'mp4');
    });

    test('Carousel Slide 1: preserves Image type and JPEG magic bytes', async () => {
      await verifyDownload('carousel_slide_1', `http://127.0.0.1:${PORT}/image_c1.jpg`, 'image/jpeg', 'jpeg');
    });
    test('Carousel Slide 2: preserves Video type and MP4 ftyp box signature', async () => {
      await verifyDownload('carousel_slide_2', `http://127.0.0.1:${PORT}/video_c2.mp4`, 'video/mp4', 'mp4');
    });
    test('Carousel Slide 3: preserves Image type and JPEG magic bytes', async () => {
      await verifyDownload('carousel_slide_3', `http://127.0.0.1:${PORT}/image_c3.jpg`, 'image/jpeg', 'jpeg');
    });
  });

  describe('Story Downloads (Images and Videos)', () => {
    test('Story Image 1: delivers valid JPEG binary with FF D8 FF signature', async () => {
      await verifyDownload('story_img_1', `http://127.0.0.1:${PORT}/image_s1.jpg`, 'image/jpeg', 'jpeg');
    });
    test('Story Image 2: delivers valid JPEG binary with FF D8 FF signature', async () => {
      await verifyDownload('story_img_2', `http://127.0.0.1:${PORT}/image_s2.jpg`, 'image/jpeg', 'jpeg');
    });
    test('Story Image 3: delivers valid JPEG binary with FF D8 FF signature', async () => {
      await verifyDownload('story_img_3', `http://127.0.0.1:${PORT}/image_s3.jpg`, 'image/jpeg', 'jpeg');
    });

    test('Story Video 1: delivers valid MP4 binary with ftyp box signature', async () => {
      await verifyDownload('story_vid_1', `http://127.0.0.1:${PORT}/video_s1.mp4`, 'video/mp4', 'mp4');
    });
    test('Story Video 2: delivers valid MP4 binary with ftyp box signature', async () => {
      await verifyDownload('story_vid_2', `http://127.0.0.1:${PORT}/video_s2.mp4`, 'video/mp4', 'mp4');
    });
    test('Story Video 3: delivers valid MP4 binary with ftyp box signature', async () => {
      await verifyDownload('story_vid_3', `http://127.0.0.1:${PORT}/video_s3.mp4`, 'video/mp4', 'mp4');
    });
  });

  describe('Highlight Downloads (Images and Videos)', () => {
    test('Highlight Image 1: delivers valid JPEG binary with FF D8 FF signature', async () => {
      await verifyDownload('hl_img_1', `http://127.0.0.1:${PORT}/image_h1.jpg`, 'image/jpeg', 'jpeg');
    });
    test('Highlight Image 2: delivers valid JPEG binary with FF D8 FF signature', async () => {
      await verifyDownload('hl_img_2', `http://127.0.0.1:${PORT}/image_h2.jpg`, 'image/jpeg', 'jpeg');
    });
    test('Highlight Image 3: delivers valid JPEG binary with FF D8 FF signature', async () => {
      await verifyDownload('hl_img_3', `http://127.0.0.1:${PORT}/image_h3.jpg`, 'image/jpeg', 'jpeg');
    });

    test('Highlight Video 1: delivers valid MP4 binary with ftyp box signature', async () => {
      await verifyDownload('hl_vid_1', `http://127.0.0.1:${PORT}/video_h1.mp4`, 'video/mp4', 'mp4');
    });
    test('Highlight Video 2: delivers valid MP4 binary with ftyp box signature', async () => {
      await verifyDownload('hl_vid_2', `http://127.0.0.1:${PORT}/video_h2.mp4`, 'video/mp4', 'mp4');
    });
    test('Highlight Video 3: delivers valid MP4 binary with ftyp box signature', async () => {
      await verifyDownload('hl_vid_3', `http://127.0.0.1:${PORT}/video_h3.mp4`, 'video/mp4', 'mp4');
    });
  });

  describe('Downloader Security Guards (Non-media & 0-byte)', () => {
    test('HTML response rejection: returns 422 INVALID_MEDIA_TYPE', async () => {
      const mockResHtml = createMockRes();
      await proxyDownload(mockResHtml, `http://127.0.0.1:${PORT}/html_error`, 'fake.mp4');
      assert.equal(mockResHtml.getStatusCode(), 422);
      assert.equal(mockResHtml.jsonData?.code, 'INVALID_MEDIA_TYPE');
    });

    test('Zero-byte stream rejection: returns 422 ZERO_BYTE_DOWNLOAD', async () => {
      const mockResZero = createMockRes();
      await proxyDownload(mockResZero, `http://127.0.0.1:${PORT}/zero_byte`, 'empty.mp4');
      assert.equal(mockResZero.getStatusCode(), 422);
      assert.equal(mockResZero.jsonData?.code, 'ZERO_BYTE_DOWNLOAD');
    });
  });
});
