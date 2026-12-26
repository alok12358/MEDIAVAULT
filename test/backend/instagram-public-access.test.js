const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {runInNewContext}=require('node:vm');
function boot(file,env,api) {
 const handlers={};
 const router={get(path,...fns){handlers[path]=fns.at(-1)}};
 const module={exports:{}};
 runInNewContext(readFileSync(resolve(__dirname,'../../backend/routes',file),'utf8'),{
   module,process:{env},console,require(id){
    if(id==='express')return {Router:()=>router};
    if(id.includes('instagramAPI'))return api;
    if(id.includes('publicInstagram')){const helper=require('../../backend/utils/publicInstagram');return {...helper,enabled:f=>helper.enabled(f,env)}}
    if(id.includes('security'))return require('../../backend/utils/security');
    if(id.includes('downloadLogger'))return {downloadLogger:()=>()=>{}};
    if(id.includes('services') || id.includes('cache'))return {};
    if(id.includes('rateLimit'))return {anonLimiter(){}};
    throw Error(id);
   }
 });
 return handlers;
}
function res(){return {setHeader(){},code:200,status(code){this.code=code;return this},json(data){this.body=data;return this}}}
test('public lists disabled until provider is configured',async()=>{
 const r=res();let called=false;
 const h=boot('gather.js',{}, {getProfile(){called=true}});
 await h['/followers/:username']({params:{username:'example'},query:{}},r);
 assert.equal(r.code,503);assert.equal(called,false);
});
test('private profiles never reach follower or stories list providers',async()=>{
 const api={getProfile:async()=>({success:true,data:{user_data:{username:'example',is_private:true}}}),getFollowing(){throw Error('must not call')},getStories(){throw Error('must not call')}};
 const r=res();await boot('gather.js',{RAPIDAPI_KEY:'fixture',INSTAGRAM_PUBLIC_LISTS_ENABLED:'true'},api)['/following/:username']({params:{username:'example'},query:{}},r);
 assert.equal(r.code,403);
 const story=res();await boot('stories.js',{RAPIDAPI_KEY:'fixture',INSTAGRAM_PUBLIC_STORIES_ENABLED:'true'},api)['/:username']({params:{username:'example'}},story);
 assert.equal(story.body.isPrivate,true);assert.equal(story.body.count,0);
});
test('verified public account can display provider-authorized follower data',async()=>{
 const api={getProfile:async()=>({success:true,data:{user_data:{username:'example',is_private:false}}}),getFollowers:async()=>({success:true,data:{users:[{username:'public_fixture',pk:'1'}]}})};
 const r=res();await boot('gather.js',{RAPIDAPI_KEY:'fixture',INSTAGRAM_PUBLIC_LISTS_ENABLED:'true'},api)['/followers/:username']({params:{username:'example'},query:{}},r);
 assert.equal(r.body.count,1);assert.equal(r.body.followers[0].username,'public_fixture');
});

const fixture={RAPIDAPI_KEY:'fixture'};
const sample={getProfile:async()=>({success:true,data:{user_data:{username:'example',is_private:false}}})};
const movie='https://video.cdninstagram.com/example.mp4';
test('stories and highlights keep the original video instead of the poster',async()=>{
 const response={success:true,data:{data:{items:[{media_type:2,video_versions:[{url:movie}],display_url:'https://scontent.cdninstagram.com/preview.jpg'}]}}};
 const api={...sample,getStories:async()=>response,getHighlights:async()=>({success:true,data:{tray:[{id:'highlight:123'}]}}),getHighlightItems:async()=>response};
 const r=res(), h=res();
 await boot('stories.js',fixture,api)['/:username']({params:{username:'example'}},r);
 await boot('highlights.js',fixture,api)['/items/:highlightId']({params:{highlightId:'123'},query:{username:'example'}},h);
 for(const out of [r,h]) {assert.equal(out.body.stories[0].url,movie);assert.equal(out.body.stories[0].isVideo,true)}
});
test('a highlight cannot be retrieved outside its public collection',async()=>{
 const r=res();
 await boot('highlights.js',fixture,{...sample,getHighlights:async()=>({success:true,data:[]})})['/items/:highlightId']({params:{highlightId:'123'},query:{username:'example'}},r);
 assert.equal(r.code,404);
});
test('profile reels use provider without a local Chrome session',async()=>{
 const r=res();
 await boot('reels.js',fixture,{...sample,getReels:async()=>({success:true,data:{items:[{media:{video_url:movie}}]}})})['/:username']({params:{username:'example'}},r);
 assert.equal(r.body.reels[0].videoUrl,movie);
});
test('provider list with nested pagination loads without new flags',async()=>{
 const r=res();
 await boot('gather.js',fixture,{...sample,getFollowing:async()=>({success:true,data:{data:{users:[{username:'visible'}],pagination:{next_cursor:'page2'}}}})})['/following/:username']({params:{username:'example'},query:{}},r);
 assert.equal(r.body.nextCursor,'page2');assert.equal(r.body.count,1);
});
