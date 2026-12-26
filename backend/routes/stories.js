const express = require('express');
const axios = require('axios');
const { pipeline } = require('node:stream/promises');
const { anonLimiter, downloadLimiter } = require('../middleware/rateLimit');
const instagramAPI = require('../services/instagramAPI');
const { createCatalog, publicResponse, validHandle, validId, mediaUrl } = require('../services/storyCatalog');

const router = express.Router();
const lookup = createCatalog(instagramAPI.getStories);

router.param('username', (req,res,next,value) => {
  res.set('Cache-Control','private, no-store');
  const name = value.trim().replace(/^@/,'').toLowerCase();
  if (!validHandle(name)) return res.status(400).json({error:'Enter a valid Instagram username.'});
  req.storyUser = name;
  next();
});

router.get('/:username',anonLimiter,async (req,res) => {
  const { id } = req.query;
  if (id !== undefined && !validId(id)) return res.status(400).json({error:'Invalid Instagram Story ID.'});
  const value = await lookup(req.storyUser);
  const data = publicResponse(req.storyUser,value,id);
  if (['unavailable','unconfigured','busy'].includes(data.status)) {
    return res.status(503).json({...data,error:data.message});
  }
  res.json(data);
});

// Serve the exact media selected from the public catalog, never a client-provided URL.
router.get('/:username/media/:id', (req,res,next) =>
  (req.query.download === '1' ? downloadLimiter : anonLimiter)(req,res,next), async (req,res) => {
  const {id} = req.params;
  if (!validId(id)) return res.sendStatus(400);
  const range = req.headers.range;
  if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) return res.sendStatus(416);
  const value = await lookup(req.storyUser);
  if (res.destroyed) return;
  const item = value.stories.find(s => s.id === id);
  const preview = req.query.preview === '1';
  const url = item && mediaUrl(preview ? item.thumbnailUrl : item.url);
  if (!url) return res.status(410).json({error:'This Story is no longer available. Refresh the list.'});
  const controller = new AbortController();
  res.once('close', () => controller.abort());
  try {
    const source = await axios.get(url,{
      signal:controller.signal, responseType:'stream', maxRedirects:0, timeout:15000,
      headers:{'Accept-Encoding':'identity', ...(range ? {Range:range} : {})},
      validateStatus:status => status === 200 || status === 206 || status === 416,
    });
    const type = source.headers['content-type']?.split(';')[0].trim().toLowerCase();
    const ext = {'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/avif':'avif','video/mp4':'mp4'}[type];
    if (source.status === 416) {
      source.data.destroy();
      if (source.headers['content-range']) res.set('Content-Range',source.headers['content-range']);
      return res.sendStatus(416);
    }
    if (!ext || (item.isVideo && !preview) !== (ext === 'mp4') ||
        (source.status === 206 && !source.headers['content-range'])) {
      source.data.destroy();
      return res.status(502).json({error:'The Story file could not be verified.'});
    }
    res.status(source.status).set('Content-Type',type);
    for (const header of ['accept-ranges','content-range','content-length']) {
      if (source.headers[header]) res.set(header,source.headers[header]);
    }
    if (req.query.download === '1') {
      res.set('Content-Disposition',`attachment; filename="${req.storyUser}_story_${id}.${ext}"`);
    }
    await pipeline(source.data,res);
  } catch (error) {
    error.response?.data?.destroy?.();
    if (res.destroyed) return;
    if (res.headersSent) return res.destroy();
    return res.status(502).json({error:'The Story file is unavailable. Refresh the list.'});
  }
});

module.exports = router;
