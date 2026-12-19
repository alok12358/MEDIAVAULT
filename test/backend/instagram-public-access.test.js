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
    if(id.includes('rateLimit'))return {anonLimiter(){}};
    throw Error(id);
   }
 });
 return handlers;
}
function res(){return {code:200,status(code){this.code=code;return this},json(data){this.body=data;return this}}}
test('public lists disabled until provider is configured',async()=>{
 const r=res();let called=false;
 const h=boot('gather.js',{}, {getProfile(){called=true}});
 await h['/followers/:username']({params:{username:'example'},query:{}},r);
 assert.equal(r.code,503);assert.equal(called,false);
});
test('private profiles never reach follower or stories list providers',async()=>{
 const api={getProfile:async()=>({success:true,data:{user_data:{username:'example',is_private:true}}}),getFollowing(){throw Error('must not call')},getStories(){throw Error('must not call')}};
 const r=res();await boot('gather.js',{INSTAGRAM_PUBLIC_LISTS_ENABLED:'true'},api)['/following/:username']({params:{username:'example'},query:{}},r);
 assert.equal(r.code,403);
 const story=res();await boot('stories.js',{INSTAGRAM_PUBLIC_STORIES_ENABLED:'true'},api)['/:username']({params:{username:'example'}},story);
 assert.equal(story.body.isPrivate,true);assert.equal(story.body.count,0);
});
test('verified public account can display provider-authorized follower data',async()=>{
 const api={getProfile:async()=>({success:true,data:{user_data:{username:'example',is_private:false}}}),getFollowers:async()=>({success:true,data:{users:[{username:'public_fixture',pk:'1'}]}})};
 const r=res();await boot('gather.js',{INSTAGRAM_PUBLIC_LISTS_ENABLED:'true'},api)['/followers/:username']({params:{username:'example'},query:{}},r);
 assert.equal(r.body.count,1);assert.equal(r.body.followers[0].username,'public_fixture');
});
