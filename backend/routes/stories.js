const router = require('express').Router();
const api = require('../services/instagramAPI');
const { anonLimiter } = require('../middleware/rateLimit');
const { usernameOK, enabled, publicUser, stories } = require('../utils/publicInstagram');
router.get('/:username',anonLimiter,async(req,res)=>{
  const name = req.params.username.replace(/^@/,'').trim();
  if (!usernameOK(name)) return res.status(400).json({error:'Invalid Instagram username.'});
  const unavailable = (isPrivate=false) => res.json({success:false,stories:[],count:0,isPrivate,requiresLogin:!isPrivate});
  if (!enabled('STORIES')) return unavailable();
  const profile = await api.getProfile(name);
  if (!publicUser(profile,name)) return unavailable(profile?.data?.user_data?.is_private === true);
  const result = await api.getStories(name);
  const media = result.success && stories(result.data);
  if (!media) return unavailable();
  res.setHeader('Cache-Control','no-store');
  res.json({success:true,stories:media,count:media.length});
});
module.exports = router;
