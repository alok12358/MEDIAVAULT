const router = require('express').Router();
const api = require('../services/instagramAPI');
const { anonLimiter } = require('../middleware/rateLimit');
const { usernameOK, enabled, publicUser, mediaUrl, items, stories } = require('../utils/publicInstagram');

async function collections(name, res) {
  if (!usernameOK(name)) { res.status(400).json({error:'Invalid username.'}); return; }
  if (!enabled('HIGHLIGHTS')) { res.status(503).json({error:'Highlights provider is unavailable.'}); return; }
  const profile = await api.getProfile(name);
  if (!publicUser(profile,name)) {
    res.status(profile?.data?.user_data?.is_private ? 403 : 503).json({error:'Could not verify a public profile.'});
    return;
  }
  const result = await api.getHighlights(name);
  const tray = result.success && items(result.data,['tray','items','highlights']);
  if (!tray) { res.status(503).json({error:'Highlight collections are unavailable.'}); return; }
  const list = tray.filter(h => h && !h.is_private && !h.is_restricted).map(h => ({
    id:String(h.id || h.pk || '').replace(/^highlight:/,''),
    title:String(h.title || 'Highlight').slice(0,100),
    coverUrl:mediaUrl(h.cover_media?.cropped_image_version?.url || h.cover_media_cropped_thumbnail?.url || h.cover_image_version2?.url || h.coverUrl),
    itemCount:Number(h.media_count ?? h.itemCount) || 0
  })).filter(h => /^\d{1,30}$/.test(h.id));
  if (tray.length && !list.length) {res.status(502).json({error:'Could not read highlight collections.'}); return;}
  return list;
}
router.get('/:username',anonLimiter,async(req,res)=>{
  const list = await collections(req.params.username.replace(/^@/,''),res);
  if (list) res.json({success:true,highlights:list,count:list.length});
});
router.get('/items/:highlightId',anonLimiter,async(req,res)=>{
  const name = req.query.username, id = req.params.highlightId;
  if (typeof name !== 'string' || !/^\d{1,30}$/.test(id)) return res.status(400).json({error:'Username and highlight ID required.'});
  const list = await collections(name,res);
  if (!list) return;
  if (!list.some(h => h.id === id)) return res.status(404).json({error:'Collection not found on this public profile.'});
  const result = await api.getHighlightItems(id);
  const media = result.success && stories(result.data);
  if (!media) return res.status(503).json({error:'Highlight media unavailable. Open this collection on Instagram.'});
  res.setHeader('Cache-Control','no-store');
  res.json({success:true,stories:media,count:media.length});
});
module.exports = router;
